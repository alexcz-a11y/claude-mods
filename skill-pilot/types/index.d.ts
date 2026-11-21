// skill-pilot's $.state contract: every key a hook reads or writes, by hand, committed.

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

declare module 'claude-code' {
  interface PluginState {
    'skill-pilot': {
      /** Per skill name: what is known of its file this session; null when looked for and not found. */
      known: Record<string, SkillInfo | null>
      /** The skills loaded this session (by this mod or by the agent), until a compaction. */
      loaded: string[]
    }
  }
}
