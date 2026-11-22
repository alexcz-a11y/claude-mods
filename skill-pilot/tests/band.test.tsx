import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { bandLine } from '../hooks/band.ts'
import { reminder } from '../hooks/load.ts'
import { HOME, KEYS, agentLoads, attach, listingOf, picks, start, submit, world } from './support/world.ts'

const ABOVE = { plugin: 'skill-pilot', component: 'AbovePrompt', requestId: 'band', surface: 'terminal', props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 12, bodyColumns: 120, scroll: { offset: 0, bodyRows: 12 }, view: {} } } as const

const skill = (name: string) => ({ kind: 'skill', skill: { name, description: '' } }) as const
const delivery = (name: string, route: 'injected' | 'in-context' | 'asked', loaded: boolean) => ({ name, route, loaded, block: '' })
const B = 'superpowers:brainstorming'

test('一行的文字逐字', () => {
  expect(bandLine({ phase: 'idle', result: null, delivery: null }, 120)).toBe(null)
  expect(bandLine({ phase: 'judging', result: null, delivery: null }, 120)).toEqual({ text: 'skill · 判断中…', tone: 'dim' })
  expect(bandLine({ phase: 'done', result: skill(B), delivery: delivery(B, 'injected', true) }, 120)).toEqual({ text: 'skill · superpowers:brainstorming ✓ 已加载', tone: 'normal' })
  expect(bandLine({ phase: 'done', result: skill(B), delivery: delivery(B, 'in-context', true) }, 120)?.text).toBe('skill · superpowers:brainstorming ✓ 已在上下文')
  expect(bandLine({ phase: 'done', result: skill(B), delivery: delivery(B, 'asked', false) }, 120)?.text).toBe('skill · superpowers:brainstorming … 等 agent 加载')
  expect(bandLine({ phase: 'done', result: skill(B), delivery: delivery(B, 'asked', true) }, 120)?.text).toBe('skill · superpowers:brainstorming ✓ 已加载')
  expect(bandLine({ phase: 'done', result: { kind: 'none', detail: '' }, delivery: null }, 120)).toEqual({ text: 'skill · 这条消息没有需要的 skill', tone: 'dim' })
  expect(bandLine({ phase: 'no-key', result: null, delivery: null }, 120)).toEqual({ text: 'skill · 没有密钥，skill 列表未收起', tone: 'warn' })
  const failed = (failure: 'timeout' | 'no-key' | 'network' | 'http' | 'bad-answer' | 'model-mismatch') => bandLine({ phase: 'done', result: { kind: 'failed', failure, detail: '' }, delivery: null }, 120)
  expect(failed('timeout')).toEqual({ text: 'skill · 没判断成：超时', tone: 'warn' })
  expect([failed('no-key'), failed('network'), failed('http'), failed('bad-answer'), failed('model-mismatch')].map((l) => l?.text.slice('skill · 没判断成：'.length))).toEqual(['没有密钥', '连不上', '服务出错', '回答不完整', '模型版本不符'])
})

test('窄的时候从名字中间截短，保留状态词', () => {
  const line = bandLine({ phase: 'done', result: skill(B), delivery: delivery(B, 'injected', true) }, 30)
  expect(line?.text.startsWith('skill · ')).toBe(true)
  expect(line?.text.endsWith(' ✓ 已加载')).toBe(true)
  expect(line?.text).toContain('…')
  // CJK characters take two columns.
  const width = [...(line?.text ?? '')].reduce((n, ch) => n + (/[\u{3000}-\u{9fff}\u{ff00}-\u{ffef}]/u.test(ch) ? 2 : 1), 0)
  expect(width).toBeLessThanOrEqual(30)
})

const GRILL = { name: 'grilling', description: 'Grill the user about a plan.' }
const DEPLOY = { name: 'deploy', description: 'Deploy the app.' }
const FILES = {
  [HOME + '/.claude/skills/grilling/SKILL.md']: '---\ndescription: Grill.\n---\n\nInterview the user.',
  [HOME + '/.claude/skills/deploy/SKILL.md']: '---\ndescription: Deploy.\nallowed-tools: Bash\n---\n\nRun it.',
}

async function bandText($: Engine): Promise<string | undefined> {
  const ui = await $.ui.mount(ABOVE)
  const found = await ui.find({ type: 'Text', text: /^skill · / })
  await ui.unmount()
  return found?.text
}

test('输入框上方：推荐并加载后显示 ✓ 已加载', { options: KEYS }, async ($, on) => {
  world($, on, { files: FILES, answer: picks('grilling'), skillText: () => ({ text: 'Base directory for this skill: /h/.claude/skills/grilling\n\nInterview the user.' }) })
  await start($)
  await attach($, listingOf([GRILL, DEPLOY]))
  await submit($, 'Grill me on my plan.')
  expect(await bandText($)).toBe('skill · grilling ✓ 已加载')
})

test('退路：第二步起还没加载就提醒一次；agent 加载后变成 ✓', { options: KEYS }, async ($, on) => {
  const w = world($, on, { files: FILES, answer: picks('deploy'), skillText: () => ({ text: 'Base directory for this skill: /h/.claude/skills/deploy\n\nRun it.', frontmatter: { 'allowed-tools': 'Bash' } }) })
  await start($)
  await attach($, listingOf([GRILL, DEPLOY]))
  await submit($, 'Deploy to staging.')
  await $.turn.start({ turnId: 't1', text: 'Deploy to staging.' })
  expect(await bandText($)).toBe('skill · deploy … 等 agent 加载')
  const step = async (index: number) => {
    const s = $.turn.step({ turnId: 't1', index, model: 'claude-opus-5-5', messageCount: 1 } as never)
    for await (const _ of s) {
      // read to the end
    }
  }
  await step(0)
  expect(w.appended).toEqual([])
  await step(1)
  expect(w.appended.length).toBe(1)
  await step(2)
  expect(w.appended.length).toBe(1)
  expect(JSON.stringify(w.appended[0])).toContain(JSON.stringify(reminder('deploy')).slice(1, -1))
  // A subagent's load of it does not tick it; the main agent's does.
  await agentLoads($, 'deploy', 'agent-1')
  expect(await bandText($)).toBe('skill · deploy … 等 agent 加载')
  await agentLoads($, 'deploy')
  expect(await bandText($)).toBe('skill · deploy ✓ 已加载')
})

// AbovePrompt is asked once per plugin, for its own row; a hook beneath naming this plugin draws into this mod's row.
test('别的 mod 在这一行画的内容留在下面', { options: KEYS }, async ($, on) => {
  world($, on, { files: FILES, answer: picks('grilling'), skillText: () => ({ text: 'Base directory for this skill: /h/.claude/skills/grilling\n\nInterview the user.' }) })
  on('ui.render', { component: 'AbovePrompt', plugin: 'skill-pilot' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>another mod's row</Text>
  })
  await start($)
  await attach($, listingOf([GRILL, DEPLOY]))
  await submit($, 'Grill me on my plan.')
  const ui = await $.ui.mount(ABOVE)
  expect((await ui.find({ type: 'Text', text: /^skill · / }))?.text).toBe('skill · grilling ✓ 已加载')
  expect((await ui.find({ type: 'Text', text: "another mod's row" }))?.text).toBe("another mod's row")
  await ui.unmount()
})
