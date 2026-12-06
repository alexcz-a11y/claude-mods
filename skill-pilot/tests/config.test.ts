import { expect, test } from 'claude-code/testing'

import { parseNames, readConfig } from '../hooks/config.ts'

test('默认值', () => {
  expect(readConfig({})).toEqual({
    enabled: true,
    backend: 'drex',
    fallback: false,
    drexApiKey: '',
    jevApiKey: '',
    drexModel: 'drex-max-v1.2',
    jevModel: 'jev-latest',
    neverRecommend: [],
    neverHide: [],
    timeoutMs: 4000,
    bars: { action: 0.3, named: 0.5, fits: 0.3 },
  })
})

test('skill 名单：逗号、空白、换行都分隔，去重，保序', () => {
  expect(parseNames('superpowers:brainstorming, tdd  tdd\nfoo')).toEqual(['superpowers:brainstorming', 'tdd', 'foo'])
  expect(parseNames(undefined)).toEqual([])
  expect(parseNames(3)).toEqual([])
})

test('选项读法：数字、门槛、空白的模型名、不认识的后端', () => {
  const cfg = readConfig({ timeoutMs: '9000', skillFits: '0.45', drexModel: '  ', backend: 'other', neverHide: 'a, b' })
  expect(cfg.timeoutMs).toBe(9000)
  expect(cfg.bars.fits).toBe(0.45)
  expect(cfg.drexModel).toBe('drex-max-v1.2')
  expect(cfg.backend).toBe('drex')
  expect(cfg.neverHide).toEqual(['a', 'b'])
  expect(readConfig({ timeoutMs: 'abc' }).timeoutMs).toBe(4000)
  expect(readConfig({ backend: 'jev', enabled: false })).toMatchObject({ backend: 'jev', enabled: false })
})
