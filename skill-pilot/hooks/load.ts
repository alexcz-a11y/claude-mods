// Loading the picked skill (design goal 3): for the agent where its file says that is safe, else by asking the agent.
// The words the agent reads are here, word for word. Pure functions: no $ calls.
import { isRisky } from './catalog.ts'
import type { SkillInfo } from '../types'

/** The most text loaded for the agent; above it the agent loads the skill itself (the engine reads 100,000 of one block). */
export const INJECT_MAX = 30000

/** How a message's skill reached the agent: loaded for it, already in its context, or asked of it. */
export type Delivery = { name: string; route: 'injected' | 'in-context' | 'asked'; loaded: boolean; block: string }

/** The listing's name of a skill skill.prompt names: a plugin's as `plugin:skill` (the engine may give the bare name). */
export function listedName(e: { skill: string; pluginName?: string }): string {
  return e.pluginName === undefined || e.skill.includes(':') ? e.skill : `${e.pluginName}:${e.skill}`
}

export function sameSkill(listed: string, e: { skill: string; pluginName?: string }): boolean {
  return e.skill === listed || listedName(e) === listed
}

/** Loaded for the agent only when the file is known and its frontmatter has no key that does more than add text. */
export function routeOf(info: SkillInfo | null, inContext: boolean): 'in-context' | 'inject' | 'ask' {
  if (inContext) return 'in-context'
  return info === null || isRisky(info.keys) ? 'ask' : 'inject'
}

export function injectBlock(name: string, text: string): string {
  return `skill-pilot loaded the skill ${name} for this message because it looks relevant. It is already loaded: do not load it again with the Skill tool. If it does not fit what the user actually asked for, ignore it.\n\n${text}`
}

/** The cookbook's suggestion_block for one name. */
export function relevanceBlock(name: string): string {
  return `<skill_relevance>\nRelevant to the current request: ${name}. Ignore this if it does not fit what the user actually asked for.\n</skill_relevance>`
}

export function askBlock(name: string): string {
  return `${relevanceBlock(name)}\nLoad it with the Skill tool by its exact name, ${name}, before you start.`
}

/** The cookbook's suggestion_block with nothing to suggest: a sentence all the same. */
export function noneBlock(): string {
  return '<skill_relevance>\nNo skill in the roster appears relevant to this request.\n</skill_relevance>'
}

export function reminder(name: string): string {
  return `skill-pilot: the skill ${name} picked for this message is not loaded yet. Load it with the Skill tool by its exact name, ${name}, unless it does not fit what the user asked for.`
}

export function asked(name: string): Delivery {
  return { name, route: 'asked', loaded: false, block: askBlock(name) }
}

/** After the mod's own load: its text goes to the agent, unless none came, it is too long, or the file did more than add text. */
export function afterCapture(name: string, captured: { text: string; keys: readonly string[] } | null): Delivery {
  if (captured === null || captured.text.length > INJECT_MAX || isRisky(captured.keys)) return asked(name)
  return { name, route: 'injected', loaded: true, block: injectBlock(name, captured.text) }
}
