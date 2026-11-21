# skill-pilot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新建 mod `skill-pilot`：收起主 agent 的 skill 列表，每条你发的消息用决策模型按 TypeSafe skill_suggestion cookbook 只挑一个 skill，能代为加载的直接把正文随消息交给 agent，不能的要求 agent 自己加载并跟进；输入框上方一行显示结果。

**Architecture:** 一个入口 `hooks/skill-pilot.ts` 只做接线；每块职责一个文件，纯函数和用 `$` 的部分分开（沿用 dispatch-pilot 的分法）。决策请求、问法和列表解析从 `dispatch-pilot/hooks/` 复制再删减（mod 之间不能 import），第二步问法按 cookbook 2026-10-30 版改：选项说明是「完整描述 — SKILL.md 正文前 700 字符」，没推荐时也发一句。代为加载 = `$.tool.call({ tool: 'Skill', skill })` 触发引擎的 `skill.prompt`，本 mod 的 `skill.prompt` hook 截下正文，`prompt.submit` 把它放进 `context`。

**Tech Stack:** Claude Code mod（TypeScript/TSX，无构建），`claude-code` 与 `claude-code/testing`，Drex / Jev 的 System One HTTP 接口。

**Spec:** `docs/superpowers/specs/2026-11-21-skill-pilot-design.md`（cookbook 原文：https://docs.typesafe.ai/cookbooks/skill_suggestion.md，2026-11-21 读）

## Global Constraints

- 目录 `skill-pilot/`，`plugin.json` 的 `name` 是 `skill-pilot`，版本 `0.1.0`，`engines`: `{ "claude-code": ">=2.1.330" }`，`"types": "./types/index.d.ts"`。
- 仓库 `CLAUDE.md` 的 mod 规矩：`$` 的 API 写全（不解构、不起别名）；事件名是字符串字面量；只有相对导入和 `claude-code`；`$.state` 的 atom 在用它的文件里声明（`atom({ plugin: 'skill-pilot', key } as const, 默认值)`），几个文件声明同一个 key 时逐字相同；`$.env.get` 的名字是字面量。
- 每个 hook 10 秒上限；任何失败都放行（hook 主体包在 `failOpen` 里，`next` 在外面只调一次，照 dispatch-pilot `runtime.ts`）。
- 只判断你发的消息：`e.origin?.kind` ∈ `['composer', 'sdk', 'bridge']`，并且 `e.turnId === undefined`。只收起主循环的列表（`e.agentId === undefined`）。
- 门槛默认值：`skillAction` 0.30、`skillNamed` 0.50、`skillFits` 0.30；`SHORTLIST = 3`；`EXCERPT_CHARS = 700`；Drex 一道选择题最多 250 个选项（`BATCH = 250`）；`timeoutMs` 默认 4000；第二次请求至少要剩 500 ms（`SECOND_MIN_MS`）。
- 代为加载的正文上限 `INJECT_MAX = 30000` 字符。有副作用的 frontmatter 键：`allowed-tools`、`context`、`agent`、`model`、`hooks`（`RISKY_KEYS`）；`disable-model-invocation: true` 永不推荐。
- 文案逐字：
  - 代为加载的前言：`skill-pilot loaded the skill <name> for this message because it looks relevant. It is already loaded: do not load it again with the Skill tool. If it does not fit what the user actually asked for, ignore it.`
  - cookbook 的块：`<skill_relevance>\nRelevant to the current request: <name>. Ignore this if it does not fit what the user actually asked for.\n</skill_relevance>`；没有推荐时 `<skill_relevance>\nNo skill in the roster appears relevant to this request.\n</skill_relevance>`。
  - 退路追加一句：`Load it with the Skill tool by its exact name, <name>, before you start.`
  - 退路提醒（一轮最多一次）：`skill-pilot: the skill <name> picked for this message is not loaded yet. Load it with the Skill tool by its exact name, <name>, unless it does not fit what the user asked for.`
- 任何会话、任何测试都不打开 OpenTelemetry。

## Review Focus

