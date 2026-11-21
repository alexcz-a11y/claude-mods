import { expect, test } from 'claude-code/testing'

import { candidatePaths, infoFromPrompt, isRisky, parseSkillFile } from '../hooks/catalog.ts'

const FILE = (front: string, body = 'Do the thing.\nThen the next.') => '---\n' + front + '\n---\n\n' + body

test('frontmatter：单行、折行、带引号的描述；键；只能由人触发', () => {
  expect(parseSkillFile(FILE('name: a\ndescription: One line.'))).toEqual({ keys: ['name', 'description'], userOnly: false, descriptionFull: 'One line.', body: 'Do the thing.\nThen the next.' })
  expect(parseSkillFile(FILE('description: >\n  Folded over\n  two lines.\nallowed-tools: Bash')).descriptionFull).toBe('Folded over two lines.')
  expect(parseSkillFile(FILE('description: "Quoted: yes"')).descriptionFull).toBe('Quoted: yes')
  expect(parseSkillFile(FILE("description: 'It''s quoted'")).descriptionFull).toBe("It's quoted")
  expect(parseSkillFile(FILE('description: Plain\n  continued.')).descriptionFull).toBe('Plain continued.')
  expect(parseSkillFile(FILE('description: x\nallowed-tools: Bash')).keys).toEqual(['description', 'allowed-tools'])
  expect(parseSkillFile(FILE('disable-model-invocation: true')).userOnly).toBe(true)
  expect(parseSkillFile('No frontmatter here.')).toEqual({ keys: [], userOnly: false, descriptionFull: '', body: 'No frontmatter here.' })
})

test('有副作用的键', () => {
  expect(isRisky(['name', 'description'])).toBe(false)
  for (const k of ['allowed-tools', 'context', 'agent', 'model', 'hooks']) expect(isRisky(['name', k])).toBe(true)
})

test('按名字找文件：项目、用户、已安装的 plugin', () => {
  expect(candidatePaths('grilling', '/h', '/w', {})).toEqual(['/w/.claude/skills/grilling/SKILL.md', '/h/.claude/skills/grilling/SKILL.md'])
  expect(candidatePaths('superpowers:brainstorming', '/h', '/w', { plugins: { 'superpowers@m': [{ installPath: '/p/s/7' }], 'other@m': [{ installPath: '/o' }] } })).toEqual([
    '/p/s/7/skills/brainstorming/SKILL.md',
    '/p/s/7/commands/brainstorming.md',
  ])
  expect(candidatePaths('x:y', '/h', '/w', null)).toEqual([])
})

test('从 skill.prompt 学到：键、描述、正文开头（去掉 Base directory 那行）', () => {
  const info = infoFromPrompt({ path: '/h/.claude/skills/g/SKILL.md', frontmatter: { description: 'Grill.', 'allowed-tools': 'Bash' } }, 'Base directory for this skill: /h/.claude/skills/g\n\nInterview the user.')
  expect(info).toEqual({ path: '/h/.claude/skills/g/SKILL.md', keys: ['description', 'allowed-tools'], userOnly: false, descriptionFull: 'Grill.', excerpt: 'Interview the user.' })
})
