// skill-pilot's $.state contract: every key a hook reads or writes, by hand, committed.

/** A skill as the engine's listing names it. */
export type Skill = { name: string; description: string }

/** Why a decision request failed (backend.ts's Failure). */
export type SkillFailure = 'no-key' | 'timeout' | 'http' | 'network' | 'bad-answer' | 'model-mismatch'

/** What a message's judgement came to. */
export type Judgement = { kind: 'skill'; skill: Skill } | { kind: 'none'; detail: string } | { kind: 'failed'; failure: SkillFailure; detail: string }

/** How a message's skill reached the agent: loaded for it, already in its context, or asked of it. */
export type Delivery = { name: string; route: 'injected' | 'in-context' | 'asked'; loaded: boolean; block: string }

/** What the mod knows of one skill's file: read from its SKILL.md, or learned when it was loaded (skill.prompt). */
export type SkillInfo = {
  /** Its SKILL.md (or command file), absolute; null when it was learned without one. */
  path: string | null
  /** The frontmatter's top-level keys. */
  keys: string[]
  /** disable-model-invocation: true — only a person may start it. */
  userOnly: boolean
  /** The frontmatter's description, whole (the listing's may be cut short). */
  descriptionFull: string
  /** The opening of its instructions, at most EXCERPT_CHARS. */
  excerpt: string
}

/** The message being judged or last judged, until the next one. */
export type TurnState = {
  /** Its turn, once turn.start has claimed it. */
  turnId: string | null
  text: string
  /** The message before it, for recent_context. */
  recent: string
  result: Judgement | null
  delivery: Delivery | null
  /** The one reminder of an asked skill has been sent. */
  reminded: boolean
  /** Held for the first listing of its turn: no candidate was known when it was sent. */
  due: boolean
}

/** What the band above the prompt shows. */
export type BandState = { phase: 'idle' | 'judging' | 'done' | 'no-key'; result: Judgement | null; delivery: Delivery | null }

declare module 'claude-code' {
  interface PluginState {
    'skill-pilot': {
      /** Per skill name: what is known of its file this session; null when looked for and not found. */
      known: Record<string, SkillInfo | null>
      /** The skills loaded this session (by this mod or by the agent), until a compaction. */
      loaded: string[]
      /** The candidates: every skill the main loop's listings named, merged. */
      skills: Skill[]
      turn: TurnState | null
      band: BandState
    }
  }
}
