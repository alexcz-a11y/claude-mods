// A message's judgement: the cookbook's two requests within timeoutMs (suggest.ts reads them).
import type { EngineInterface } from 'claude-code'

import { ask } from '../backend.ts'
import type { Config } from '../config.ts'
import type { Skill } from '../listing.ts'
import { ioOf } from '../runtime.ts'
import { clip } from '../statebuild.ts'
import { SECOND_LATE, SECOND_MIN_MS, readStageOne, readStageTwo, stageOne, stageTwo, stateOf } from '../suggest.ts'
import type { Judgement } from '../suggest.ts'
import type { SkillInfo } from '../../types'
import { infoOf } from './catalog.ts'

/** The most of the message the state carries, and of the one before it (estimateTokens). */
export const REQUEST_TOKENS = 1200
export const RECENT_TOKENS = 1000

export async function judge($: EngineInterface, cfg: Config, skills: Skill[], request: string, recent: string): Promise<Judgement> {
  const state = stateOf(clip(request, REQUEST_TOKENS), clip(recent, RECENT_TOKENS))
  const t0 = await $.clock.now()
  const first = await ask(ioOf($), cfg, { state, questions: stageOne(skills, cfg.backend) }, cfg.timeoutMs)
  const one = readStageOne(skills, first, cfg.bars)
  if (!('short' in one)) return one
  const infos = new Map<string, SkillInfo | null>()
  for (const s of one.short) infos.set(s.name, await infoOf($, s.name))
  const left = cfg.timeoutMs - ((await $.clock.now()) - t0)
  if (left < SECOND_MIN_MS) return { kind: 'failed', failure: 'timeout', detail: SECOND_LATE }
  const second = await ask(ioOf($), cfg, { state, questions: stageTwo(one.short, infos, cfg.backend) }, left)
  return readStageTwo(one.short, second, cfg.bars)
}
