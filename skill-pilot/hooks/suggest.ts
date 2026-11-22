// One skill a message, by TypeSafe's skill_suggestion cookbook (https://docs.typesafe.ai/cookbooks/skill_suggestion.md,
// read 2026-11-21): a first request ranks every candidate and asks whether the message wants a skill at all; a second
// reads the top three with each one's whole description and the opening of its instructions, and may reject them all.
// Pure functions: no $ calls. The batching, the gate and pick() are dispatch-pilot 1.0.3's.
import { noulOf } from './backend.ts'
import type { Answer, AskResult, Backend, Failure } from './backend.ts'
import type { Bars } from './config.ts'
import type { Skill } from './listing.ts'
import { SKILL_CHOICE, SKILL_GATES, SKILL_NOUL_CRITERIA, SKILL_RERANK, START_SKILL_BARS, skillFits } from './questions.ts'
import type { Question } from './questions.ts'
import type { Judgement, SkillInfo } from '../types'

const ACTION_BAR = START_SKILL_BARS.action
const NAMED_BAR = START_SKILL_BARS.named
const FITS_BAR = START_SKILL_BARS.fits
/** The cookbook's SHORTLIST: candidates carried from the first request into the second. */
export const SHORTLIST = 3
/** Skills per choice question: Drex takes at most 255 options, and its questions carry one more (other). */
export const BATCH = 250
/** The second request is sent only with at least this much of the deadline left. */
export const SECOND_MIN_MS = 500

export type { Judgement }

/** The cookbook's build_state: the message, and what came just before it. */
export function stateOf(request: string, recent: string): { request: string; recent_context: string } {
  return { request, recent_context: recent }
}

// The source of a skill: what comes before the first colon of its name; a user's or a project's own skill has none.
const sourceOf = (name: string): string => (name.includes(':') ? name.slice(0, name.indexOf(':')) : '')

// By source, each source in listing order (Array.prototype.sort is stable).
function bySource(skills: Skill[]): Skill[] {
  return [...skills].sort((a, b) => {
    const x = sourceOf(a.name)
    const y = sourceOf(b.name)
    return x < y ? -1 : x > y ? 1 : 0
  })
}

// Batches of at most BATCH, as even as they come: a batch of a single skill would be a choice of one.
function batches(skills: Skill[]): Skill[][] {
  if (skills.length === 0) return []
  const count = Math.ceil(skills.length / BATCH)
  const size = Math.ceil(skills.length / count)
  const out: Skill[][] = []
  for (let i = 0; i < skills.length; i += size) out.push(skills.slice(i, i + size))
  return out
}

// A choice over skills, each option its description (null when the listing gives none). Drex's has an option
// other for "none fits"; Jev's has none: its documents answer that with the nouls beside the choice. A Jev choice
// needs 2 to 255 options, so Jev is asked no choice over a single skill (a refused question would fail the whole
// request, the effort's part with it).
function options(skills: Skill[], backend: Backend): Record<string, string | null> {
  const criteria: Record<string, string | null> = {}
  for (const s of skills) criteria[s.name] = s.description === '' ? null : s.description
  if (backend === 'drex') criteria.other = null
  return criteria
}

const choosable = (skills: Skill[], backend: Backend): boolean => backend === 'drex' || skills.length >= 2

const yesNo = (instructions: string): Question => ({ type: 'noul', instructions, criteria: { ...SKILL_NOUL_CRITERIA } })

/**
 * The cookbook's needs_skill: the action answers' mean at ACTION_BAR, or named at NAMED_BAR. One of the three missing:
 * no mean. bars: the bars in use (Config.bars.skill), or a sweep's.
 */
export function wantsSkill(a: { acts?: number; procedure?: number; prose?: number; named?: number }, bars: { action: number; named: number } = { action: ACTION_BAR, named: NAMED_BAR }): boolean {
  const acting = a.acts !== undefined && a.procedure !== undefined && a.prose !== undefined && (a.acts + a.procedure + (1 - a.prose)) / 3 >= bars.action
  return acting || (a.named !== undefined && a.named >= bars.named)
}

function gateOf(answers: Record<string, Answer>): { acts?: number; procedure?: number; prose?: number; named?: number } {
  return {
    acts: noulOf(answers.acts_on_user_system),
    procedure: noulOf(answers.would_follow_documented_procedure),
    prose: noulOf(answers.prose_suffices),
    named: noulOf(answers.named),
  }
}

/**
 * The SHORTLIST skills the batches gave most, their probabilities taken together; other and unknown names left out.
 * A single candidate is the shortlist whatever the answers (on Jev it was asked no choice).
 */
export function shortlist(skills: Skill[], answers: Record<string, Answer>): Skill[] {
  if (skills.length === 1) return [...skills]
  const p = new Map<string, number>()
  for (const [id, a] of Object.entries(answers)) {
    if (!id.startsWith('skill_') || a.type !== 'choice') continue
    for (const [name, q] of Object.entries(a.probabilities)) if (name !== 'other') p.set(name, q)
  }
  // Ties keep the order the questions listed the skills in.
  return bySource(skills)
    .filter((s) => p.has(s.name))
    .sort((a, b) => p.get(b.name)! - p.get(a.name)!)
    .slice(0, SHORTLIST)
}

const fitsOf = (short: Skill[], answers: Record<string, Answer>): (number | undefined)[] => short.map((_, i) => noulOf(answers['fits_' + i]))

