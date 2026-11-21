# skill-pilot 设计

2026-11-21。dispatch-pilot 停止开发（ADR 0032）后，把其中仍然有用的 skill 推荐单独做成一个 mod。名字暂定 `skill-pilot`（目录、`plugin.json` 的 `name`、marketplace 条目三处一致）。

## 意图

用户调研后认为，决策模型判断每一步该用哪档 effort 意义不大，但用它挑 skill 有用。新 mod 只做这一件事：

- 主 agent 的完整 skill 列表不进上下文。会话里装的 skill 很多（实测一份列表 166 个、约 5.2 万字符，超过引擎 3 万字符的预算后描述会被截短），列表本身就占上下文。
- 每条消息由决策模型判断需不需要 skill，需要时只推荐最合适的一个（照 TypeSafe skill_suggestion cookbook；用户 2026-11-21 定：「按照 typesafe-ai 的推荐来，只推荐一个最准的」，取代了之前「最多 3 个、可调」的要求），并**确保 agent 真的加载了它**，而不是只给一句建议。
- 输入框上方有一块像状态栏的区域，显示这条消息推荐了哪个 skill、加载了没有。

## 目标

1. **收起列表。** 主循环的 `skill_listing` 附件换成一段固定说明：列表已收起，合适的 skill 会随消息加载，其他的用 `skill-pilot:find-skill` 查，或者按准确名字用 Skill 工具加载。「永不屏蔽」里的 skill 在说明后面照原样列出（名字和说明）。没列出的 skill 照样能按名字加载（用户 2026-11-21 选的 A：只是不出现在列表里、不占上下文，不禁止加载）。
2. **每条消息判断。** 你自己发的每条消息（`origin` 是人发的，和 dispatch-pilot 的 `PERSON` 一样；后台通知、agent 交回的报告不判断），沿用 dispatch-pilot 的两步问法（TypeSafe skill_suggestion cookbook，ADR 0018、0021）：
   - 第一步：每批最多 250 个候选的选择题（Drex 带 `other`），加四道门控题（`acts_on_user_system`、`would_follow_documented_procedure`、`prose_suffices`、`named`）。门控没过就不推荐。
   - 第二步：对第一步排在前面的 3 个（cookbook 的 `SHORTLIST`），各问一道 fits 题，再问一道 rerank 选择题。
   - 推荐：cookbook 的 `suggest()`，即 dispatch-pilot 的 `pick`：fits 最高的一个达到门槛时，推荐 rerank 选中的那一个；选了 `other` 或都不够就不推荐。每条消息最多一个。
