// A message's skill, from prompt.submit (or, for a session's first message, the first listing of its turn) to what the
// agent reads beside it; the listing folded; the band's state written as the judgement goes.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, SkillPromptInput } from 'claude-code'

import { canAsk } from '../backend.ts'
import type { Config } from '../config.ts'
import { candidatesOf, foldedListing, mergeSkills, parseListing } from '../listing.ts'
import type { Skill } from '../listing.ts'
import { noneBlock, reminder } from '../load.ts'
import type { Delivery } from '../load.ts'
import { trace } from '../runtime.ts'
import type { Judgement } from '../suggest.ts'
import type { BandState, TurnState } from '../../types'
import { userOnlyNames } from './catalog.ts'
import { judge } from './judge.ts'
import { deliver, markLoaded, onSkillPrompt, unmarkLoaded } from './load.ts'

const SKILLS = atom({ plugin: 'skill-pilot', key: 'skills' } as const, [])
const TURN = atom({ plugin: 'skill-pilot', key: 'turn' } as const, null)
const BAND = atom({ plugin: 'skill-pilot', key: 'band' } as const, { phase: 'idle', result: null, delivery: null })

/** The origins of a message you sent yourself: only these are judged. */
const PERSON: readonly string[] = ['composer', 'sdk', 'bridge']

/** The band's state, and a redraw. A redraw that fails costs the band a moment, never the hook that asked. */
export async function setBand($: EngineInterface, band: BandState): Promise<void> {
  await update($, BAND, () => band)
  try {
    $.ui.invalidate('ui.render')
  } catch (err) {
    trace($, 'redraw', err)
  }
}

// The judgement and its delivery, and what goes beside the message: the loaded text or the ask, the cookbook's
// sentence when nothing fits, nothing when the judgement failed.
async function judgeAndDeliver($: EngineInterface, cfg: Config, skills: Skill[], text: string, recent: string): Promise<{ result: Judgement; delivery: Delivery | null; blocks: string[] }> {
  const candidates = candidatesOf(cfg, skills, await userOnlyNames($))
  const result: Judgement = candidates.length === 0 ? { kind: 'none', detail: '没有候选' } : await judge($, cfg, candidates, text, recent)
  if (result.kind === 'failed') return { result, delivery: null, blocks: [] }
  if (result.kind === 'none') return { result, delivery: null, blocks: [noneBlock()] }
  const delivery = await deliver($, result.skill)
  return { result, delivery, blocks: [delivery.block] }
}

/**
 * At prompt.submit: the blocks to put beside a message you sent (null: none). With no candidate yet (a session's first
 * message comes before the first listing, measured on 2.1.327) the message is held for its turn's first listing.
 */
export async function submitFlow($: EngineInterface, cfg: Config, m: { text: string; origin: string | undefined; turnId: string | undefined; command: string | undefined }): Promise<string[] | null> {
  // A slash command is not a message to judge: a skill's /name loads it (afterSubmit), the others never reach the model.
  if (m.origin === undefined || !PERSON.includes(m.origin) || m.turnId !== undefined || m.command !== undefined) return null
  if (!canAsk(cfg)) {
    await setBand($, { phase: 'no-key', result: null, delivery: null })
    return null
  }
  const recent = (await read($, TURN))?.text ?? ''
  const skills = await read($, SKILLS)
  const held: TurnState = { turnId: null, text: m.text, recent, result: null, delivery: null, reminded: false, due: skills.length === 0 }
  await update($, TURN, () => held)
  await setBand($, { phase: 'judging', result: null, delivery: null })
  if (held.due) return null
  const out = await judgeAndDeliver($, cfg, skills, m.text, recent)
  await update($, TURN, (t) => (t !== null && t.text === m.text ? { ...t, result: out.result, delivery: out.delivery } : t))
  await setBand($, { phase: 'done', result: out.result, delivery: out.delivery })
  return out.blocks
}

/**
 * After prompt.submit's next: a dropped message (a settings hook's block, a usage limit) was never read, so the skill
 * loaded beside it is not loaded and the message is not held for a listing; a person's /name of a listed skill loaded it.
 */
