import { expect, test } from 'claude-code/testing'

import { LISTING_NOTE } from '../hooks/listing.ts'
import { askBlock, noneBlock, relevanceBlock } from '../hooks/load.ts'
import { HOME, KEYS, attach, listingOf, picks, start, submit, world } from './support/world.ts'

const GRILL = { name: 'grilling', description: 'Grill the user about a plan.' }
const PDF = { name: 'pdf', description: 'Fill in PDF forms.' }
const DEPLOY = { name: 'deploy', description: 'Deploy the app.' }
const GRILL_FILE = '---\nname: grilling\ndescription: Grill the user about a plan, relentlessly.\n---\n\nInterview the user relentlessly.'
const DEPLOY_FILE = '---\nname: deploy\ndescription: Deploy the app.\nallowed-tools: Bash\n---\n\nRun the deploy.'
const FILES = { [HOME + '/.claude/skills/grilling/SKILL.md']: GRILL_FILE, [HOME + '/.claude/skills/deploy/SKILL.md']: DEPLOY_FILE }
const GRILL_TEXT = { text: 'Base directory for this skill: /h/.claude/skills/grilling\n\nInterview the user relentlessly.', frontmatter: { name: 'grilling', description: 'Grill.' }, path: HOME + '/.claude/skills/grilling/SKILL.md' }

const contextOf = (w: ReturnType<typeof world>, i = 0) => (w.submitted[i]?.context ?? []).join('\n---\n')

test('推荐一个安全的 skill：正文随消息交给 agent', { options: KEYS }, async ($, on) => {
  const w = world($, on, { files: FILES, answer: picks('grilling'), skillText: () => GRILL_TEXT })
  await start($)
  const folded = await attach($, listingOf([GRILL, PDF]))
  expect(folded.text).toBe(LISTING_NOTE)
  await submit($, 'Grill me on my plan to move the database.')
  expect(w.toolCalls).toEqual(['grilling'])
  expect(contextOf(w)).toContain('skill-pilot loaded the skill grilling for this message')
  expect(contextOf(w)).toContain('Interview the user relentlessly.')
  // The second request read the file: the whole description and the opening of its instructions.
  expect(JSON.stringify(w.fetched[1].questions.which.criteria)).toContain('Grill the user about a plan, relentlessly. — Interview the user relentlessly.')
})

test('有 allowed-tools 的 skill：不代为加载，要求 agent 自己加载', { options: KEYS }, async ($, on) => {
  const w = world($, on, { files: FILES, answer: picks('deploy'), skillText: () => GRILL_TEXT })
  await start($)
  await attach($, listingOf([DEPLOY, PDF]))
  await submit($, 'Deploy the app to staging.')
  expect(w.toolCalls).toEqual([])
  expect(contextOf(w)).toBe(askBlock('deploy'))
})

test('门控没过：发一句没有相关 skill', { options: KEYS }, async ($, on) => {
  const w = world($, on, { files: FILES, answer: picks('grilling', { wanted: false }) })
  await start($)
  await attach($, listingOf([GRILL, PDF]))
  await submit($, 'What is a monad?')
  expect(w.fetched.length).toBe(1)
  expect(contextOf(w)).toBe(noneBlock())
})

test('判断失败：消息照常进去，什么也不加', { options: KEYS }, async ($, on) => {
  const w = world($, on, { files: FILES })
  await start($)
  await attach($, listingOf([GRILL, PDF]))
  await submit($, 'Grill me.')
  expect(w.fetched.length).toBe(1)
  expect(w.submitted[0]?.text).toBe('Grill me.')
  expect(w.submitted[0]?.context ?? []).toEqual([])
})

test('没有密钥：列表原样，不发请求', { options: {} }, async ($, on) => {
  const w = world($, on, { files: FILES })
  await start($)
  const listing = listingOf([GRILL, PDF])
  expect((await attach($, listing)).text).toBe(listing)
  await submit($, 'Grill me.')
  expect(w.fetched).toEqual([])
})

test('派出的 agent 的列表原样', { options: KEYS }, async ($, on) => {
  world($, on, { files: FILES })
  await start($)
  const listing = listingOf([GRILL, PDF])
  expect((await attach($, listing, 'agent-1')).text).toBe(listing)
})

