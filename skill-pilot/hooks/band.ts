// The one line above the prompt (design goal 4): which skill this message got and whether it is loaded. Pure.
import type { BandState, SkillFailure } from '../types'

export type BandLine = { text: string; tone: 'normal' | 'dim' | 'warn' }

const FAILURE_ZH: Record<SkillFailure, string> = {
  timeout: '超时',
  'no-key': '没有密钥',
  network: '连不上',
  http: '服务出错',
  'bad-answer': '回答不完整',
  'model-mismatch': '模型版本不符',
}

const PREFIX = 'skill · '

// Columns a character takes: two for the CJK ranges and full-width forms, one otherwise.
const WIDE = /[\u{1100}-\u{115f}\u{2e80}-\u{a4cf}\u{ac00}-\u{d7a3}\u{f900}-\u{faff}\u{fe30}-\u{fe4f}\u{ff00}-\u{ff60}\u{ffe0}-\u{ffe6}]/u
export function widthOf(text: string): number {
  let n = 0
  for (const ch of text) n += WIDE.test(ch) ? 2 : 1
  return n
}

// The head of a text within `columns`, an ellipsis after it when cut.
function cutEnd(text: string, columns: number): string {
  if (widthOf(text) <= columns) return text
  let out = ''
  for (const ch of text) {
    if (widthOf(out + ch + '…') > columns) break
    out += ch
  }
  return out + '…'
}

// A name cut in the middle to `columns`, its start and end kept: one character from each end in turn.
function cutMiddle(name: string, columns: number): string {
  if (widthOf(name) <= columns) return name
  const chars = [...name]
  let head = ''
  let tail = ''
  let i = 0
  let j = chars.length - 1
  let fromHead = true
  while (i <= j) {
    const h = fromHead ? head + chars[i] : head
    const t = fromHead ? tail : chars[j] + tail
    if (widthOf(h + '…' + t) > columns) break
    head = h
    tail = t
    if (fromHead) i++
    else j--
    fromHead = !fromHead
  }
  return head + '…' + tail
}

function skillLine(name: string, state: string, columns: number): string {
  const suffix = ' ' + state
  const room = columns - widthOf(PREFIX) - widthOf(suffix)
  return room >= 3 ? PREFIX + cutMiddle(name, room) + suffix : cutEnd(PREFIX + name + suffix, columns)
}

/** The band's line, or null to draw nothing (no message judged yet). */
export function bandLine(b: BandState, columns: number): BandLine | null {
  if (b.phase === 'idle') return null
  if (b.phase === 'no-key') return { text: cutEnd(PREFIX + '没有密钥，skill 列表未收起', columns), tone: 'warn' }
  if (b.phase === 'judging' || b.result === null) return { text: cutEnd(PREFIX + '判断中…', columns), tone: 'dim' }
  const r = b.result
  if (r.kind === 'failed') return { text: cutEnd(PREFIX + '没判断成：' + FAILURE_ZH[r.failure], columns), tone: 'warn' }
  if (r.kind === 'none') return { text: cutEnd(PREFIX + '这条消息没有需要的 skill', columns), tone: 'dim' }
  const d = b.delivery
  const state = d === null ? '' : d.route === 'in-context' ? '✓ 已在上下文' : d.loaded ? '✓ 已加载' : '… 等 agent 加载'
  return { text: skillLine(r.skill.name, state, columns).trimEnd(), tone: 'normal' }
}
