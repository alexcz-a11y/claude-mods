// The final review's findings (2026-11-21): when the mod may count a skill as read by the main agent, and when it may
// load one for it.
import { expect, test } from 'claude-code/testing'

import { askBlock, relevanceBlock } from '../hooks/load.ts'
import { HOME, KEYS, agentLoads, attach, listingOf, picks, start, submit, world } from './support/world.ts'

const GRILL = { name: 'grilling', description: 'Grill the user about a plan.' }
const PDF = { name: 'pdf', description: 'Fill in PDF forms.' }
const BUILTIN = { name: 'plugin-authoring', description: 'Make a mod.' }
const GRILL_PATH = HOME + '/.claude/skills/grilling/SKILL.md'
const FILES = { [GRILL_PATH]: '---\nname: grilling\ndescription: Grill.\n---\n\nInterview the user relentlessly.' }
const GRILL_TEXT = { text: 'Base directory for this skill: /h/.claude/skills/grilling\n\nInterview the user relentlessly.', frontmatter: { name: 'grilling', description: 'Grill.' }, path: GRILL_PATH }
const contextOf = (w: ReturnType<typeof world>, i: number) => (w.submitted[i]?.context ?? []).join('\n---\n')

test('子 agent 加载过的 skill（skill.prompt 不带 agentId）不算主 agent 已读到：再推荐时照样代为加载', { options: KEYS }, async ($, on) => {
  const w = world($, on, { files: FILES, answer: picks('grilling'), skillText: () => GRILL_TEXT })
  await start($)
  await attach($, listingOf([GRILL, PDF]))
  // A subagent's own Skill call, and a subagent's preload (skill.prompt alone).
  await agentLoads($, 'grilling', 'agent-1')
  await $.skill.prompt({ skill: 'grilling', text: GRILL_TEXT.text, frontmatter: GRILL_TEXT.frontmatter, source: 'userSettings', path: GRILL_PATH } as never)
  await submit($, 'Grill me on my plan.')
  expect(contextOf(w, 0)).toContain('skill-pilot loaded the skill grilling for this message')
})

test('主 agent 自己用 Skill 工具加载过：再推荐时只点名', { options: KEYS }, async ($, on) => {
  const w = world($, on, { files: FILES, answer: picks('grilling'), skillText: () => GRILL_TEXT })
  await start($)
  await attach($, listingOf([GRILL, PDF]))
  await agentLoads($, 'grilling')
  await submit($, 'Grill me on my plan.')
  expect(contextOf(w, 0)).toBe(relevanceBlock('grilling'))
})

test('消息被拦下（drop）：注入过的 skill 不算已加载，下一条照样代为加载', { options: KEYS }, async ($, on) => {
  const w = world($, on, { files: FILES, answer: picks('grilling'), skillText: () => GRILL_TEXT, drop: (text) => (text.includes('first') ? 'usage limit reached' : null) })
  await start($)
  await attach($, listingOf([GRILL, PDF]))
  await submit($, 'Grill me on my plan, first try.')
  await submit($, 'Grill me on my plan, again.')
  expect(w.toolCalls).toEqual(['grilling', 'grilling'])
  expect(contextOf(w, 0)).toContain('skill-pilot loaded the skill grilling for this message')
})

test('斜杠命令不判断；人打的 /skill 算已加载', { options: KEYS }, async ($, on) => {
  const w = world($, on, { files: FILES, answer: picks('grilling'), skillText: () => GRILL_TEXT })
  await start($)
  await attach($, listingOf([GRILL, PDF]))
  await submit($, '/model', { kind: 'composer' }, { command: { name: 'model', args: '' } })
  await submit($, '/grilling my plan', { kind: 'composer' }, { command: { name: 'grilling', args: 'my plan' } })
  expect(w.fetched).toEqual([])
  await submit($, 'Grill me on my plan.')
  expect(w.toolCalls).toEqual([])
  expect(contextOf(w, 2)).toBe(relevanceBlock('grilling'))
})

test('没有文件的 skill（built-in、MCP）加载过一次也不代为加载', { options: KEYS }, async ($, on) => {
  const w = world($, on, { answer: picks('plugin-authoring'), skillText: () => ({ text: 'Make a mod.' }) })
  await start($)
  await attach($, listingOf([BUILTIN, PDF]))
  await $.skill.prompt({ skill: 'plugin-authoring', text: 'Make a mod.', frontmatter: {}, source: 'built-in' } as never)
  await submit($, 'Add a /stats command to my mod.')
  expect(w.toolCalls).toEqual([])
  expect(contextOf(w, 0)).toBe(askBlock('plugin-authoring'))
})

test('你的权限规则不放行 Skill：不代为加载，要求 agent 自己加载', { options: KEYS }, async ($, on) => {
  const w = world($, on, { files: FILES, answer: picks('grilling'), skillText: () => GRILL_TEXT, check: () => 'ask' })
  await start($)
  await attach($, listingOf([GRILL, PDF]))
  await submit($, 'Grill me on my plan.')
  expect(w.checks).toEqual(['grilling'])
  expect(w.toolCalls).toEqual([])
  expect(contextOf(w, 0)).toBe(askBlock('grilling'))
})

const fallsBack = [
  ['正文超过 30000 字符', () => ({ ...GRILL_TEXT, text: 'x'.repeat(30001) })],
  ['Skill 工具调用失败', () => null],
  ['截到的 frontmatter 有 hooks', () => ({ ...GRILL_TEXT, frontmatter: { ...GRILL_TEXT.frontmatter, hooks: {} } })],
] as const
for (const [why, skillText] of fallsBack) {
  test('退路：' + why + ' → 要求 agent 自己加载，不算已加载', { options: KEYS }, async ($, on) => {
    const w = world($, on, { files: FILES, answer: picks('grilling'), skillText })
    await start($)
    await attach($, listingOf([GRILL, PDF]))
    await submit($, 'Grill me on my plan.')
    expect(contextOf(w, 0)).toBe(askBlock('grilling'))
    await submit($, 'Grill me on my plan again.')
    expect(contextOf(w, 1)).toBe(askBlock('grilling'))
  })
}
