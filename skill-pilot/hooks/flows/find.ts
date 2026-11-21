// find-skill: the cookbook's two requests on a few words of the agent's, without the gate (the agent is already asking
// for a skill), answering with every skill that fits, at most three.
import { read } from 'claude-code'
import { atom } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { ask } from '../backend.ts'
import type { AskResult } from '../backend.ts'
import type { Config } from '../config.ts'
import { NO_CANDIDATES_REPLY, findSkillReply, queryOf, searchFailedReply } from '../find.ts'
import { ioOf } from '../runtime.ts'
import { SECOND_MIN_MS, pickMany, shortlist, stageOne, stageTwo, stateOf } from '../suggest.ts'
import type { SkillInfo } from '../../types'
import { infoOf } from './catalog.ts'

const SKILLS = atom({ plugin: 'skill-pilot', key: 'skills' } as const, [])

export async function findSkill($: EngineInterface, cfg: Config, text: string): Promise<string> {
  const query = queryOf(text)
  if (query === '') return findSkillReply('', [], null)
  const skills = await read($, SKILLS)
  if (skills.length === 0) return NO_CANDIDATES_REPLY
  const state = stateOf(query, '')
  const t0 = await $.clock.now()
  // A single candidate on Jev has no choice to ask: it is the shortlist without a first request.
  const questions = stageOne(skills, cfg.backend, false)
  const first: AskResult | null = Object.keys(questions).length === 0 ? null : await ask(ioOf($), cfg, { state, questions }, cfg.timeoutMs)
  // The search did not run: the reply lists the candidates instead (never worse than the listing it replaced).
  if (first !== null && !first.ok) return searchFailedReply(query, first.reason, skills)
  const short = shortlist(skills, first?.answers ?? {})
  if (short.length === 0) return findSkillReply(query, [], null)
  const infos = new Map<string, SkillInfo | null>()
  for (const s of short) infos.set(s.name, await infoOf($, s.name))
  const left = cfg.timeoutMs - ((await $.clock.now()) - t0)
  if (left < SECOND_MIN_MS) return searchFailedReply(query, 'timeout', skills)
  const second = await ask(ioOf($), cfg, { state, questions: stageTwo(short, infos, cfg.backend) }, left)
  return second.ok ? findSkillReply(query, pickMany(short, second.answers, cfg.bars.fits), null) : searchFailedReply(query, second.reason, skills)
}