- plugin 的 skill 在列表里叫 `superpowers:brainstorming`，`skill.prompt` 可能给 `skill: 'brainstorming'` 加 `pluginName: 'superpowers'`：两种写法都要认成同一个 skill，否则区域一直停在「…」（Task 6 的测试）。
- 会话第一条消息比第一份列表先到：这条消息要在这一轮第一份主循环列表到时判断，加载的正文接在收起说明后面（Task 7）。
- 列表中途追加一个新 skill 时引擎只发增量：候选要合并，不能被替换（Task 3）。
- 正文超过 30000 字符、frontmatter 不知道或有副作用键：一律走退路，区域显示「…」直到 agent 加载（Task 6）。
- 「永不推荐」的 skill 在任何路径上都不出现在推荐里，「永不屏蔽」的在收起后的列表里原样还在（Task 3、Task 7）。

---

### Task 1: 骨架与配置

**Files:**
- Create: `skill-pilot/.claude-plugin/plugin.json`、`skill-pilot/hooks/hooks.json`（`{ "modules": ["./skill-pilot.ts"] }`）、`skill-pilot/hooks/skill-pilot.ts`（先只导出 `register`，不挂事件）、`skill-pilot/hooks/config.ts`、`skill-pilot/types/index.d.ts`（先空的 `PluginState` 契约）
- Test: `skill-pilot/tests/config.test.ts`

**Interfaces:**
- Produces: `type Config = { enabled: boolean; backend: 'drex' | 'jev'; fallback: boolean; drexApiKey: string; jevApiKey: string; drexModel: string; jevModel: string; neverRecommend: string[]; neverHide: string[]; timeoutMs: number; bars: { action: number; named: number; fits: number } }`；`readConfig(options: Record<string, unknown>): Config`；`parseNames(v: unknown): string[]`

- [ ] **Step 1: 写测试** `readConfig({})` 得到默认值（`enabled: true`、`backend: 'drex'`、`drexModel: 'drex-max-v1.1'`、`jevModel: 'jev-latest'`、`timeoutMs: 4000`、`bars: { action: 0.3, named: 0.5, fits: 0.3 }`、两个列表为空）；`parseNames('superpowers:brainstorming, tdd  tdd\nfoo')` → `['superpowers:brainstorming', 'tdd', 'foo']`（逗号、空白、换行都分隔，去重，保序）；`timeoutMs: '9000'` → 9000，`'abc'` → 4000；空白的 `drexModel` 回到默认。
- [ ] **Step 2:** `scripts/test-one.sh skill-pilot config.test.ts`，预期失败（模块不存在）。
- [ ] **Step 3:** 写 `plugin.json`：`userConfig` 照设计第 5 节的表（`enabled`、`backend` 选项 drex/jev、两个 sensitive 密钥、两个模型、`fallback`、`neverRecommend` 和 `neverHide` 为 string、`timeoutMs` 选项 `["1000","2000","3000","4000","5000","6000","8000"]`、三个门槛照 dispatch-pilot 的选项列表）；`config.ts` 照 dispatch-pilot `config.ts` 的 `bool`/`text`/`oneOf` 写法。
- [ ] **Step 4:** 测试通过；`command claude plugin validate ./skill-pilot --strict` 通过（TS5097 那种只算 note）。
- [ ] **Step 5:** commit `skill-pilot 0.1.0: skeleton and configuration`。

### Task 2: 决策请求（复制自 dispatch-pilot）

**Files:**
- Create: `skill-pilot/hooks/backend.ts`（`dispatch-pilot/hooks/backend.ts` 整份，去掉 `partOf`、`scoreOf`）、`skill-pilot/hooks/statebuild.ts`（只留 `estimateTokens`、`clip`、`fitState`、`STATE_BUDGET`）、`skill-pilot/hooks/questions.ts`（`Question` 类型、`SKILL_CHOICE`、`SKILL_RERANK`、`SKILL_GATES`、`SKILL_NOUL_CRITERIA`、`START_SKILL_BARS`，`skillFits(name, descriptionFull)`）
- Test: `skill-pilot/tests/backend.test.ts`（从 `dispatch-pilot/tests/backend.test.ts` 挑：成功、no-key、timeout、http、bad-answer、Drex 的 model-mismatch、fallback 只在两个密钥都有时问一次）