3. **确保加载（方案 C，用户 2026-11-21 选定）。**
   - **主路：替 agent 加载。** 对推荐的 skill，mod 调 `$.tool.call({ tool: 'Skill', skill })`；引擎随之发出 `skill.prompt`，mod 自己挂的 `skill.prompt` hook 截下正文（以「Base directory for this skill: …」开头）；mod 再把正文随消息注入（`prompt.submit` 的 `context`）。2026-11-21 在 Claude Code 2.1.330 上实验过：`$.tool.call` 11 ms 返回 `{ result: { success: true, commandName }, text: "Launching skill: grilling" }`，正文**不会**自己进对话；`skill.prompt` 能截到 1947 字符的正文和 `path`；注入后 agent 读到了。
   - **主路只用于事先知道 frontmatter、而且没有副作用的 skill**（实现者的决定，见下面「实现者已定」）。frontmatter 要到 `skill.prompt` 才由引擎给出，那时 `$.tool.call` 已经开始执行，hook 只能改正文、取消不了调用。所以 mod 必须事先知道 frontmatter，来源有两个：按名字在磁盘上找到 SKILL.md 读它的 frontmatter（用户的 `~/.claude/skills`、项目的 `.claude/skills`、已安装 plugin 的 `skills/`，怎么找由实现者定）；或者本会话里这个 skill 已经加载过一次（`skill.prompt` 给过它的 frontmatter 和 `path`）。frontmatter 有 `allowed-tools`、`context`（例如 fork）、`agent`、`model`、`hooks` 中任何一项的，代为调用可能有副作用（授权、派出子 agent、换模型），一律走退路。万一 `skill.prompt` 里看到的 frontmatter 和事先知道的不同，并且含这些键，就丢掉正文、改走退路。
   - **注入的大小上限。** 正文超过 30,000 字符时走退路（引擎对 `prompt.submit` 的 `context` 有单项 10 万、合计 20 万字符的上限，超过时模型只读到开头；30,000 给别的 mod 和引擎自己的 context 留出余地）。
   - **注入时的说明。** 每份正文前加一句：`skill-pilot loaded the skill <name> for this message because it looks relevant. It is already loaded: do not load it again with the Skill tool. If it does not fit what the user actually asked for, ignore it.`（沿用 cookbook「不合适就忽略」的意思，推荐错了也不会被它绑住。）
   - **退路：要求 agent 自己加载。** 下列情况不替它加载，改为在消息旁写明「先用 Skill 工具加载 X」：frontmatter 不知道或有上面那些键；正文超过大小上限；截不到正文；`$.tool.call` 被拒或抛错。之后 mod 看 `skill.prompt` 事件确认 agent 加载了没有；一轮进行到第二步仍有没加载的，追加一条提醒（每轮最多一次）。第一次走退路加载过的 skill，mod 就知道了它的 frontmatter，下次再被推荐时可以走主路。
   - frontmatter 有 `disable-model-invocation: true` 的 skill 只能由人触发，永不推荐、永不加载（frontmatter 不知道的，照常推荐、走退路，引擎自己会拒绝加载它）。
   - **不重复加载。** 本会话已经加载过的 skill（mod 代为加载的，或 agent 自己用 Skill 工具加载的）再被推荐时只在区域里显示「已在上下文」，不再注入。会话压缩（`session.compact`）后清空这份记录，因为 mod 注入的正文不在引擎的 invoked skills 里，压缩后可能没了。
4. **输入框上方的区域。** `ui.render` 的 `AbovePrompt` band，一行：
   - 有推荐：`skill · superpowers:brainstorming ✓ 已加载`；走退路时 `skill · superpowers:brainstorming … 等 agent 加载`，agent 加载后变成 ✓；本会话已加载过的写「已在上下文」。
   - 本条没有推荐：`skill · 这条消息没有需要的 skill`（淡色）。
   - 判断失败：`skill · 没判断成：<原因>`（超时、没有密钥等）。
   - 没有密钥：`skill · 没有密钥，skill 列表未收起`。
   - 显示的是最近一条消息的结果，下一条消息开始判断时换成「判断中…」。只在终端画；Claude Desktop 不画（不是目标）。
5. **配置（`plugin.json` 的 `userConfig`）。**

   | 选项 | 默认 | 说明 |
   |---|---|---|
   | `enabled` | 开 | 总开关 |
   | `backend` | `drex` | `drex` 或 `jev` |
   | `drexApiKey`、`jevApiKey` | 空 | sensitive |
   | `drexModel`、`jevModel` | `drex-max-v1.1`、`jev-latest` | 同 dispatch-pilot |
   | `fallback` | 关 | 失败时改问另一个后端一次 |
   | `neverRecommend` | 空 | 永不推荐：逗号分隔的 skill 名（写列表里的完整名，如 `superpowers:brainstorming`）。不进候选、不推荐、不代为加载；仍可按名字加载、`find-skill` 仍可查到 |
   | `neverHide` | 空 | 永不屏蔽：逗号分隔的 skill 名。收起列表时照原样保留它们的条目；它们仍可被推荐 |
   | `timeoutMs` | `4000` | 发消息时等判断的上限，到时放行 |
   | `skillAction`、`skillNamed`、`skillFits` | `0.30`、`0.50`、`0.30` | 同 dispatch-pilot |

6. **`find-skill`。** 保留，作为本 mod 自带的 skill `skill-pilot:find-skill`，做法同 dispatch-pilot（同样的问法、不问门控、最多答 3 个；判断失败时列出全部候选，约 6000 token 以内）。它只回答名字和说明，不代为加载。
7. **会话第一条消息。** 实测（dispatch-pilot，2.1.327）会话第一份 skill 列表在第一条消息的 `prompt.submit` 之后才到，那时手里还没有候选。沿用 dispatch-pilot 的做法：等这一轮第一份主循环列表到了再判断这条消息；推荐的正文和收起说明一起放进这份列表附件的文字里（同一次请求就能读到）。

