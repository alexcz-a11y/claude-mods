// skill-pilot's $.state contract: every key a hook reads or writes, by hand, committed.

/** A skill as the engine's listing names it. */
export type SkillName = string

declare module 'claude-code' {
  interface PluginState {
    'skill-pilot': {}
  }
}
