// A skill's file: its frontmatter keys, its whole description and the opening of its instructions, and where to look
// for it by name (design goal 3). Pure functions: no $ calls.
import type { SkillInfo } from '../types'

export type { SkillInfo }

/** Frontmatter keys whose skill may do more than add its text when loaded: grants, a forked agent, another model, hooks. */
export const RISKY_KEYS = ['allowed-tools', 'context', 'agent', 'model', 'hooks'] as const
/** The cookbook's EXCERPT_CHARS: the opening of SKILL.md each candidate brings to the second request. */
export const EXCERPT_CHARS = 700

export function isRisky(keys: readonly string[]): boolean {
  return keys.some((k) => (RISKY_KEYS as readonly string[]).includes(k))
}

const KEY = /^([A-Za-z0-9_-]+):(.*)$/
const BLOCK = /^[>|][+-]?$/

function unquote(v: string): string {
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) return v.slice(1, -1).replace(/\\"/g, '"')
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'")
  return v
}

/**
 * Enough of YAML to tell which top-level keys a SKILL.md sets and to read its description: a key starts a line at the
 * first column; a description is one line, quoted or not, a folded or literal block, or a plain line with indented
 * continuations (all joined with spaces).
 */
export function parseSkillFile(text: string): { keys: string[]; userOnly: boolean; descriptionFull: string; body: string } {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  if (lines[0]?.trim() !== '---') return { keys: [], userOnly: false, descriptionFull: '', body: text }
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---')
  if (end === -1) return { keys: [], userOnly: false, descriptionFull: '', body: text }
  const front = lines.slice(1, end)
  const keys: string[] = []
  let userOnly = false
  let description = ''
  for (let i = 0; i < front.length; i++) {
    const m = KEY.exec(front[i]!)
    if (m === null) continue
    const key = m[1]!
    const value = m[2]!.trim()
    keys.push(key)
    if (key === 'disable-model-invocation') userOnly = value === 'true'
    if (key !== 'description') continue
    const more: string[] = []
    for (let j = i + 1; j < front.length && !KEY.test(front[j]!); j++) if (front[j]!.trim() !== '') more.push(front[j]!.trim())
    description = BLOCK.test(value) ? more.join(' ') : [unquote(value), ...more].filter((s) => s !== '').join(' ')
  }
  return { keys, userOnly, descriptionFull: description, body: lines.slice(end + 1).join('\n').replace(/^\n+/, '') }
}

export function infoFrom(path: string, text: string): SkillInfo {
  const f = parseSkillFile(text)
  return { path, keys: f.keys, userOnly: f.userOnly, descriptionFull: f.descriptionFull, excerpt: f.body.slice(0, EXCERPT_CHARS) }
}

const BASE_LINE = /^Base directory for this skill: [^\n]*\n+/

// Sources whose skills have no file to read (a built-in's frontmatter is {}, its grants are in code): never loaded for the agent.
const FILELESS: readonly string[] = ['built-in', 'mcp', 'syncedSkills']

/**
 * What skill.prompt tells of a skill as it is loaded: its frontmatter and path, and its text (less the engine's first
 * line). With no file, a frontmatter the engine could not read, or a source without files, the path is null: what the
 * frontmatter says is then not known, and the skill is asked of the agent (routeOf).
 */
export function infoFromPrompt(e: { path?: string; frontmatter?: Record<string, unknown>; source?: string; frontmatterProblem?: string }, text: string): SkillInfo {
  const fm = e.frontmatter ?? {}
  const known = e.path !== undefined && e.frontmatterProblem === undefined && !FILELESS.includes(e.source ?? '')
  return {
    path: known ? (e.path ?? null) : null,
    keys: Object.keys(fm),
    userOnly: fm['disable-model-invocation'] === true,
    descriptionFull: typeof fm.description === 'string' ? fm.description : '',
    excerpt: text.replace(BASE_LINE, '').slice(0, EXCERPT_CHARS),
  }
}

type Installed = { plugins?: Record<string, { installPath?: unknown }[] | undefined> }

/**
 * Where a skill's file may be, most specific first. A bare name: the project's skills, then the person's. A plugin's
 * (`plugin:skill`): each install of that plugin (installed_plugins.json), as a skill or as a command.
 */
export function candidatePaths(name: string, home: string, cwd: string, installed: unknown): string[] {
  const cut = name.indexOf(':')
  if (cut === -1) {
    return [...(cwd ? [`${cwd}/.claude/skills/${name}/SKILL.md`] : []), ...(home ? [`${home}/.claude/skills/${name}/SKILL.md`] : [])]
  }
  const plugin = name.slice(0, cut)
  const skill = name.slice(cut + 1)
  const plugins = (installed !== null && typeof installed === 'object' ? (installed as Installed).plugins : undefined) ?? {}
  const out: string[] = []
  for (const [key, installs] of Object.entries(plugins)) {
    if (!key.startsWith(plugin + '@') || !Array.isArray(installs)) continue
    for (const one of installs) {
      if (typeof one?.installPath !== 'string') continue
      out.push(`${one.installPath}/skills/${skill}/SKILL.md`, `${one.installPath}/commands/${skill}.md`)
    }
  }
  return [...new Set(out)]
}