**Interfaces:**
- Produces: `ask(io: Io, cfg: Config, req: { state: unknown; questions: Record<string, Question> }, deadlineMs: number): Promise<AskResult>`、`canAsk(cfg: Config): boolean`、`noulOf`、类型 `Io`、`Answer`、`AskResult`、`Failure`、`Backend`、`Miss`
- [ ] Step 1–4: 先放测试看它失败（模块不存在），复制、删减、改 import，测试通过。问题文字逐字不改（cookbook 2026-10-30 版和 dispatch-pilot 里的一致）。
- [ ] Step 5: commit。

### Task 3: 列表的收起与候选

**Files:**
- Create: `skill-pilot/hooks/listing.ts`
- Test: `skill-pilot/tests/listing.test.ts`

**Interfaces:**
- Consumes: `Config`
- Produces: `type Skill = { name: string; description: string }`；`parseListing(text: string): Skill[]`、`mergeSkills(held: readonly Skill[], listed: readonly Skill[]): Skill[]`（照抄 dispatch-pilot，`OWN` 改成 `['find-skill', 'skill-pilot:find-skill']`）；`foldedListing(cfg: Config, listed: readonly Skill[]): string`；`candidatesOf(cfg: Config, skills: readonly Skill[], userOnly: ReadonlySet<string>): Skill[]`；常量 `LISTING_NOTE`

- [ ] **Step 1: 写测试**
  - `parseListing` 和 `mergeSkills` 的用例从 `dispatch-pilot/tests/skills.test.ts` 搬（含：名字带冒号；续行；增量合并不替换；本 mod 的 find-skill 不进候选）。
  - `foldedListing`：`neverHide: ['tdd']` 时输出以 `LISTING_NOTE` 开头，并含原样一行 `- tdd: <它的说明>`；不在 `neverHide` 的名字不出现。
  - `candidatesOf`：去掉 `neverRecommend` 里的和 `userOnly` 里的（`disable-model-invocation` 已知的那些）。
- [ ] **Step 2:** 跑测试，失败。
- [ ] **Step 3:** 实现。`LISTING_NOTE` = `skill-pilot leaves most of this session's skills out of this listing. A skill that fits a message is loaded or named beside it. For any other skill, load the skill skill-pilot:find-skill with the Skill tool, with a few words on the work as its args: it answers with the skills that fit. Any skill can also be loaded with the Skill tool by its exact name.`；有 `neverHide` 条目时后接空行、`These skills stay listed:`、每个一行 `- name: description`。
- [ ] **Step 4:** 通过。**Step 5:** commit。

### Task 4: skill 文件目录（frontmatter、完整描述、正文开头）

**Files:**
- Create: `skill-pilot/hooks/catalog.ts`（纯函数）、`skill-pilot/hooks/flows/catalog.ts`（用 `$`）
- Test: `skill-pilot/tests/catalog.test.ts`

**Interfaces:**
- Produces: `type SkillInfo = { path: string | null; keys: string[]; userOnly: boolean; descriptionFull: string; excerpt: string }`；`parseSkillFile(text: string): { keys: string[]; userOnly: boolean; descriptionFull: string; body: string }`；`isRisky(keys: readonly string[]): boolean`；`candidatePaths(name: string, home: string, cwd: string, installed: unknown): string[]`；`infoOf($, name): Promise<SkillInfo | null>`（先查本会话已知的 `$.state` key `known`，再按 `candidatePaths` 用 `$.fs.read(path)` 读，读到就写回 `known`）；`learn($, name: string, info: SkillInfo): Promise<void>`（`skill.prompt` 用）

- [ ] **Step 1: 写测试**
  - `parseSkillFile`：单行 `description`；`description: >` 折行；带引号；有 `allowed-tools` 时 `keys` 含它；`disable-model-invocation: true` → `userOnly: true`；没有 frontmatter 时 `keys: []`、`body` 是全文。
  - `isRisky(['name','description'])` 为 false；含 `context` 为 true。
  - `candidatePaths('grilling', '/h', '/w', {})` → `['/w/.claude/skills/grilling/SKILL.md', '/h/.claude/skills/grilling/SKILL.md']`；`candidatePaths('superpowers:brainstorming', '/h', '/w', { plugins: { 'superpowers@m': [{ installPath: '/p/s/7' }] } })` → `['/p/s/7/skills/brainstorming/SKILL.md', '/p/s/7/commands/brainstorming.md']`。
  - `infoOf`：`fs.read` 打桩返回一份带 `allowed-tools` 的文件，结果 `isRisky(keys)` 为 true、`excerpt` 是正文前 700 字符；同一个名字第二次不再读文件。