## 非目标

- effort、中途换挡、派出 agent 的模型和 effort、看板时间轴、`/dp` 一类的命令、决策记录的长期存档、eval 和校准（门槛沿用 dispatch-pilot 的值）。
- 派出的 agent 的 skill 列表：不收起、不推荐（ADR 0002，用户 2026-10-28 确认）。
- Claude Desktop 上的显示。

## 反目标（技术上能跑，但算失败）

- 区域里显示 ✓，agent 实际上没读到正文。
- 列表收起了，agent 却没有办法知道还有哪些 skill（`find-skill` 和「按名字加载」必须一直可用；判断失败时 `find-skill` 列出全部候选）。
- 「永不推荐」里的被推荐或被加载；「永不屏蔽」里的从列表里消失。
- 发消息时等得比 `timeoutMs` 加加载时间更久；任何失败挡住消息。
- 改 skill 自己的 frontmatter；动派出的 agent 的列表。
- 同一个 skill 在一个会话里被反复注入，把省下的上下文又花回去。

## 约束

- mod 的规矩见仓库 `CLAUDE.md`：`$` 的写法、事件名字面量、只允许相对导入，所以 dispatch-pilot 的代码只能复制过来再删减，不能 import；atom 在用它的文件里声明。
- 每个 hook 10 秒上限（`prompt.edit` 50 ms，用不到）。`prompt.submit` 要等判断（`timeoutMs`）加加载，几百毫秒以内。
- 最低 Claude Code 版本：`$.tool.call` 调 Skill 和 `skill.prompt` 截正文是在 2.1.330 上验证的，`engines.claude-code` 写 `>=2.1.330`，`scripts/check.sh` 的 `MIN_CLAUDE_CODE` 同步加一项。
- dispatch-pilot 也收起列表。两个同时开会收起两次；README 写明用 skill-pilot 时关掉 dispatch-pilot，或关掉它的 `skills` 开关。
- 任何会话、任何测试都不打开 OpenTelemetry。

## 方案

- **A. 替 agent 加载**：确定、不多花模型往返；`allowed-tools` 的授权是否生效不确定。
- **B. 要求 agent 自己加载，没加载就补提醒**：走正常加载流程；每个 skill 多一步往返，agent 不照做时保证不了。
- **C. 以 A 为主，A 不适合或失败时退回 B**：用户选的。实验确认 A 的主路可行（见目标 3）。

## 留给实现者决定

- 文件怎么拆、从 dispatch-pilot 复制哪些模块（`backend.ts`、`skills.ts`、`questions.ts` 的 skill 部分、`statebuild.ts` 用到的部分、`config.ts` 的写法），删掉什么。
- 区域的具体配色和截断规则（窄终端时截短名字）。
- 退路提醒用什么方式追加（结果行上的 text 块或 `$.session.append`），以及「第二步」怎么数。
- 决策记录：只在内存和 `$.state` 里留最近一条，供区域显示；要不要写 `$.store` 自己定（不是目标）。
- 测试的组织（沿用 dispatch-pilot 的写法：纯函数单测 + `claude-code/testing` 的 hook 测试）。
- 会话第一条消息走 `prompt.attachment` 时，在那里调 `$.tool.call` 没有实测过，实现时先验证；不行就整条走退路。

## 实现者已定（2026-11-21 审读后补上，用户可改）

- 主路只用于事先知道 frontmatter、并且不含 `allowed-tools`、`context`、`agent`、`model`、`hooks` 的 skill；不知道的走退路，加载过一次就知道了。
- 注入上限：30,000 字符，超出走退路。
- 注入的每份正文前加「已加载、别再加载；不合适就忽略」那句英文说明。
- agent 自己又用 Skill 工具加载一个已注入过的 skill 时不拦，照常放行（说明里已经叫它别再加载；拦截要多一条和压缩配合的路径，不值得）。
- README、ADR 0033、根目录 README 的 mod 表、marketplace 清单、`scripts/check.sh` 的版本表。