test('会话第一条消息先于列表：这一轮的第一份列表到了再判断，加载块接在说明后面', { options: KEYS }, async ($, on) => {
  const w = world($, on, { files: FILES, answer: picks('grilling'), skillText: () => GRILL_TEXT })
  await start($)
  await submit($, 'Grill me on my plan.')
  expect(w.fetched).toEqual([])
  await $.turn.start({ turnId: 't1', text: 'Grill me on my plan.' })
  const folded = await attach($, listingOf([GRILL, PDF]))
  expect(folded.text?.startsWith(LISTING_NOTE + '\n\n')).toBe(true)
  expect(folded.text).toContain('skill-pilot loaded the skill grilling for this message')
  // Judged once: a later listing in the same turn adds nothing.
  const again = await attach($, listingOf([{ name: 'new-one', description: 'Added mid-session.' }]))
  expect(again.text).toBe(LISTING_NOTE)
})

test('永不推荐：不在选项里', { options: { ...KEYS, neverRecommend: 'pdf' } }, async ($, on) => {
  const w = world($, on, { files: FILES, answer: picks('grilling'), skillText: () => GRILL_TEXT })
  await start($)
  await attach($, listingOf([GRILL, PDF]))
  await submit($, 'Grill me.')
  expect(Object.keys(w.fetched[0].questions.skill_0?.criteria ?? { grilling: null })).not.toContain('pdf')
})

test('永不屏蔽：收起后的列表里照原样还在', { options: { ...KEYS, neverHide: 'pdf' } }, async ($, on) => {
  world($, on, { files: FILES })
  await start($)
  expect((await attach($, listingOf([GRILL, PDF]))).text).toBe(LISTING_NOTE + '\n\nThese skills stay listed:\n- pdf: Fill in PDF forms.')
})

test('同一个 skill 再被推荐：已在上下文，不再注入；压缩之后再注入一次；文件只读一次', { options: KEYS }, async ($, on) => {
  const w = world($, on, { files: FILES, answer: picks('grilling'), skillText: () => GRILL_TEXT })
  await start($)
  await attach($, listingOf([GRILL, PDF]))
  await submit($, 'Grill me on plan A.')
  await submit($, 'Grill me on plan B.')
  expect(w.toolCalls).toEqual(['grilling'])
  expect(contextOf(w, 1)).toBe(relevanceBlock('grilling'))
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [] }] } as never)
  await submit($, 'Grill me on plan C.')
  expect(w.toolCalls).toEqual(['grilling', 'grilling'])
  // Looked for once (the project's folder, then the person's), then known for the session.
  expect(w.reads.filter((p) => p.endsWith('/grilling/SKILL.md'))).toEqual(['/w/.claude/skills/grilling/SKILL.md', HOME + '/.claude/skills/grilling/SKILL.md'])
})

test('剩下的时间不到 500 ms：不发第二次请求，什么也不加', { options: KEYS }, async ($, on) => {
  let clock: { advance(ms: number): Promise<unknown> } | null = null
  const w = world($, on, {
    files: FILES,
    answer: async (body, n) => {
      if (n === 1) await clock?.advance(3600)
      return picks('grilling')(body)
    },
  })
  clock = w.clock
  await start($)
  await attach($, listingOf([GRILL, PDF]))
  await submit($, 'Grill me.')
  expect(w.fetched.length).toBe(1)
  expect(w.submitted[0]?.context ?? []).toEqual([])
})

test('agent 交回的、插进正在跑的一轮的消息不判断', { options: KEYS }, async ($, on) => {
  const w = world($, on, { files: FILES, answer: picks('grilling') })
  await start($)
  await attach($, listingOf([GRILL, PDF]))
  await submit($, 'agent report', { kind: 'agent' } as never)
  await submit($, 'one more thing', { kind: 'composer' }, { turnId: 't9' })
  expect(w.fetched).toEqual([])
})

test('find-skill：按几个词回答合适的 skill', { options: KEYS }, async ($, on) => {
  world($, on, { files: FILES, answer: picks('pdf') })
  await start($)
  await attach($, listingOf([GRILL, PDF]))
  const r = await $.skill.prompt({ skill: 'find-skill', pluginName: 'skill-pilot', text: 'Query: fill a PDF form', frontmatter: {}, source: 'plugin' } as never)
  expect(r.text.startsWith('Skills that fit "fill a PDF form"')).toBe(true)
  expect(r.text).toContain('- pdf: Fill in PDF forms.')
})
