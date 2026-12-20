<img src="ui/logo.svg" alt="duggle" height="64">

# duggle

[English](README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | **简体中文**

在一个界面中统一监控、回复并指挥多个项目的编程 AI（Claude Code、Codex、Antigravity、OpenCode 等）。

- **集中看板（Huddle）**: 按项目一目了然地查看等待回复的对话、待合并的工作树、运行中的会话与本地开发服务。
- **批量分发 & 自主监督**: 通过底部固定指令栏一次向多个项目发送指令，并支持 4 档监督模式（`关闭 · 审批 · 半自动 · 自动`）自动推进常规回复。
- **多 AI 讨论 & 1:1 任务**: 支持带主席与角色分工的多 AI 讨论；1:1 编码任务在独立 git worktree 中安全修改，确认后再合并。
- **随时随地访问**: 支持 Web UI（`localhost:4747`）、Tailscale 远程访问与个人 Discord 机器人。

<img src="docs/screenshots/huddle.png" alt="集中看板界面" width="100%">

## 快速开始

需要 macOS 或 Linux（含 WSL）上的 **Node 20+**。请提前安装并登录要使用的 AI CLI（讨论默认参与者为 `claude` 与 `codex`；自动路由与简报使用 `claude`）。

```bash
npm i -g duggle      # 安装 duggle、duggle-ui、duggle-discord 命令
duggle               # 后台启动服务并打开 http://localhost:4747
```

- 更新：`npm update -g duggle`
- 查看前台日志：`duggle-ui`（后台日志位于 `~/.duggle/ui.log`）
- 数据目录：`~/.duggle/`（若仅存在旧目录 `~/.dugout/` 会自动兼容，可用 `DUGGLE_ROOT=路径` 自定义）
- 默认安全策略：无登录鉴权，因此默认仅绑定 `localhost`。远程访问请参见 [跨设备使用](#跨设备使用)。

## 核心功能

### 集中看板（`⌘K`）与批量分发
- **左侧 — 项目状态**：按项目编号展示提问、待回复、待合并、运行中状态及开发服务端口，支持快速筛选与搜索。
- **右侧 — 自主监督面板**：一键切换 `关闭 · 审批 · 半自动 · 自动` 模式，查看待审批草稿与处理记录（默认关闭，连续自主上限默认 3 次、可设 1–20 次，配置保存在 `~/.duggle/manager.json`）。
- **底部 — 固定指令栏**：支持 `1/ 提交代码 3/ 运行测试` 批量向多项目派发指令；写在最前面的无编号指令由 Claude Haiku 自动识别目标项目。

### 项目 · 对话 · 开发服务

<img src="docs/screenshots/project.png" alt="项目界面" width="100%">

- 侧边栏底部支持切换 **语言**（`自动 · 한국어 · English · 日本語 · 简体中文`）与 **主题**（`跟随系统 · 浅色 · 深色`）。
- 支持对话置顶、划词引用（`引用到对话`）、模型切换、上下文占用环形图与累计 Token 统计、4 色 AI 图标区分，以及开发服务启停与日志一键交给 AI 分析。

### 终端会话接入 & 消息队列
- 用 `duggle claude` 代替 `claude` 启动（`codex`、`agy`、`opencode` 同理），终端照常使用的同时即可在 Web 端查看与回复（`Ctrl+]` 后台分离）。
- 同时整合 tmux、Orca、macOS iTerm2/Terminal.app、SSH 远程主机与配对设备的会话。
- AI 运行期间发送的消息会按分组编号排队，支持间隙发送、完成后发送或立即发送。

### 多 AI 讨论 & 1:1 任务

<img src="docs/screenshots/debate.png" alt="讨论界面" width="100%">

```bash
duggle "会话存储选 Redis 还是 Memcached"
duggle "鉴权方案设计评审" --cwd ~/code/my-app --chair claude:opus
duggle "修复排序问题" --solo --cwd ~/code/my-app
```

- **主席模式（Web 默认）**：主席负责点名发言、偏题提醒、结束判定与最终结论汇总（共识、依据、分歧与执行人）。
- **讨论风格**：`普通讨论`、`红队演练`、`代码评审`、`头脑风暴`。结束后可一键生成文档（`docs/debate/`）并直接开启 1:1 工作树任务。
- **1:1 任务**：在 git 仓库中自动创建独立 `task/<ID>` worktree 进行修改，合并前不改动原工作区。

## 跨设备使用 & Discord

```bash
tailscale serve --bg 4747          # 通过 Tailscale 在手机或其他电脑安全访问
duggle pair / duggle join <配对码>  # 跨设备互联 duggle 会话
duggle-discord --setup             # 配置个人 Discord 机器人（支持 ! 命令与 / 菜单）
```

## 支持的参与者

| 名称 | 调用命令 | 说明 |
| --- | --- | --- |
| claude | `claude -p` | |
| codex | `codex exec` | 讨论模式使用 read-only 沙箱 |
| glm | `opencode run` | Z.ai 编程方案最新 GLM 模型 |
| agy | `agy -p` | Antigravity（讨论使用 plan 模式） |
| opencode | `opencode run` | OpenCode 默认模型 |
| cursor | `cursor-agent -p` | 尚未实测调用 |

## 开发与翻译贡献

```bash
pnpm test        # 单元测试
pnpm test:e2e    # Web UI E2E 测试 (Playwright)
```

- 架构说明：`ARCHITECTURE.md` / 更新日志：`CHANGELOG.md`
- 多语言翻译新增与改进 PR 指南：[`locales/README.md`](locales/README.md)
