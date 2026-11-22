# Dispatch Pilot：RIP，停在 1.0.3，不再开发；skill 推荐另做一个 mod

2026-11-21 用户的决定（「把 Dispatch Pilot Mod 标记为 RIP……永久终止 Dispatch Pilot 的开发，停在当前版本，但不删除项目」）。起因：用户调研后认为，决策模型对判断每一步该用哪一档 effort 意义不大，而 dispatch-pilot 的主体（发消息时定档、一轮中途换挡、派出 agent 定模型和 effort）都建立在这个判断上。

## 决定

- **停在 1.0.3。** `dispatch-pilot/` 下的代码、测试、eval 和 `plugin.json` 原样保留，不再修改、不再发版；以后的新版 Claude Code 上能不能加载、行为是否照旧，不再验证。项目不删除。
- **marketplace 里的条目保留。** 已安装的照常可用，描述前面写明 RIP。README（mod 的和根目录的）顶部写明停止开发和原因。
- **`scripts/check.sh` 默认跳过它。** 不跳过的话，哪天新版 Claude Code 让它的测试或 validate 失败，所有提交都会被 pre-commit 卡住；点名时（`scripts/check.sh dispatch-pilot`）照旧检查。
- **skill 推荐单独做成一个新 mod。** 做法沿用 dispatch-pilot 的 skill 一组功能（ADR 0002、0018、0021、0030 的 skill 部分）：收起主 agent 的 skill 列表，由决策模型挑出合适的 skill 推荐给主 agent，没被推荐的不出现在列表里、不占上下文，但仍能按名字加载。设计另写。

## 后果

- dispatch-pilot 和新 mod 都挂 `prompt.attachment`（`skill_listing`）收起列表，两个同时开着会各收一次。用新 mod 时关掉 dispatch-pilot，或者关掉它的 `skills` 开关。
- 以前 ADR 里关于 dispatch-pilot 的决定（0001 到 0031）是当时的记录，不再更新。
