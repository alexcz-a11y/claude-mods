# skill-pilot：每条消息由决策模型挑一个 skill，替 agent 加载好，列表收起

2026-11-21。dispatch-pilot 停止开发后（ADR 0032），把 skill 推荐单独做成 `skill-pilot`。设计见 `docs/superpowers/specs/2026-11-21-skill-pilot-design.md`，计划见 `docs/superpowers/plans/2026-11-21-skill-pilot.md`。

## 决定

- **每条消息最多推荐一个。** 用户原先要「最多推荐 3 个，可以调」，后来改为照 TypeSafe 的 skill_suggestion cookbook 只推荐一个最准的（「按照 /typesafe:typesafe-ai 的推荐来 只推荐一个最准的」）。两次请求、四道门控题、门槛 0.30 / 0.50 / 0.30 都照 cookbook，沿用 dispatch-pilot 的写法（ADR 0018、0021）。没有合适的 skill 时照 cookbook 也告诉 agent 一句「列表里没有相关的 skill」。
- **推荐的 skill 一定交到 agent 手里（方案 C）。** 事先知道 frontmatter、且不含 `allowed-tools`、`context`、`agent`、`model`、`hooks` 的 skill，由 mod 用 `$.tool.call` 调 Skill 工具加载，在 `skill.prompt` 截下正文，随消息放进 `context`（2.1.330 实测可行，正文不会再进一次对话）。其余的要求 agent 自己加载，到第二步还没加载就提醒一次。上面那几个键会改权限、换模型或开子 agent，由 mod 代为加载时这些效果是否照常生效没有把握，所以交给 agent 走正常流程。
- **「已加载」只认主 agent 真的读到的。** mod 代为加载且消息发了出去、主 agent 自己的 Skill 调用（挂 `tool.call`，只看 Skill；2.1.327 起这不挡 Code Mode）、人打的 `/name`。子 agent 的加载不算，被拦下的消息不算。代为加载前按人的权限规则查一次（`$.tool.check`），没有文件的 skill 不代为加载。这几条是终审（2026-11-21）提出的。
- **列表收起，不占上下文。** 主 agent 的列表换成一段说明，指向 `skill-pilot:find-skill`；「永不屏蔽」的照原样留下。派出的 agent 的列表不动（ADR 0002）。没有密钥时列表不收起：收起后没有东西能替它推荐。
- **两个名单。** 「永不推荐」的 skill 不进候选；「永不屏蔽」的留在收起后的列表里。
- **只做 skill。** dispatch-pilot 的 effort、换挡、派出 agent 的模型、时间轴、`/dp`、决策存档和 eval 都不带过来。

## 后果

- 和 dispatch-pilot 同时开会收起两次列表，README 写明二选一。
- 门槛没有在用户的 skill 和消息上校准过；README 让用户自己调。
- 发消息要等判断（最多 `timeoutMs`，默认 4 秒）和加载（约 10 ms）。判断失败或超时时消息照常发出，什么也不加。
- 会话第一条消息在这一轮的第一份列表到达时才判断，代为加载发生在 `prompt.attachment` 里。
