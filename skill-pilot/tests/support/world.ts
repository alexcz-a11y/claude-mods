// The engine beneath the mod in the wiring tests: every stub the mod's $ calls reach, and what reached the engine.
// A test's `on` may register each event once, so world() owns every stub and takes behaviour through its options.
import { mock } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, PromptOrigin } from 'claude-code'

export const KEYS = { drexApiKey: 'k-drex' }
export const HOME = '/h'

export type WorldOptions = {
  /** Answers each Drex request (its parsed body) with the answers object, or null for HTTP 500. */
  answer?: (body: any, n: number) => Record<string, unknown> | null | Promise<Record<string, unknown> | null>
  /** Files $.fs.read finds, by absolute path. */
  files?: Record<string, string>
  /** What skill.prompt gives for a skill the mod loads through $.tool.call; null: the call throws. */
  skillText?: (skill: string) => { text: string; frontmatter?: Record<string, unknown>; path?: string } | null
}

/** The test's engine comes first: the Skill tool's stub raises skill.prompt through it, as the engine does inside the call. */
export function world(engine: Engine, on: On, o: WorldOptions = {}) {
  const clock = mock.clock(on)
  const fetched: any[] = []
  const reads: string[] = []
  const toolCalls: string[] = []
  const submitted: { text: string; context: readonly string[] | undefined }[] = []
  const appended: unknown[] = []
  on('http.fetch', async (_$, e) => {
    const body = JSON.parse(String(e.init?.body ?? '{}'))
    fetched.push(body)
    const answers = (await o.answer?.(body, fetched.length)) ?? null
    if (answers === null) return { value: { status: 500, ok: false, headers: {}, text: '' } }
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ model: 'drex-max-v1.1', answers, request_id: 'req_t' }) } }
  })
  on('env.get', (_$, e) => ({ value: e.name === 'HOME' ? HOME : undefined }))
  on('fs.read', (_$, e) => {
    reads.push(e.path)
    const text = o.files?.[e.path]
    if (text === undefined) throw new Error('ENOENT: ' + e.path)
    return { value: text }
  })
  on('tool.call', async (_$, e) => {
    const skill = String((e as { skill?: unknown }).skill)
    toolCalls.push(skill)
    const got = o.skillText?.(skill) ?? null
    if (got === null) throw new Error('refused')
    await engine.skill.prompt({ skill, text: got.text, frontmatter: got.frontmatter ?? {}, source: 'userSettings', ...(got.path ? { path: got.path } : {}) } as never)
    return { result: { success: true, commandName: skill }, text: 'Launching skill: ' + skill } as never
  })
  on('prompt.submit', (_$, e) => {
    submitted.push({ text: e.text, context: e.context })
    return { text: e.text, context: e.context }
  })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.compact', (_$, e) => ({ messages: e.messages }) as never)
  on('prompt.attachment', (_$, e) => ({ text: e.text }))
  on('skill.prompt', (_$, e) => ({ text: e.text }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [] } as never
  })
  on('ui.invalidate', () => ({ value: undefined }))
  on('session.append', (_$, e, next) => {
    appended.push(e)
    return next(e)
  })
  return { clock, fetched, reads, toolCalls, submitted, appended }
}

export function start($: Engine) {
  return $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
}

export function submit($: Engine, text: string, origin: PromptOrigin = { kind: 'composer' }, o: { turnId?: string } = {}) {
  return $.prompt.submit({ text, wait: false, origin, ...(o.turnId === undefined ? {} : { turnId: o.turnId }) })
}

export function attach($: Engine, text: string, agentId?: string) {
  return $.prompt.attachment({ type: 'skill_listing', text, origin: { kind: 'engine' }, ...(agentId === undefined ? {} : { agentId }) })
}

export function listingOf(skills: { name: string; description: string }[]): string {
  return ['The following skills are available for use with the Skill tool:', '', ...skills.map((s) => '- ' + s.name + ': ' + s.description)].join('\n')
}

export const noul = (p: number) => ({ type: 'noul', noul: p })
export const choice = (pick: string, probabilities: Record<string, number>) => ({ type: 'choice', choice: pick, probabilities })

/** Drex answers that pick `name`: a wanted skill (unless wanted is false), ranked first, and fitting. */
export function picks(name: string, o: { wanted?: boolean } = {}) {
  const wanted = o.wanted ?? true
  return (body: any) => {
    const out: Record<string, unknown> = {}
    for (const [id, question] of Object.entries(body.questions as Record<string, any>)) {
      if (question.type === 'noul') {
        if (id === 'prose_suffices') out[id] = noul(wanted ? 0.1 : 0.95)
        else if (id.startsWith('fits_')) out[id] = noul(0.8)
        else out[id] = noul(wanted ? 0.9 : 0.05)
      } else {
        const options = Object.keys(question.criteria)
        out[id] = choice(name, Object.fromEntries(options.map((k) => [k, k === name ? 0.9 : 0.1 / Math.max(1, options.length - 1)])))
      }
    }
    return out
  }
}
