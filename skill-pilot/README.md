# skill-pilot

在你每次发消息时，用 Claude 之外的决策模型（默认 Nace 的 Drex Max v1.1，也可以改用 TypeSafe 的 Jev）判断这条消息要不要 skill；要的话只挑最合适的一个，并替主 agent 加载好。主 agent 的完整 skill 列表收起，不占上下文。

- **列表收起**：主 agent 看到的 skill 列表换成一段说明。说明告诉它：合适的 skill 会随消息加载或点名；找别的 skill 用 `skill-pilot:find-skill`；任何 skill 仍能按完整名字用 Skill 工具加载。你在「永不屏蔽」里写的 skill 照原样留在列表里。派出的 agent 的列表不收起。
- **每条消息挑一个**：只判断你自己发的消息，后台通知和 agent 交回的报告不判断。照 TypeSafe 的 skill_suggestion cookbook 发两次请求：
  1. 第一次在全部候选里挑出最可能的三个，同时问四道题，判断这条消息是不是要动手做事、有没有点名要用某个工具或方法。四道题都没过，就不推荐，只告诉 agent 列表里没有相关的 skill。
  2. 第二次让模型读这三个的完整描述和正文开头（700 字符），选出一个，再问它合不合适。
- **加载**：
  - 事先知道 frontmatter、且不含 `allowed-tools`、`context`、`agent`、`model`、`hooks` 的 skill，由 mod 通过 Skill 工具加载，正文随你的消息交给 agent，前面注明「已经加载，别再加载；不合适就忽略」。正文超过 30,000 字符时不代为加载。
  - 其他 skill 只告诉 agent 这条消息该用它，并要求它自己用 Skill 工具加载。到第二步还没加载，就提醒一次。
  - 已经在上下文里的 skill 不再加载，只点名。上下文压缩之后会重新加载。
- **输入框上方一行**：显示这条消息推荐了哪个 skill、是否已加载。例如 `skill · superpowers:brainstorming ✓ 已加载`、`… 等 agent 加载`、`skill · 这条消息没有需要的 skill`、`skill · 没判断成：超时`。
- **find-skill**：agent 想找列表里没有的 skill 时，加载 `skill-pilot:find-skill` 并在参数里写几个词。mod 同样发两次请求，最多回答三个合适的 skill。

## 要求

- Claude Code 2.1.330 及以上：mod 通过 `$.tool.call` 调 Skill 工具、在 `skill.prompt` 截取正文的做法是在 2.1.330 上验证的。
- Drex 或 Jev 的 API 密钥。没有密钥时列表不收起、不发请求，输入框上方显示 `skill · 没有密钥，skill 列表未收起`。
- **不要和 dispatch-pilot 同时开**：dispatch-pilot（已 RIP）也收起 skill 列表、推荐 skill，两个都开着会收起两次。用 skill-pilot 时停用 dispatch-pilot，或者在它的配置里关掉 `skills`。

## 发给决策模型的内容

每条你发的消息会发出一到两次请求：

- 消息原文，最多约 1,200 token；上一条消息，最多约 1,000 token。
- 每个候选 skill 的名字和列表里的描述。
- 第二次请求另外发最多三个候选的完整描述和正文开头（700 字符）。

密钥只发给对应的接口（Drex 发给 Nace，Jev 发给 TypeSafe）。find-skill 的请求发的是 agent 写的那几个词。

## 配置（`/plugin` 里的 options）

| 选项 | 默认 | 说明 |
|---|---|---|
| `enabled` | 开 | 总开关。关掉后什么都不做，列表原样 |
| `backend` | `drex` | `drex`（Nace）或 `jev`（TypeSafe） |
| `drexApiKey` / `jevApiKey` | 空 | 对应后端的密钥 |
| `drexModel` | `drex-max-v1.1` | Drex 的固定版本，不要写别名 |
| `jevModel` | `jev-latest` | Jev 的版本或别名 |
| `fallback` | 关 | 请求失败或超时时改问另一个后端一次，需要两个密钥 |
| `neverRecommend` | 空 | 永不推荐：这些 skill 不会被推荐或代为加载，仍可按名字加载、用 find-skill 查到。写列表里的完整名字，逗号或空格分隔 |
| `neverHide` | 空 | 永不屏蔽：收起列表时这些 skill 照原样留在列表里 |
| `timeoutMs` | `4000` | 发消息时最多等判断这么久，到时消息照常发出，什么也不加 |
| `skillAction` | `0.30` | 动手门槛：三道动作题的平均值达到它，才考虑推荐 |
| `skillNamed` | `0.50` | 点名门槛：消息点名要用某个工具或方法的概率达到它，也考虑推荐 |
| `skillFits` | `0.30` | 合适门槛：选中的那个达到它才推荐 |

三个门槛是 cookbook 的默认值（沿用 dispatch-pilot），**没有在你的 skill 和消息上校准过**。推荐得太多就调高，太少就调低。

## 运行

```bash
claude --plugin-dir ./skill-pilot
claude plugin install skill-pilot@alex-mods --scope user
```

开发说明（结构、测试、已实测的引擎行为）见 [DEVELOPMENT.md](DEVELOPMENT.md)。

测试时的 Claude Code 版本：0.1.0 是 2.1.330（测试、validate、类型检查）。