function bestFit(short: Skill[], answers: Record<string, Answer>): number | undefined {
  const known = fitsOf(short, answers).filter((f): f is number => f !== undefined)
  return known.length === 0 ? undefined : Math.max(...known)
}

/**
 * The suggestion: which's choice, once the best fits reaches FITS_BAR (fits: the bar in use, or a sweep's);
 * null for other, or when none fits. A shortlist of one asked no which (Jev): its fits alone decides.
 */
export function pick(short: Skill[], answers: Record<string, Answer>, fits: number = FITS_BAR): Skill | null {
  const best = bestFit(short, answers)
  if (best === undefined || best < fits) return null
  const which = answers.which
  if (which === undefined && short.length === 1) return short[0]!
  if (which?.type !== 'choice' || which.choice === 'other') return null
  return short.find((s) => s.name === which.choice) ?? null
}


/** The first request: one choice per batch (skill_<n>), and (withGate, all but find-skill) the cookbook's three action nouls and named. */
export function stageOne(skills: Skill[], backend: Backend, withGate = true): Record<string, Question> {
  const questions: Record<string, Question> = {}
  batches(bySource(skills)).forEach((batch, i) => {
    if (choosable(batch, backend)) questions['skill_' + i] = { type: 'choice', instructions: SKILL_CHOICE, criteria: options(batch, backend) }
  })
  if (withGate) for (const [id, text] of Object.entries(SKILL_GATES)) questions[id] = yesNo(text)
  return questions
}

// The cookbook's rerank_criteria: "{description_full} — {body[:excerpt]}". Without the file, the listing's words.
const wholeDescription = (s: Skill, info: SkillInfo | null | undefined): string => info?.descriptionFull || s.description

/** The second request: which of the shortlist (none on Jev for a shortlist of one), and one fits noul per skill (fits_<i>). */
export function stageTwo(short: Skill[], infos: ReadonlyMap<string, SkillInfo | null>, backend: Backend): Record<string, Question> {
  const questions: Record<string, Question> = {}
  if (choosable(short, backend)) {
    const criteria: Record<string, string | null> = {}
    for (const s of short) {
      const info = infos.get(s.name)
      const whole = wholeDescription(s, info)
      criteria[s.name] = info ? whole + ' — ' + info.excerpt : whole === '' ? null : whole
    }
    if (backend === 'drex') criteria.other = null
    questions.which = { type: 'choice', instructions: SKILL_RERANK, criteria }
  }
  short.forEach((s, i) => {
    questions['fits_' + i] = yesNo(skillFits(s.name, wholeDescription(s, infos.get(s.name))))
  })
  return questions
}

const fmt = (p: number | undefined): string => (p === undefined ? '—' : p.toFixed(2))

function failed(r: AskResult & { ok: false }): Judgement {
  return { kind: 'failed', failure: r.reason, detail: r.backend + ' ' + r.reason + (r.status === undefined ? '' : ' ' + r.status) }
}

/** After the first request: the shortlist to ask the second about, or the judgement already made. */
export function readStageOne(skills: Skill[], r: AskResult, bars: Bars): { short: Skill[] } | Judgement {
  if (!r.ok) return failed(r)
  if (skills.length > 1 && !Object.keys(r.answers).some((id) => id.startsWith('skill_'))) return { kind: 'failed', failure: 'bad-answer', detail: 'skill 题的回答缺题或类型不对' }
  const g = gateOf(r.answers)
  if (!wantsSkill(g, bars)) {
    const mean = g.acts !== undefined && g.procedure !== undefined && g.prose !== undefined ? (g.acts + g.procedure + (1 - g.prose)) / 3 : undefined
    return { kind: 'none', detail: `不需要 skill：动手题平均 ${fmt(mean)}，点名题 ${fmt(g.named)}（分别低于 ${fmt(bars.action)}、${fmt(bars.named)}）` }
  }
  const short = shortlist(skills, r.answers)
  return short.length === 0 ? { kind: 'none', detail: '第一次请求没有选出候选' } : { short }
}

/** After the second request: the one skill, or why there is none. */
export function readStageTwo(short: Skill[], r: AskResult, bars: Bars): Judgement {
  if (!r.ok) return failed(r)
  const skill = pick(short, r.answers, bars.fits)
  if (skill !== null) return { kind: 'skill', skill }
  const best = bestFit(short, r.answers)
  if (best === undefined || best < bars.fits) return { kind: 'none', detail: `最合适的 fits 只有 ${fmt(best)}，低于 ${fmt(bars.fits)}` }
  return { kind: 'none', detail: r.answers.which?.type === 'choice' && r.answers.which.choice === 'other' ? '第二次请求选了 other' : '第二次请求选的不在候选里' }
}

export const SECOND_LATE = `剩下的时间不足 ${SECOND_MIN_MS} ms，没有发第二次请求`

/** find-skill's answer: every skill whose fits reaches FITS_BAR (fits: the bar in use), best first, at most SHORTLIST. */
export function pickMany(short: Skill[], answers: Record<string, Answer>, fits: number = FITS_BAR): Skill[] {
  const known = fitsOf(short, answers)
  return short
    .map((s, i) => ({ s, f: known[i] }))
    .filter((x): x is { s: Skill; f: number } => x.f !== undefined && x.f >= fits)
    .sort((a, b) => b.f - a.f)
    .slice(0, SHORTLIST)
    .map((x) => x.s)
}
