import { expect, test } from 'claude-code/testing'

import { readConfig } from '../hooks/config.ts'
import { LISTING_NOTE, candidatesOf, foldedListing, mergeSkills, parseListing } from '../hooks/listing.ts'

const PDF = { name: 'pdf', description: 'Fill in, merge and split PDF files.' }
const BRAIN = { name: 'superpowers:brainstorming', description: 'You MUST use this before any creative work.' }
const TDD = { name: 'tdd', description: 'Test-driven development.' }

test('parseListing：带冒号的名字、跨行的说明、前言和标题行不算', () => {
  const text = [
    'The following skills are available for use with the Skill tool:',
    '',
    '- gsap-core',
    '- code-review:code-review: Code review a pull request',
    '- claude-api: Reference for the Claude API.',
    'TRIGGER — read FIRST.',
    '- init: Initialize a new CLAUDE.md file',
  ].join('\n')
  expect(parseListing(text)).toEqual([
    { name: 'gsap-core', description: '' },
    { name: 'code-review:code-review', description: 'Code review a pull request' },
    { name: 'claude-api', description: 'Reference for the Claude API.\nTRIGGER — read FIRST.' },
    { name: 'init', description: 'Initialize a new CLAUDE.md file' },
  ])
})

test('parseListing：包在 system-reminder 里照样读出；名字带空格的不算；重复的只留第一个', () => {
  expect(parseListing('<system-reminder>- pdf: ' + PDF.description + '\n- tdd: ' + TDD.description + '</system-reminder>')).toEqual([PDF, TDD])
  expect(parseListing(['- Use the exact name below.', '- pdf: ' + PDF.description, '- pdf: Another.'].join('\n'))).toEqual([PDF])
})

test('mergeSkills：增量只追加新的、同名的原地换掉，本 mod 的 find-skill 不进候选', () => {
  const held = [PDF, BRAIN]
  const newer = { name: 'pdf', description: 'Newer.' }
  expect(mergeSkills(held, [{ name: 'skill-pilot:find-skill', description: 'x' }, TDD, newer])).toEqual([newer, BRAIN, TDD])
  expect(mergeSkills([], [{ name: 'find-skill', description: 'x' }])).toEqual([])
})

test('收起后的列表：说明开头，永不屏蔽的照原样列出，别的不出现', () => {
  const text = foldedListing(readConfig({ neverHide: 'tdd' }), [PDF, TDD, BRAIN])
  expect(text.startsWith(LISTING_NOTE)).toBe(true)
  expect(text).toContain('These skills stay listed:\n- tdd: Test-driven development.')
  expect(text).not.toContain('pdf')
  expect(foldedListing(readConfig({}), [PDF])).toBe(LISTING_NOTE)
})

test('候选：去掉永不推荐的和只能由人触发的', () => {
  const cfg = readConfig({ neverRecommend: 'pdf' })
  expect(candidatesOf(cfg, [PDF, TDD, BRAIN], new Set(['tdd']))).toEqual([BRAIN])
})