- [ ] **Step 2:** 失败。**Step 3:** 实现。`installed` 读 `<home>/.claude/plugins/installed_plugins.json`（结构 `{ plugins: { "<plugin>@<marketplace>": [{ installPath }] } }`），`home` 用 `$.env.get('HOME')`，`cwd` 在 `session.start` 的 `e.cwd` 存进模块变量（热重载后 `session.start` 会再给）。frontmatter 只认第一列的 `key:`，够判断键在不在和取描述就行，不实现完整 YAML。
- [ ] **Step 4:** 通过。**Step 5:** commit。

### Task 5: 挑一个 skill（cookbook 两步）

**Files:**
- Create: `skill-pilot/hooks/suggest.ts`（纯函数）、`skill-pilot/hooks/flows/judge.ts`（用 `$`）
- Test: `skill-pilot/tests/suggest.test.ts`

**Interfaces:**
- Consumes: `ask`、`Skill`、`SkillInfo`、`infoOf`、questions
- Produces: `stateOf(request: string, recent: string): { request: string; recent_context: string }`；`stageOne(skills: Skill[], backend: Backend): Record<string, Question>`（批次选择题 `skill_<i>` 加四道门控题）；`stageTwo(short: Skill[], infos: Map<string, SkillInfo | null>, backend: Backend): Record<string, Question>`；`readStageOne(...)`、`readStageTwo(...)`、`pick(short, answers, fits): Skill | null`（照抄 dispatch-pilot）；`type Judgement = { kind: 'skill'; skill: Skill } | { kind: 'none'; detail: string } | { kind: 'failed'; failure: Failure; detail: string }`；`judge($, cfg: Config, skills: Skill[], request: string, recent: string): Promise<Judgement>`

- [ ] **Step 1: 写测试**
  - `stateOf('x', '')` 恰好是 `{ request: 'x', recent_context: '' }`。
  - `stageTwo`：有 `SkillInfo` 的候选，`which` 的选项说明是 `${descriptionFull} — ${excerpt}`（`excerpt` 最多 700 字符），`fits_<i>` 的题是 `skillFits(name, descriptionFull)`；没有 `SkillInfo` 的用列表里的说明、不带正文。
  - 门控没过（三道动作题平均 < 0.30 且 `named` < 0.50）→ `{ kind: 'none' }`。
  - fits 最高 0.29 → `none`；最高 0.81 而 `which` 选中第二个 → 推荐第二个；Drex 选了 `other` → `none`。
  - `judge` 打桩 `http.fetch`：第一次请求失败 → `{ kind: 'failed', failure: 'timeout' }`；剩余时间不到 500 ms 时不发第二次。
- [ ] **Step 2:** 失败。**Step 3:** 实现。`recent` 是上一条判断过的你的消息（截到 1000 个 token，`clip`），会话第一条为 `''`（我的决定：「接着做」一类的消息需要它，cookbook 的字段名和空值都保留）。第二步用 `timeoutMs` 剩下的时间。
- [ ] **Step 4:** 通过。**Step 5:** commit。

### Task 6: 加载（主路与退路）

**Files:**
- Create: `skill-pilot/hooks/load.ts`（纯函数）、`skill-pilot/hooks/flows/load.ts`（用 `$`）
- Test: `skill-pilot/tests/load.test.ts`

**Interfaces:**
- Consumes: `SkillInfo`、`infoOf`、`learn`
- Produces: `sameSkill(listed: string, e: { skill: string; pluginName?: string }): boolean`；`routeOf(info: SkillInfo | null, inContext: boolean): 'in-context' | 'inject' | 'ask'`；`injectBlock(name: string, text: string): string`、`askBlock(name: string): string`、`noneBlock(): string`、`reminder(name: string): string`（文案见 Global Constraints）；`type Delivery = { name: string; route: 'injected' | 'in-context' | 'asked'; loaded: boolean; block: string }`；`deliver($, skill: Skill): Promise<Delivery>`；`onSkillPrompt($, e, r): Promise<void>`（入口的 `skill.prompt` hook 在 `next(e)` 之后调）

