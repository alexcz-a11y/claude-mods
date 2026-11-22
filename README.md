# claude-mods

作者自制的 [Claude Code mod](https://code.claude.com/docs/en/plugins/mods/overview) 的集合，同时是名为 `alex-mods` 的 Claude Code mod marketplace。根目录下每个子目录是一个独立的 mod，可以单独安装。

## mod 列表

| mod | 说明 | 文档 |
|---|---|---|
| `dispatch-pilot` | **RIP：已停止开发，停在 1.0.3**（[ADR 0032](docs/adr/0032-dispatch-pilot-rip.md)）。在 Claude 之外调用一个决策模型（默认 Nace 的 Drex，也可以改用 TypeSafe 的 Jev），在你发消息时和一轮进行中定主 agent 的 effort，为派出的 agent 定模型和 effort，并最多推荐一个 skill 代替完整的 skill 列表；时间轴和面板显示每次判断和实际发出的档位。Code Mode 里也能用，需要 Claude Code 2.1.327 及以上。只面向用 API key 或订阅登录的 Claude Code | [dispatch-pilot/README.md](dispatch-pilot/README.md) |
| `skill-pilot` | 在你发消息时用决策模型（默认 Nace 的 Drex，也可以改用 TypeSafe 的 Jev）判断要不要 skill，只挑最合适的一个并替主 agent 加载好；主 agent 的完整 skill 列表收起，不占上下文，输入框上方一行显示推荐了哪个、加载了没有。需要 Claude Code 2.1.330 及以上，不要和 dispatch-pilot 同时开（[ADR 0033](docs/adr/0033-skill-pilot.md)） | [skill-pilot/README.md](skill-pilot/README.md) |
| `image-pane` | 在终端右侧停靠栏显示本会话的图片：你发给 agent 的图，以及 agent 和子 agent 读到、截到、工具返回的图。只在终端里工作 | [image-pane/README.md](image-pane/README.md) |

## 安装

```bash
claude plugin marketplace add alexcz-a11y/claude-mods
claude plugin install <mod>@alex-mods --scope user
```

装好后重启 Claude Code，或者在开着的会话里运行 `/reload-plugins`。

mod 需要 Claude Code 2.1.287 及以上。每个 mod 的要求、配置、更新和用法见它自己的 README。

写 mod 的约定、测试和发布方式见 [CLAUDE.md](CLAUDE.md)。
