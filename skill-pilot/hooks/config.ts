// The options (plugin.json userConfig) as the mod reads them. Pure: no $ calls.

export type Bars = { action: number; named: number; fits: number }

export type Config = {
  enabled: boolean
  backend: 'drex' | 'jev'
  /** On a failed request, ask the other backend once (needs both keys). */
  fallback: boolean
  drexApiKey: string
  jevApiKey: string
  drexModel: string
  jevModel: string
  /** Never suggested or loaded for the agent; still loadable by name and found by find-skill. */
  neverRecommend: string[]
  /** Kept in the folded listing as they came. */
  neverHide: string[]
  /** The most a message waits for the judgement, both requests together. */
  timeoutMs: number
  /** The cookbook's ACTION_THRESHOLD, NAMED_THRESHOLD and FITS_THRESHOLD. */
  bars: Bars
}

const DEFAULT_BARS: Bars = { action: 0.3, named: 0.5, fits: 0.3 }

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback
}

// A blank string counts as unset, so a cleared field cannot send an empty model name.
function text(v: unknown, fallback: string): string {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : fallback
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.find((a) => a === v) ?? fallback
}

// The options are strings (a select), or numbers when set by hand.
function num(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback
}

/** Skill names from an option: commas, spaces and line breaks all separate; each once, in order. */
export function parseNames(v: unknown): string[] {
  if (typeof v !== 'string') return []
  return [...new Set(v.split(/[\s,]+/).filter((s) => s !== ''))]
}

export function readConfig(options: Record<string, unknown>): Config {
  return {
    enabled: bool(options.enabled, true),
    backend: oneOf(options.backend, ['drex', 'jev'] as const, 'drex'),
    fallback: bool(options.fallback, false),
    drexApiKey: text(options.drexApiKey, ''),
    jevApiKey: text(options.jevApiKey, ''),
    drexModel: text(options.drexModel, 'drex-max-v1.2'),
    jevModel: text(options.jevModel, 'jev-latest'),
    neverRecommend: parseNames(options.neverRecommend),
    neverHide: parseNames(options.neverHide),
    timeoutMs: num(options.timeoutMs, 4000, 500, 9500),
    bars: {
      action: num(options.skillAction, DEFAULT_BARS.action, 0, 1),
      named: num(options.skillNamed, DEFAULT_BARS.named, 0, 1),
      fits: num(options.skillFits, DEFAULT_BARS.fits, 0, 1),
    },
  }
}