- [ ] **Step 1: 写测试**
  - `sameSkill('superpowers:brainstorming', { skill: 'brainstorming', pluginName: 'superpowers' })` 和 `{ skill: 'superpowers:brainstorming' }` 都为 true；`{ skill: 'brainstorming' }`（没有 pluginName）对 `superpowers:brainstorming` 为 false。
  - `routeOf(null, false)` → `'ask'`；风险键 → `'ask'`；安全 → `'inject'`；`inContext` → `'in-context'`。
  - `deliver`：`tool.call` 打桩，在桩里用 `$.skill.prompt({ skill, text, frontmatter: {}, path })` 触发本 mod 的 hook（`SkillPromptArgs`），结果 `route: 'injected'`，`block` 以前言开头并含正文；正文 30001 字符 → `route: 'asked'`，`block` 是 `askBlock`；`tool.call` 抛错 → `'asked'`；截到的 frontmatter 含 `hooks` → `'asked'`。
  - `onSkillPrompt`：agent 自己加载（不是本 mod 在等的）→ 名字进 `loaded`，`learn` 记下 frontmatter 和 `path`。
- [ ] **Step 2:** 失败。**Step 3:** 实现。等待中的截取放模块变量 `Map<string, Captured>`（只在 `$.tool.call` 前后这一段用，热重载丢了只是这一次走退路），调用前删掉旧的、调用后读。本会话已加载的名字放 `$.state` key `loaded`（`string[]`）。
- [ ] **Step 4:** 通过。**Step 5:** commit。

### Task 7: 接线：发消息、列表、find-skill、压缩

**Files:**
- Modify: `skill-pilot/hooks/skill-pilot.ts`
- Create: `skill-pilot/hooks/runtime.ts`（`failOpen`、`trace`、`ioOf`，照 dispatch-pilot，去掉决策记录和看板部分）、`skill-pilot/hooks/find.ts`（`findSkillReply`、`searchFailedReply`、`queryOf`、`isFindSkill`，照 dispatch-pilot `skills.ts`，plugin 名改成 `skill-pilot`）、`skill-pilot/skills/find-skill/SKILL.md`（照抄 dispatch-pilot 的）
- Test: `skill-pilot/tests/wiring.test.ts`

**Interfaces:**
- Consumes: Task 1–6 的全部
- Produces: `$.state` key `turn`：`{ turnId: string | null; text: string; result: Judgement | null; delivery: Delivery | null; reminded: boolean; due: boolean }`；key `skills`：`Skill[]`；key `band`（Task 8 读）：`{ phase: 'judging' | 'done' | 'no-key'; result: Judgement | null; delivery: Delivery | null }`

- [ ] **Step 1: 写测试**（`claude-code/testing`，`http.fetch` 打桩成固定的 Drex 回答）
  - 有候选、推荐一个安全的 skill：`prompt.submit` 交给下游的 `context` 含 `injectBlock` 的前言。
  - 推荐的 skill 有 `allowed-tools`：`context` 含 `askBlock`，不含正文。
  - 门控没过：`context` 含 `noneBlock()`。
  - 判断失败：`context` 不加任何东西，消息照常进去。
  - 没有密钥：`prompt.attachment` 的列表原样返回，不发任何请求。
  - 第一条消息先于列表：`prompt.submit` 时没有候选，这一轮第一份主循环列表的返回文字 = `foldedListing` + 空行 + 加载块。
  - 派出的 agent 的列表（`e.agentId` 有值）原样返回。
  - `neverRecommend` 里的 skill 即使 Drex 选它也不被推荐（它根本不在选项里）。
  - `session.compact` 之后 `loaded` 为空，同一个 skill 再被推荐时又注入一次。
  - find-skill：`skill.prompt`（`pluginName: 'skill-pilot'`、`skill: 'find-skill'`、`text: 'Query: fill a PDF form'`）的回答以 `Skills that fit` 或 `No skill in this session fits` 开头。
- [ ] **Step 2:** 失败。**Step 3:** 实现。顺序照 dispatch-pilot `dispatch-pilot.ts`：`prompt.submit` 先放掉上一条没被 turn 认领的结果，再判断、加载，加载块放进 `context`，结果在 `next(e)` 之前写进 `turn`；`turn.start` 按文字认领。
- [ ] **Step 4:** 通过。**Step 5:** commit。

