// Loading a skill for the agent through the engine's own Skill tool, and noticing every load (design goal 3).
import { atom, read, update } from 'claude-code'
import type { EngineInterface, SkillPromptInput } from 'claude-code'

import { infoFromPrompt } from '../catalog.ts'
import type { Skill } from '../listing.ts'
import { afterCapture, asked, listedName, relevanceBlock, routeOf } from '../load.ts'
import type { Delivery } from '../load.ts'
import { infoOf, learn } from './catalog.ts'

const LOADED = atom({ plugin: 'skill-pilot', key: 'loaded' } as const, [])

// The skills this mod is loading right now, and the text skill.prompt gave for each. Only the span of one $.tool.call
// uses them: the engine runs skill.prompt inside that call (measured on 2.1.330). A hot reload in between loses one
// load, and that message's skill is asked of the agent instead.
const pending = new Set<string>()
const captured = new Map<string, { text: string; keys: string[] }>()

/** The picked skill to the agent: as a note when already loaded this session, its text when safe, else asked of it. */
export async function deliver($: EngineInterface, skill: Skill): Promise<Delivery> {
  const name = skill.name
  const inContext = (await read($, LOADED)).includes(name)
  if (inContext) return { name, route: 'in-context', loaded: true, block: relevanceBlock(name) }
  if (routeOf(await infoOf($, name), false) === 'ask') return asked(name)
  // $.tool.call runs past the person's rules (an ask becomes an allow, their denies don't cover it): ask them first.
  const decision = await $.tool.check({ tool: 'Skill', input: { skill: name } }).then(
    (r) => r.decision,
    () => 'deny' as const,
  )
  if (decision !== 'allow') return asked(name)
  pending.add(name)
  captured.delete(name)
  try {
    await $.tool.call({ tool: 'Skill', skill: name })
  } catch {
    return asked(name)
  } finally {
    pending.delete(name)
  }
  const got = captured.get(name) ?? null
  captured.delete(name)
  const d = afterCapture(name, got)
  if (d.route === 'injected') await markLoaded($, name)
  return d
}

export async function markLoaded($: EngineInterface, name: string): Promise<void> {
  await update($, LOADED, (l) => (l.includes(name) ? l : [...l, name]))
}

/** A message whose skill this mod loaded did not go in (dropped): the agent never read it. */
export async function unmarkLoaded($: EngineInterface, name: string): Promise<void> {
  await update($, LOADED, (l) => l.filter((n) => n !== name))
}

/** Whether this mod is loading the skill right now (its own $.tool.call, heard by its own tool.call hook). */
export function isOurs(name: string): boolean {
  return pending.has(name)
}

/** After a compaction the text this mod put in may be gone: every skill may be loaded again. */
export async function forgetLoaded($: EngineInterface): Promise<void> {
  await update($, LOADED, () => [])
}

/**
 * Every skill.prompt, once the chain has answered: what it tells of the skill is kept, and this mod's own load is
 * captured for deliver(). Nothing is marked loaded here: skill.prompt carries no agentId, and a subagent's load or
 * preload raises it too. The main agent's loads are marked at its Skill call (noteMainLoad), a person's /name at
 * prompt.submit.
 */
export async function onSkillPrompt($: EngineInterface, e: SkillPromptInput, text: string): Promise<void> {
  const name = listedName(e)
  const info = infoFromPrompt({ path: e.path, frontmatter: e.frontmatter as Record<string, unknown>, source: e.source, frontmatterProblem: e.frontmatterProblem }, text)
  await learn($, name, info)
  if (pending.has(name)) captured.set(name, { text, keys: info.keys })
}
