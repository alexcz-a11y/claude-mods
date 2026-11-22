import { expect, test } from 'claude-code/testing'

import { INJECT_MAX, afterCapture, askBlock, injectBlock, listedName, noneBlock, relevanceBlock, reminder, routeOf, sameSkill } from '../hooks/load.ts'
import type { SkillInfo } from '../types'

const info = (keys: string[]): SkillInfo => ({ path: '/p', keys, userOnly: false, descriptionFull: 'd', excerpt: 'e' })

test('plugin 的 skill 两种写法都认', () => {
  expect(sameSkill('superpowers:brainstorming', { skill: 'brainstorming', pluginName: 'superpowers' })).toBe(true)
  expect(sameSkill('superpowers:brainstorming', { skill: 'superpowers:brainstorming' })).toBe(true)
  expect(sameSkill('superpowers:brainstorming', { skill: 'brainstorming' })).toBe(false)
  expect(listedName({ skill: 'brainstorming', pluginName: 'superpowers' })).toBe('superpowers:brainstorming')
  expect(listedName({ skill: 'superpowers:brainstorming', pluginName: 'superpowers' })).toBe('superpowers:brainstorming')
  expect(listedName({ skill: 'grilling' })).toBe('grilling')
})

test('走哪条路：已在上下文、代为加载、要求 agent 自己加载', () => {
  expect(routeOf(null, false)).toBe('ask')
  expect(routeOf(info(['description', 'allowed-tools']), false)).toBe('ask')
  expect(routeOf(info(['description']), false)).toBe('inject')
  expect(routeOf(info(['description']), true)).toBe('in-context')
})

test('文案逐字', () => {
  expect(injectBlock('g', 'BODY')).toBe('skill-pilot loaded the skill g for this message because it looks relevant. It is already loaded: do not load it again with the Skill tool. If it does not fit what the user actually asked for, ignore it.\n\nBODY')
  expect(relevanceBlock('g')).toBe('<skill_relevance>\nRelevant to the current request: g. Ignore this if it does not fit what the user actually asked for.\n</skill_relevance>')
  expect(askBlock('g')).toBe(relevanceBlock('g') + '\nLoad it with the Skill tool by its exact name, g, before you start.')
  expect(noneBlock()).toBe('<skill_relevance>\nNo skill in the roster appears relevant to this request.\n</skill_relevance>')
  expect(reminder('g')).toBe('skill-pilot: the skill g picked for this message is not loaded yet. Load it with the Skill tool by its exact name, g, unless it does not fit what the user asked for.')
})

test('截到正文之后：太长、截不到、frontmatter 有副作用键都退回让 agent 加载', () => {
  expect(afterCapture('g', { text: 'BODY', keys: ['description'] })).toEqual({ name: 'g', route: 'injected', loaded: true, block: injectBlock('g', 'BODY') })
  expect(afterCapture('g', { text: 'x'.repeat(INJECT_MAX + 1), keys: [] })).toEqual({ name: 'g', route: 'asked', loaded: false, block: askBlock('g') })
  expect(afterCapture('g', null).route).toBe('asked')
  expect(afterCapture('g', { text: 'BODY', keys: ['hooks'] }).route).toBe('asked')
  expect(INJECT_MAX).toBe(30000)
})