export async function afterSubmit($: EngineInterface, m: { text: string; command: string | undefined; dropped: boolean }): Promise<null> {
  if (m.dropped) {
    const box = { name: null as string | null, ours: false }
    await update($, TURN, (t) => {
      box.ours = t !== null && t.turnId === null && t.text === m.text
      box.name = box.ours && t?.delivery?.route === 'injected' ? t.delivery.name : null
      return box.ours ? null : t
    })
    if (box.name !== null) await unmarkLoaded($, box.name)
    if (box.ours) await setBand($, { phase: 'idle', result: null, delivery: null })
    return null
  }
  if (m.command === undefined) return null
  const skills = await read($, SKILLS)
  const named = skills.filter((s) => s.name === m.command || s.name.endsWith(':' + m.command))
  const exact = named.find((s) => s.name === m.command)
  const name = exact?.name ?? (named.length === 1 ? named[0]!.name : null)
  if (name !== null) await markLoaded($, name)
  return null
}

/** At a main-loop turn.start: the held judgement of this text belongs to this turn. */
export async function claimTurn($: EngineInterface, turnId: string, text: string): Promise<null> {
  await update($, TURN, (t) => (t !== null && t.turnId === null && t.text === text ? { ...t, turnId } : t))
  return null
}

/**
 * A main-loop listing: its skills join the candidates and the agent reads the note instead; a message held for want of
 * candidates is judged now, once, and its blocks follow the note. Null: the listing is left as it came.
 */
export async function foldFlow($: EngineInterface, cfg: Config, text: string): Promise<{ text: string } | null> {
  const listed = parseListing(text)
  if (listed.length === 0) return null
  const box: { skills: Skill[] } = { skills: [] }
  await update($, SKILLS, (held) => {
    box.skills = mergeSkills(held, listed)
    return box.skills
  })
  const folded = foldedListing(cfg, listed)
  const claim = { turn: null as TurnState | null }
  await update($, TURN, (t) => {
    claim.turn = t !== null && t.due ? t : null
    return claim.turn === null || t === null ? t : { ...t, due: false }
  })
  const turn = claim.turn
  if (turn === null) return { text: folded }
  const out = await judgeAndDeliver($, cfg, box.skills, turn.text, turn.recent)
  await update($, TURN, (t) => (t !== null && t.text === turn.text ? { ...t, result: out.result, delivery: out.delivery } : t))
  await setBand($, { phase: 'done', result: out.result, delivery: out.delivery })
  return { text: out.blocks.length === 0 ? folded : [folded, ...out.blocks].join('\n\n') }
}

/** Every skill.prompt the chain answered: what it tells of the skill is kept by the catalog. */
export async function noteLoad($: EngineInterface, e: SkillPromptInput, text: string): Promise<null> {
  await onSkillPrompt($, e, text)
  return null
}

/** The main agent's own Skill call that ran: the skill is loaded, and ticks the message's skill when it was asked of it. */
export async function noteMainLoad($: EngineInterface, name: string): Promise<null> {
  await markLoaded($, name)
  const box = { ticked: null as TurnState | null }
  await update($, TURN, (t) => {
    const d = t?.delivery
    box.ticked = t !== null && d != null && d.route === 'asked' && !d.loaded && d.name === name ? { ...t, delivery: { ...d, loaded: true } } : null
    return box.ticked ?? t
  })
  const ticked = box.ticked
  if (ticked !== null) await setBand($, { phase: 'done', result: ticked.result, delivery: ticked.delivery })
  return null
}

/**
 * At a main-loop step from the second on (index 1, after the agent's first answer): a skill asked of the agent and not
 * loaded yet gets one reminder for this turn, appended as a row the model reads.
 */
export async function remindIfDue($: EngineInterface, turnId: string, index: number): Promise<null> {
  if (index < 1) return null
  const box = { name: null as string | null }
  await update($, TURN, (t) => {
    const d = t?.delivery
    box.name = t !== null && t.turnId === turnId && !t.reminded && d != null && d.route === 'asked' && !d.loaded ? d.name : null
    return box.name === null || t === null ? t : { ...t, reminded: true }
  })
  if (box.name !== null) await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: reminder(box.name) }] } })
  return null
}
