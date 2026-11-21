// Finding a skill's file by name and keeping what it says for the session (design goal 3).
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { candidatePaths, infoFrom } from '../catalog.ts'
import type { SkillInfo } from '../catalog.ts'

const KNOWN = atom({ plugin: 'skill-pilot', key: 'known' } as const, {})

// The session's working folder, from session.start (a hot reload runs it again); only the project's skills need it.
let cwd = ''

export function setCwd(dir: string): void {
  cwd = dir
}

async function installedPlugins($: EngineInterface, home: string): Promise<unknown> {
  try {
    return JSON.parse(await $.fs.read(`${home}/.claude/plugins/installed_plugins.json`, { as: 'text' }))
  } catch {
    return null
  }
}

/** What is known of a skill's file: this session's record, else its file found by name (then recorded); null for none. */
export async function infoOf($: EngineInterface, name: string): Promise<SkillInfo | null> {
  const known = await read($, KNOWN)
  if (Object.hasOwn(known, name)) return known[name] ?? null
  const home = (await $.env.get('HOME')) ?? ''
  const paths = candidatePaths(name, home, cwd, name.includes(':') ? await installedPlugins($, home) : null)
  let found: SkillInfo | null = null
  for (const path of paths) {
    try {
      found = infoFrom(path, await $.fs.read(path, { as: 'text' }))
      break
    } catch {
      // not there: the next place
    }
  }
  await update($, KNOWN, (k) => ({ ...k, [name]: found }))
  return found
}

/** What a load (skill.prompt) told of a skill, kept over whatever was read before. */
export async function learn($: EngineInterface, name: string, info: SkillInfo): Promise<void> {
  await update($, KNOWN, (k) => ({ ...k, [name]: info }))
}

/** The skills known to be only a person's to start (disable-model-invocation): never offered as candidates. */
export async function userOnlyNames($: EngineInterface): Promise<Set<string>> {
  const known = await read($, KNOWN)
  return new Set(Object.entries(known).filter(([, info]) => info?.userOnly === true).map(([name]) => name))
}
