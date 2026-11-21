// The engine's skill listing: read into candidates, and folded into a note for the main agent (design goal 1).
// Pure functions: no $ calls. parseListing and mergeSkills are dispatch-pilot 1.0.3's, word for word.
import type { Config } from './config.ts'

import type { Skill } from '../types'

export type { Skill }

/** What the main agent reads in place of the listing. */
export const LISTING_NOTE =
  "skill-pilot leaves most of this session's skills out of this listing. A skill that fits a message is loaded or named beside it. For any other skill, load the skill skill-pilot:find-skill with the Skill tool, with a few words on the work as its args: it answers with the skills that fit. Any skill can also be loaded with the Skill tool by its exact name."

// The listing. Each skill is a line "- <name>: <description>", or "- <name>" with none; a name runs to the first
// colon followed by a space, so "superpowers:brainstorming" keeps its colon. A line that does not start with "- "
// continues the description above it; a blank line ends it. Entries are recognised by their own shape: the
// preamble is worded differently in a Code Mode session and an ordinary one.

const ENTRY = /^- (.+)$/
const WRAPPER = /<\/?system-reminder>/g

export function parseListing(text: string): Skill[] {
  const out: Skill[] = []
  const seen = new Set<string>()
  let open: Skill | null = null
  for (const raw of text.replace(WRAPPER, '\n').split('\n')) {
    const line = raw.trim()
    if (line === '') {
      open = null
      continue
    }
    const m = ENTRY.exec(line)
    if (m === null) {
      if (open !== null) open.description = open.description === '' ? line : open.description + '\n' + line
      continue
    }
    const body = m[1]!
    const cut = body.indexOf(': ')
    const name = (cut === -1 ? body : body.slice(0, cut)).trim()
    // A skill's name has no space: a bullet in prose ("- Use the exact name") is not an entry.
    if (name === '' || /\s/.test(name) || seen.has(name)) {
      open = null
      continue
    }
    seen.add(name)
    open = { name, description: cut === -1 ? '' : body.slice(cut + 2).trim() }
    out.push(open)
  }
  return out
}


// How this mod's own find-skill can appear in a listing; it is never a candidate.
const OWN = ['find-skill', 'skill-pilot:find-skill']

/**
 * The candidates after a main-loop listing. The engine sends the listing as a delta (measured on 2.1.327: 169 entries,
 * then a listing of the one skill added mid-session), so the held ones are kept: an entry of the listing replaces the
 * held one of the same name in place, new names are appended in listing order. This mod's find-skill is left out.
 */
export function mergeSkills(held: readonly Skill[], listed: readonly Skill[]): Skill[] {
  const out = held.filter((s) => !OWN.includes(s.name))
  for (const s of listed) {
    if (OWN.includes(s.name)) continue
    const at = out.findIndex((h) => h.name === s.name)
    if (at === -1) out.push(s)
    else out[at] = s
  }
  return out
}

const entryLine = (s: Skill): string => (s.description === '' ? '- ' + s.name : '- ' + s.name + ': ' + s.description)

/** The listing as the main agent reads it: the note, then the never-hidden skills as the listing gave them. */
export function foldedListing(cfg: Config, listed: readonly Skill[]): string {
  const kept = listed.filter((s) => cfg.neverHide.includes(s.name))
  return kept.length === 0 ? LISTING_NOTE : [LISTING_NOTE, '', 'These skills stay listed:', ...kept.map(entryLine)].join('\n')
}

/** The skills a message may be given: less the never-recommended and those only a person may start. */
export function candidatesOf(cfg: Config, skills: readonly Skill[], userOnly: ReadonlySet<string>): Skill[] {
  return skills.filter((s) => !cfg.neverRecommend.includes(s.name) && !userOnly.has(s.name))
}
