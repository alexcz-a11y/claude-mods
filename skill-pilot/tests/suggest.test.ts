import { expect, test } from 'claude-code/testing'

import type { Answer, AskResult } from '../hooks/backend.ts'
import { readConfig } from '../hooks/config.ts'
import { SKILL_GATES, skillFits } from '../hooks/questions.ts'
import { readStageOne, readStageTwo, stageOne, stageTwo, stateOf } from '../hooks/suggest.ts'
import type { SkillInfo } from '../types'

const PDF = { name: 'pdf', description: 'PDF files.' }
const PPTX = { name: 'pptx-author', description: 'Build decks.' }
const OFFICE = { name: 'microsoft-office', description: 'Edit Office files.' }
const BARS = readConfig({}).bars

const noul = (p: number): Answer => ({ type: 'noul', noul: p })
const choice = (pick: string, probabilities: Record<string, number>): Answer => ({ type: 'choice', choice: pick, probabilities })
const ok = (answers: Record<string, Answer>): AskResult => ({ ok: true, answers, model: 'drex-max-v1.2', backend: 'drex', ms: 10 })
const gate = (acts: number, procedure: number, prose: number, named: number) => ({
  acts_on_user_system: noul(acts),
  would_follow_documented_procedure: noul(procedure),
  prose_suffices: noul(prose),
  named: noul(named),
})

test('state：cookbook 的两个字段', () => {
  expect(stateOf('make a deck', '')).toEqual({ request: 'make a deck', recent_context: '' })
})

test('第一次请求：每批一道选择题（Drex 带 other），加四道门控题', () => {
  const q = stageOne([PDF, PPTX], 'drex')
  expect(q.skill_0).toMatchObject({ type: 'choice', criteria: { pdf: 'PDF files.', 'pptx-author': 'Build decks.', other: null } })
  for (const [id, text] of Object.entries(SKILL_GATES)) expect(q[id]).toEqual({ type: 'noul', instructions: text, criteria: { true: 'Yes.', false: 'No.' } })
  expect(stageOne([PDF, PPTX], 'jev').skill_0?.criteria).toEqual({ pdf: 'PDF files.', 'pptx-author': 'Build decks.' })
})

test('第二次请求：选项说明是完整描述加正文开头，fits 题用完整描述；读不到文件时用列表里的说明', () => {
  const info: SkillInfo = { path: '/p', keys: ['description'], userOnly: false, descriptionFull: 'Create, read, and edit Word, PowerPoint, and Excel files.', excerpt: '# Office\nUse python-pptx to edit.' }
  const q = stageTwo([OFFICE, PPTX], new Map([['microsoft-office', info], ['pptx-author', null]]), 'jev')
  expect(q.which?.criteria).toEqual({ 'microsoft-office': info.descriptionFull + ' — ' + info.excerpt, 'pptx-author': 'Build decks.' })
  expect(q.fits_0?.instructions).toBe(skillFits('microsoft-office', info.descriptionFull))
  expect(q.fits_1?.instructions).toBe(skillFits('pptx-author', 'Build decks.'))
})

test('门控没过：三道动作题平均低于 0.30、点名题低于 0.50，就不推荐', () => {
  const r = readStageOne([PDF, PPTX], ok({ skill_0: choice('pdf', { pdf: 0.9, 'pptx-author': 0.1, other: 0 }), ...gate(0.2, 0.2, 0.9, 0.4) }), BARS)
  expect(r).toMatchObject({ kind: 'none' })
  const named = readStageOne([PDF, PPTX], ok({ skill_0: choice('pdf', { pdf: 0.9, 'pptx-author': 0.1, other: 0 }), ...gate(0.1, 0.1, 0.9, 0.87) }), BARS)
  expect(named).toEqual({ short: [PDF, PPTX] })
})

test('第一次请求失败：failed，带原因', () => {
  expect(readStageOne([PDF], { ok: false, reason: 'timeout', backend: 'drex', ms: 4000 }, BARS)).toMatchObject({ kind: 'failed', failure: 'timeout' })
})

test('第二次请求：fits 不够就不推荐；够了推荐 which 选中的那个；选 other 不推荐', () => {
  const short = [PPTX, OFFICE, PDF]
  const fits = (a: number, b: number, c: number) => ({ fits_0: noul(a), fits_1: noul(b), fits_2: noul(c) })
  expect(readStageTwo(short, ok({ which: choice('pptx-author', { 'pptx-author': 0.6, 'microsoft-office': 0.4, pdf: 0, other: 0 }), ...fits(0.29, 0.2, 0.01) }), BARS)).toMatchObject({ kind: 'none' })
  expect(readStageTwo(short, ok({ which: choice('microsoft-office', { 'pptx-author': 0.3, 'microsoft-office': 0.7, pdf: 0, other: 0 }), ...fits(0.77, 0.76, 0.01) }), BARS)).toEqual({ kind: 'skill', skill: OFFICE })
  expect(readStageTwo(short, ok({ which: choice('other', { 'pptx-author': 0.1, 'microsoft-office': 0.1, pdf: 0, other: 0.8 }), ...fits(0.5, 0.2, 0.1) }), BARS)).toMatchObject({ kind: 'none' })
  expect(readStageTwo(short, { ok: false, reason: 'http', backend: 'drex', ms: 100, status: 500 }, BARS)).toMatchObject({ kind: 'failed', failure: 'http' })
})
