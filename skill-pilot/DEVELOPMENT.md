# skill-pilot 开发说明

## 结构

- `hooks/skill-pilot.ts`：入口，只做接线：每个 hook 里各部分的先后。
- `hooks/*.ts`：纯函数。`config.ts`（选项）、`backend.ts`（Drex/Jev 请求，从 dispatch-pilot 1.0.3 复制）、`statebuild.ts`、`questions.ts`（题目的措辞都在这里）、`listing.ts`（列表的解析和收起）、`catalog.ts`（skill 文件的 frontmatter 和正文开头）、`suggest.ts`（cookbook 的两次请求和读答案）、`load.ts`（走哪条路、给 agent 的文字）、`find.ts`（find-skill 的回答）、`band.ts`（输入框上方那一行）。
- `hooks/flows/*.ts`：用 `$` 的部分。`catalog.ts` 按名字找文件并在会话里记住；`judge.ts` 发两次请求；`load.ts` 代为加载或退回让 agent 加载；`submit.ts` 是发消息、收起列表、记下加载、提醒；`find.ts` 是 find-skill。
- `hooks/band.tsx`：`AbovePrompt` 的那一行。
- `types/index.d.ts`：`$.state` 的契约，必须自成一体（validate 不许它 import），所以 `Skill`、`Judgement`、`Delivery` 在这里声明，各模块再导出。

## 测试

`command claude plugin test ./skill-pilot`。纯函数直接测；用到 `$` 的部分只能经过注册的 hook 测（测试里的 `$` 不是 `EngineInterface`），见 `tests/wiring.test.ts` 和 `tests/band.test.tsx`。`tests/support/world.ts` 是引擎下面的桩：Drex 的回答、`fs.read` 的文件、Skill 工具（在调用里经测试的引擎发出 `skill.prompt`，和引擎一样）。

## 已实测的引擎行为（2.1.330）

- `$.tool.call({ tool: 'Skill', skill })` 约 11 ms 返回 `{ result: { success, commandName }, text: 'Launching skill: X' }`；skill 的正文不进对话。引擎在这次调用里发出 `skill.prompt`，hook 能看到 `e.skill`、`e.path`、`e.frontmatter` 和以 "Base directory for this skill: …" 开头的正文。
- 把这段正文放进 `prompt.submit` 的 `context`，模型读得到。`context` 每块上限 100k 字符，合计 200k。
- 会话第一条消息先于第一份 skill 列表到（2.1.327 实测），所以那条消息留到这一轮的第一份列表再判断，加载的文字接在列表的说明后面。
- 在 `prompt.attachment` 里调 `$.tool.call` 加载 skill 同样可用（会话第一条消息走这条路）。
- `/clear` 换了会话 id，`$.state` 跟着清空，列表重发，下一条消息又走第一条消息的路。
- `skill.prompt` 不带 agentId，子 agent 加载或预加载 skill 时也会发它，所以「已加载」不在这里记，只认三处：本 mod 代为加载且 `prompt.submit` 的 `next` 没有返回 `drop`；`tool.call`（`{ tool: 'Skill' }`）里没有 agentId 的调用，也就是主 agent 自己的（开着 Code Mode 也听得到）；人打的 `/name`（`prompt.submit` 的 `e.command`）。本 mod 自己的 `$.tool.call` 也经过自己的 `tool.call` hook，靠 `pending` 分开。
- `$.tool.call` 不受人的权限规则约束（ask 当 allow，deny 不管它），所以代为加载前先 `$.tool.check`。`tool.check` 的输入里，查询没有 `tool_use_id`，调用自己的那次检查有；测试桩照这个区分。
- `prompt.submit` 的 `settled in` 包含 `next()`，也就包含 settings 里的 UserPromptSubmit hook：本机的 Hindsight 在会话第一条消息上要 17 秒左右，mod 自己的两次请求只占 1–1.5 秒。
- `AbovePrompt` 对每个挂了它的 plugin 各问一次，`e.plugin` 是那个 plugin：hook 只画自己那一行；`next(e)` 下面画的是点名本 plugin 的 hook 的内容。