### Task 8: 输入框上方的一行，以及退路的跟进

**Files:**
- Create: `skill-pilot/hooks/band.ts`（纯函数）、`skill-pilot/hooks/band.tsx`（`ui.render` 的 `AbovePrompt`）
- Modify: `skill-pilot/hooks/skill-pilot.ts`（加 `turn.step` 和 `ui.render`）
- Test: `skill-pilot/tests/band.test.tsx`

**Interfaces:**
- Consumes: `band`、`turn` 两个 state key，`Delivery`、`Judgement`
- Produces: `bandLine(b: BandState, columns: number): { text: string; tone: 'normal' | 'dim' | 'warn' } | null`

- [ ] **Step 1: 写测试**
  - `bandLine` 逐字：`skill · 判断中…`；`skill · superpowers:brainstorming ✓ 已加载`；`skill · superpowers:brainstorming ✓ 已在上下文`；`skill · superpowers:brainstorming … 等 agent 加载`；`skill · 这条消息没有需要的 skill`（dim）；`skill · 没判断成：超时`（warn；no-key → `没有密钥`，network → `连不上`，http → `服务出错`，bad-answer → `回答不完整`，model-mismatch → `模型版本不符`）；`skill · 没有密钥，skill 列表未收起`（warn）；会话还没判断过 → `null`；`columns` 小于文字时从名字中间截短、保留结尾的状态词。
  - `AbovePrompt` 挂载（`$.ui.mount`）：有推荐时找得到含 `✓ 已加载` 的 Text；别的 mod 画的内容（`next(e)`）留在下面。
  - `turn.step`：`delivery.route === 'asked'` 且没加载时，第 2 步起追加一次 `reminder(name)`（`$.session.append` 一行 user 文字），之后不再追加；agent 加载了（`skill.prompt`）后区域变成 `✓ 已加载`。
- [ ] **Step 2:** 失败。**Step 3:** 实现。状态变化后 `$.ui.invalidate('ui.render')`。只在 `e.surface === 'terminal'` 画；`isCollapsed`、`hasSurvey` 时不画（照 dispatch-pilot `board.tsx`）。
- [ ] **Step 4:** 通过。**Step 5:** commit。

### Task 9: 文档、清单与检查

**Files:**
- Create: `skill-pilot/README.md`（用途、要求、安装、配置表、和 dispatch-pilot 同开会收起两次、cookbook 依据和没有校准的说明、测试时的 Claude Code 版本）、`docs/adr/0033-skill-pilot.md`
- Modify: `.claude-plugin/marketplace.json`（加 `{ name: 'skill-pilot', source: './skill-pilot', description }`）、`README.md`（mod 表加一行）、`scripts/check.sh`（`MIN_CLAUDE_CODE` 加 `skill-pilot 2.1.330`）、`skill-pilot/types/index.d.ts`（写全 `skills`、`turn`、`band`、`loaded`、`known` 的类型）

- [ ] **Step 1:** `scripts/check.sh skill-pilot` 全部 `ok`（测试、`validate --strict`、`tsc`、Desktop 的 validate；TS5097 只算 note）。
- [ ] **Step 2:** commit `skill-pilot 0.1.0: README, ADR 0033, marketplace entry`。

### Task 10: 实机验证（要用密钥，先问用户）

- [ ] **Step 1:** 问用户能不能用他 dispatch-pilot 里配的 Drex 密钥，说明会发到 Nace 的内容只有测试用的几句消息和本机 skill 列表的名字与说明。
- [ ] **Step 2:** 在 herdr 新开一个 tab（测完关掉），`claude --plugin-dir ./skill-pilot`（dispatch-pilot 已停用），依次发：一条该用 `superpowers:brainstorming` 的消息（`allowed-tools` 之外的安全 skill，期望 ✓ 已加载、agent 不再调 Skill）；一条该用带 `allowed-tools` 的 skill 的消息（期望先「…」，agent 加载后 ✓）；一条闲聊（期望「没有需要的 skill」）；`/compact` 后再发第一条（期望又注入一次）。用 `--debug-file` 核对 `$.tool.call (skill-pilot): Skill` 和注入长度。
- [ ] **Step 3:** 把结果写进 README 的「实机验证」一节，commit。
