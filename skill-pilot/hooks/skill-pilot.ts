// The mod's wiring: every hook, and inside each the order in which its parts act (design: docs/superpowers/specs/
// 2026-11-21-skill-pilot-design.md). What each part does with $ lives in flows/, beside its pure module in hooks/.
import type { Register } from 'claude-code'

import { canAsk } from './backend.ts'
import { registerBand } from './band.tsx'
import { readConfig } from './config.ts'
import { SEARCH_OFF_REPLY, isFindSkill } from './find.ts'
import { setCwd } from './flows/catalog.ts'
import { findSkill } from './flows/find.ts'
import { forgetLoaded } from './flows/load.ts'
import { claimTurn, foldFlow, noteLoad, remindIfDue, submitFlow } from './flows/submit.ts'
import { failOpen } from './runtime.ts'

export const register: Register = (on, options) => {
  const cfg = readConfig(options)

  on('session.start', async ($, e, next) => {
    setCwd(e.cwd)
    return next(e)
  })

  // The person waits for the message to go in: the judgement (timeoutMs at most) and the load are the only wait here.
  on('prompt.submit', async ($, e, next) => {
    if (!cfg.enabled) return next(e)
    const blocks = await failOpen($, 'prompt.submit', null, () => submitFlow($, cfg, { text: e.text, origin: e.origin?.kind, turnId: e.turnId }))
    return next(blocks === null || blocks.length === 0 ? e : { ...e, context: [...(e.context ?? []), ...blocks] })
  })

  // Answered on the way back: what the engine rendered is what is read. A subagent keeps its listing whole, and so does
  // every session with no backend to ask (no key): nothing could be suggested in place of it.
  on('prompt.attachment', { type: 'skill_listing' }, async ($, e, next) => {
    const r = await next(e)
    const text = r.text
    if (e.agentId !== undefined || !cfg.enabled || !canAsk(cfg) || text === null) return r
    return (await failOpen($, 'prompt.attachment', null, () => foldFlow($, cfg, text))) ?? r
  })

  // find-skill is answered here; every other skill's load is noted once the chain has answered.
  on('skill.prompt', async ($, e, next) => {
    if (isFindSkill(e)) {
      if (!cfg.enabled || !canAsk(cfg)) return { text: SEARCH_OFF_REPLY }
      const text = await failOpen($, 'skill.prompt', null, () => findSkill($, cfg, e.text))
      return text === null ? next(e) : { text }
    }
    const r = await next(e)
    if (cfg.enabled) await failOpen($, 'skill.prompt', null, () => noteLoad($, e, r.text))
    return r
  })

  on('turn.start', async ($, e, next) => {
    if (cfg.enabled && e.agentId === undefined) await failOpen($, 'turn.start', null, () => claimTurn($, e.turnId, e.text))
    return next(e)
  })

  // A skill asked of the agent and still not loaded at its second step gets one reminder.
  on('turn.step', async function* ($, e, next) {
    if (cfg.enabled && e.agentId === undefined) await failOpen($, 'turn.step', null, () => remindIfDue($, e.turnId, e.index))
    return yield* next(e)
  })

  // The text this mod put in may not survive a compaction: every skill may be loaded again after one.
  on('session.compact', async ($, e, next) => {
    const r = await next(e)
    if (cfg.enabled) await failOpen($, 'session.compact', null, () => forgetLoaded($).then(() => null))
    return r
  })

  if (cfg.enabled) registerBand(on)
}
