<img src="ui/logo.svg" alt="duggle" height="64">

# duggle

[English](README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | **简体中文**

在一个界面中统一监控、回复并指挥多个项目的编程 AI（Claude Code、Codex、Antigravity、OpenCode 等）。

- **集中看板（Huddle）**: 按项目一目了然地查看待回复对话、待合并工作树、运行中会话与本地开发服务。
- **批量分发 & 自主监督**: 通过底部固定指令栏一次向多个项目派发指令，并支持 4 档监督模式（`关闭 · 审批 · 半自动 · 自动`）自动推进常规回复。
- **多 AI 讨论 & 1:1 任务**: 支持带主席与角色分工的多 AI 讨论；1:1 编码任务在独立 git worktree 中安全修改，确认后再合并。
- **随时随地访问**：支持 macOS 桌面应用（Apple Silicon）、本地 Web UI（`localhost:4747`）、Tailscale 远程访问、跨设备配对与个人 Discord 机器人。

<img src="docs/screenshots/zh-CN/huddle.png" alt="集中看板界面" width="100%">

## 快速开始

可以在 **macOS 桌面应用** 和 **Web UI（CLI）** 之间任选一种，界面与功能完全相同。请提前安装并登录要使用的 AI CLI（如 Claude Code、Codex 等；讨论默认参与者为 `claude` 与 `codex`）。

### macOS 桌面应用（Apple Silicon，macOS 13.5+）

应用内已内置 Node.js，无需另行安装。

1. 从 [GitHub Releases](https://github.com/clorose/dugout/releases/latest) 下载 `.dmg`，将 `duggle` 拖入 **应用程序** 文件夹后打开。
2. **首次打开（未做 Apple 签名）**：由于没有 Apple 开发者签名，首次打开会被 macOS 拦截。先尝试打开一次（被拦截）→ 前往 **系统设置 → 隐私与安全性**，滑到底部点击 **仍要打开** → 在弹窗中点击 **打开**（[Apple 说明](https://support.apple.com/zh-cn/102445)）。允许一次后之后即可直接打开。
   - *为何未签名*：Apple 开发者签名每年需要 99 美元费用，duggle 是免费开源工具，完整源码公开在 GitHub。如果不愿手动放行，可使用下方的 Web UI（CLI）。
3. 关闭窗口后应用仍会留在菜单栏运行；退出应用时，AI 正在执行的任务也会运行到结束。若本机已有正在运行的 duggle，打开应用会直接接入该界面。

- **限制**：仅支持 Apple Silicon（macOS 13.5+）。Intel Mac、Linux 与 Windows（WSL）请使用下方 Web UI（CLI）（Linux 与 Windows 应用计划在 1.0 推出）。暂不支持自动更新。

### Web UI / CLI（macOS · Linux · WSL）

需要 macOS 或 Linux（含 WSL）上的 **Node 20+**（Discord 机器人需要 **Node 22+**，内置 SQLite 历史记录库需要 **Node 24+**）。

```bash
npm i -g duggle      # 安装 duggle、duggle-ui、duggle-discord 命令
duggle               # 后台启动服务并打开 http://localhost:4747
duggle doctor        # 一次检查各 AI CLI 的安装与登录状态
```

- **首次启动**：显示哪些 AI CLI 已安装并登录，缺少时给出要执行的命令。请至少选择一个模型，用于简报、拆分指令、讨论角色和监督。之后可在侧边栏底部的 **设置** 中更改。
- **更新**：`npm update -g duggle`
- **查看前台日志**：`duggle-ui`（后台日志写入 `~/.duggle/ui.log`）
- **数据目录**：`~/.duggle/`（若仅存在旧目录 `~/.dugout/` 会自动兼容，可用 `DUGGLE_ROOT=<路径>` 自定义）
- **CLI 语言**：默认跟随在 Web 端保存的语言，也可在终端直接设置 `DUGGLE_LANG=zh-CN`（支持 `ko`、`en`、`ja`、`zh-CN`；未保存且未设置时默认为韩语）。
- **添加项目目录**：把存放项目的目录添加一次即可。在网页的工作目录窗口点击［添加项目目录］，或在 `~/.duggle/.env` 中写入 `DUGGLE_PROJECTS=~/code,~/work`。duggle 会自动查找其中的项目，不会查看其他位置。
- **默认安全策略**：无登录鉴权，因此默认仅绑定 `localhost`。远程访问请参见 [跨设备使用](#跨设备使用)。

<details>
<summary>可选集成工具与源码安装</summary>

| 工具 | 提供的能力 |
| --- | --- |
| `tmux` | 查看并回复 tmux 窗格中运行的 AI 会话 |
| Orca | 查看并回复 Orca 聊天与终端会话，更改聊天的模型、思考强度和权限，或停止回复。此功能会读取本机保存的 Orca 连接信息，因此默认关闭，首次使用时会请求允许（可用 `DUGOUT_ORCA`、`DUGOUT_ORCA_RUNTIME` 指定路径） |
| Tailscale | 在手机或其他电脑上安全打开 Web UI |
| Discord 机器人 | 在 Discord 发起讨论、派发任务并接收私信简报与提醒 |
| `lsof` | 按仓库自动检测运行中的开发服务 |

- Windows 请在 WSL 中运行。
- `node-pty` 为 macOS 和 Linux（`x64`、`arm64`）提供预编译包；其他平台需要 C++ 构建工具（`build-essential`、`python3`）。

```bash
git clone https://github.com/clorose/dugout.git && cd dugout && pnpm install && pnpm add -g "link:$PWD"
```

</details>

## Web UI

### 集中看板（`⌘K`）

默认首页。与常规三栏列表视图（侧边栏 · 列表 · 对话）不同，集中看板采用 **双栏布局 + 底部通栏固定指令栏**，聚焦项目状态与即时操作：

- **左侧 — 项目状态**：按项目编号展示提问、当前/待处理回复、待合并工作树、运行中状态及开发服务端口，支持按 **全部 · 当前 · 待处理** 筛选与搜索；超过 24 小时未回复的对话会按项目折叠。
- **保留看板并排浏览**：点击某行后，集中看板会收至左侧列表，右侧直接打开对话（移动端在看板与对话间切换）。编号与指令栏留在左侧，可边看回复边攒 `1/ … 2/ …` 一起发送，并用 `J` / `K` 快速切换相邻对话。
- **右侧 — 自主监督面板**：一键切换监督模式（`关闭 · 审批 · 半自动 · 自动`），查看待审批草稿与处理记录。
- **底部 — 固定指令栏**：常驻页面底部，随时向任意项目发送指令。

### 批量分发

在底部指令栏输入带项目编号的指令，即可一次向多个项目派发任务：

```text
1/ 提交这次修复
3/ 运行测试套件
```

- **编号拆分**：按行首或空格后的 `编号/`（支持单行 `1/ 提交 3/ 跑测试`）拆分目标。如果在最前面同时写了无编号指令，第一个 `编号/` 必须位于行首才会被识别。不会把 `2/3` 这类分数误判为项目编号。
- **发送前确认**：发送前预览目标会话/房间；若无活跃任务则自动新建 git worktree 任务房间，若 AI 正忙则自动入队。
- **自动路由**：写在最前面的无编号指令由“拆分指令”所设的模型根据对话上下文自动匹配目标并展示理由，容易混淆的名称可保存为别名（`~/.duggle/aliases.json`）。
- **快捷合并**：输入 `"合并吧"` 或 `"merge"`（支持带编号如 `1/ 合并吧`），可直接合并已就绪的工作树。
- **起草模型**：可选择 **原样发送**，或选择在 **设置 → 我的模型** 中登记的模型，结合仓库上下文润色回复。涉及提交、合并、推送、删除、部署、计费或权限变更的生成回复会始终拦截等待确认。输入框下方会显示对话将发送给哪家公司。

### 自主监督（Autonomous Manager）

可在集中看板右侧开启自动跟进。**默认关闭。**

| 模式 | 行为 |
| --- | --- |
| **关闭** | 不进行任何自动调用 |
| **审批** | 仅生成回复草稿，确认后才发送 |
| **半自动** | 常规跟进自动发送，涉及决策或风险操作时请求审批 |
| **自动** | 自主推进至任务完成（含提交与本地合并）；始终拦截推送、删除、部署、计费与敏感凭据 |

无人工干预的连续自动轮次默认为 **3 次**（可设为 **1–20 次**），配置保存在 `~/.duggle/manager.json`（`0600`）。可以在设置的**监督提示词**中修改监督的判断标准，也可以恢复默认。

### 简报（Briefing）

点击集中看板的 **简报**，由“简报”所设的模型将未读的待回复对话与讨论结论汇总为单行卡片并附可选回复草稿。点击草稿仅填入输入框而不会自动发送；不点击按钮不会调用 AI。在 **设置 → 各功能的模型** 与监督模型中，可从所有已登录 AI（Claude、Codex、GLM、Antigravity、OpenCode）的模型里选择，选定后会自动登记到 **我的模型**。

### 项目 · 对话 · 开发服务

<img src="docs/screenshots/zh-CN/project.png" alt="项目界面" width="100%">

- **侧边栏**：集中看板、**进行中**（分为 **当前** — 新回复在上、运行中在下，已读回复在“当前”停留 30 分钟后移至 **待处理** — 与 **待处理**，超过 24 小时未回复的对话折叠在底部的 **搁置的对话** 中；各项时间均可在 **设置 → 界面** 调整）、活跃会话、讨论、最近、已归档、历史记录库、回收站、运行中服务、标签（可折叠）、项目，以及底部的 **设置**（我的模型 · 各功能的模型 · **界面**［语言、主题、收到回复时通知、发送后、时间设置］ · Orca · 对话保存）。
- **状态提示**：红点与粗体标题代表未读回复、**等待授权**与**等待回答**（已读对话呈灰色），橙色表示运行中，深蓝表示待合并；右键 **标为未读** 可恢复红点。列表同时显示当前分支（省略仓库默认分支），悬停目录名可查看完整路径。
- **项目管理**：点击 `+` 添加目录，通过 `+ 新建对话` 快速开启会话，支持拖拽或 `Alt+↑/↓` 排序；移除项目不会删除本地文件。
- **对话体验**：
  - 支持置顶、点击顶部 `目录 / 标题 ✎` 修改对话标题（1:1、讨论、Orca 与终端对话均支持），顶部 `⋯` 菜单整合了颜色标签、置顶、标为未读、删除与 **其他对话完成后接收回复**。
  - 支持划词引用（`引用到对话`）；回复、复制（带 **已复制** 提示）与 Token 计数位于消息下方一行，并完整渲染 Markdown 表格、链接、引用、分隔线与嵌套列表。
  - 在输入框下方的按钮中随时更改模型和思考强度（Claude、Codex；1:1 频道还可换成其他 AI，新 AI 会先重新阅读之前的对话；Orca 聊天中任何 AI 都可以更改，从终端打开的会话只有 Claude 可以更改）。
  - 点击上下文环形图可查看各项占比（Claude；其他 AI 显示已用与剩余空间）、**Rot 指数**（Claude 与 Codex 的 0–95 估算分与原因），以及 **转到新对话**（让新 AI 阅读最近最多 6 万字继续，原对话留在归档）。
  - 同一项目中出现多个相同 AI 时，会用 4 种 **图标边框颜色** 自动区分（右键可手动修改）；支持 `转入讨论评审` / `切换为任务`。
  - **通知与滚动**：在 **设置 → 界面 → 收到回复时通知**（默认关闭，按设备单独开启）开启后，未查看 duggle 时会收到新回复或提问通知，点击即可在集中看板打开该对话（Mac 应用关闭窗口也可收到；浏览器需在 `localhost` 或 HTTPS 且标签页打开）。还可按浏览器选择 **发送后**（`跳到最新消息` / `停留在原处`）。
- **开发服务**：按仓库自动识别运行中服务，支持启停、日志查看、**用此日志交给 AI 处理**，以及在 `package.json` 中自定义服务别名（`"duggle": { "servers": { "dev": "管理后台" } }`）。
- **标签与归档**：右键（移动端长按）可设置 6 色标签或归档；仅已读且超过 2 天未回复的对话会自动归档（可在 **设置 → 界面** 调整或关闭，未读回复不会自动归档）。

<details>
<summary>快捷键 · 图片粘贴 · 回收站 · 更新日志</summary>

- **快捷键**：`⌘K` 集中看板、`/` 搜索、`J` / `K` 上下移动、`Esc` 关闭。
- **图片粘贴**：在输入框粘贴或拖入图片（`png`、`jpg`、`gif`、`webp`，最大 10 MB），会自动保存到 `~/.duggle/uploads/`。
- **回收站**：右键 **删除** 会将频道移入回收站（`~/.duggle/.trash/`，30 天后自动清理），支持恢复与彻底删除。
- **更新日志**：点击 `duggle` 旁的版本徽章即可在应用内查看 `CHANGELOG.md`。

</details>

## 终端会话接入 & 消息队列

用 `duggle claude` 代替 `claude` 启动（`codex`、`agy`、`opencode` 同理），终端照常使用的同时即可在 Web 端查看与回复。

```bash
duggle claude --resume
duggle run <命令>      # 包装任意 CLI 命令
duggle ls              # 查看运行中的会话
duggle attach [ID]     # 重新接入已分离的会话
```

按 `Ctrl+]` 分离后后台守护进程会继续保持会话运行（无活跃会话 10 分钟后自动退出）。

| 会话来源 | Web 回复 | 前置条件 |
| --- | --- | --- |
| `duggle claude` / Web 终端会话 | 支持 | 无 |
| tmux 窗格 | 支持 | `tmux` |
| Orca 聊天与终端 | 支持 | Orca |
| macOS iTerm2 / Terminal.app 中的 Claude Code | 支持（首次需允许自动化） | 无 |
| 其他终端中的 Claude Code | 只读 | 无 |
| SSH 远程主机上的 Claude Code | 只读 | `~/.duggle/hosts.json` |
| 配对设备上的 duggle 会话 | 远端可回复时支持 | Tailscale、双端安装 duggle |

- **其他对话完成后接收回复**：在活跃会话或 1:1 频道顶部的 `⋯` 菜单中指定另一个对话，对方完成时会自动把最终回复发给当前对话（活跃会话与 1:1 频道可互连）。
- **在 duggle 中继续**：在活跃的 Orca 或终端对话顶部点击 **`⋯ → 在 duggle 中继续`**，即可把对话移到 1:1 频道继续，同时带走消息记录（先载入最近 400 条，滑到顶部每次继续加载 100 条）、模型、思考强度、权限、颜色标签、置顶、图标边框颜色与接收回复设置。Claude 和 Codex 会保留记忆，其他 AI 会先阅读带入的对话再继续。若是 git 仓库，进行中的工作（含未提交更改）也会复制到 duggle 工作文件夹（worktree）继续，原目录不会被删除或修改；合并或放弃后频道也不会关闭，可继续工作。若不是 git 仓库，则继续使用原目录（删除原目录会丢失未提交改动）。已关闭的 Claude、Codex 对话可在新建频道底部的 **带入 Orca 或终端里的对话** 中查找。原对话不受影响，仅在 duggle 列表中移入归档（回复中的对话与其他设备上的对话不可带入；迁移后原对话的新消息不会同步过来）。
- **停止回复**：AI 回复期间点击发送旁的 **停止** 按钮，可只中断当前回复并保留对话继续沟通（Terminal.app 中启动的 Claude 与 SSH 会话不支持；Orca 聊天需先开启 **设置 → Orca**）。
- **队列**：AI 运行期间发送的消息会按分组编号（`1, 1, 2`）排队，支持 `间隙发送`、`完成后发送`、`立即发送`。停止回复时队列也会暂停，点击 `立即发送` 或发送新消息后恢复。1:1 频道同样支持此队列（`间隙发送` 仅 Claude 与 Codex 支持）。

## 多 AI 讨论

<img src="docs/screenshots/zh-CN/debate.png" alt="讨论界面" width="100%">

多个 AI 参与者轮流发言直至达成共识。讨论期间参与者对工作区仅有只读权限。

```bash
duggle "会话存储选 Redis 还是 Memcached"
duggle "鉴权方案设计评审" --cwd ~/code/my-app --first codex
duggle "主题" --with claude:opus,claude:sonnet,codex --max-rounds 4
duggle "主题" --with claude:opus@high,codex:@low   # @ 后面是思考强度
duggle "主题" --chair claude:opus --lang en
duggle "主题" --style redteam --files src/pay.ts,src/refund.ts
duggle --room <ID> "缓存失效策略怎么处理？"
```

- **主席模式（Web 默认）**：主席负责点名发言、偏题提醒、结束判定与最终结论汇总（共识、依据、分歧与负责人）。
- **投票模式**：无主席时，参与者通过 `{"proposal": "...", "vote": "..."}` 投票，全员同意后结束。
- **讨论风格**：`普通讨论`、`分角色讨论`、`红队`（1 名防守 vs 盲测攻击）、`代码评审`（1 名辩护 vs 盲测评审）、`创意`（发散后收敛）。可选复制文件工作区安全产出修改方案，点击 **采用文件** 后才写回原目录。
- **结论 → 文档 → 任务**：点击 **整理** 生成 `docs/debate/<日期>-<标题>.md`，随后点击 **按此文档开始任务** 直接开启 1:1 工作树任务。

## 1:1 任务

与单个 AI 直接在仓库中协作修改代码（`新建频道 → 1:1 任务` 或 `duggle "..." --solo`）。

- 在 git 仓库中会自动创建独立 `task/<room-id>` worktree（含未提交改动），点击 **合并** 前不会改动主工作区。新建的 1:1 任务会在合并时清理工作树；通过 **在 duggle 中继续** 移入的对话在合并或放弃后频道不会关闭，可继续工作。
- Claude、Codex 和 Antigravity 回复后会继续运行 10 分钟（任务执行本身没有 10 分钟限制）。更换模型、思考强度或权限时，会以信号发送给正在运行的 AI，不会在对话中留下文字。
- Claude、Codex、Antigravity 工作时，频道会实时显示它们写的内容、思考摘要（Claude 及部分 Codex 模型）、读取的文件和运行的命令。回复结束后会折叠为回复上方的**共 N 步**。只在网页上显示，不会发到 Discord。
- **Claude 专属 1:1 能力**：**先做计划** 权限（只阅读并给出计划，点击 **照此开始** 后切回原权限执行）、选项式提问（列表中显示 **等待回答**，Discord 中可回复编号）、`/compact` 等斜杠命令，以及回复后仍有后台命令运行时的 **N 个后台命令** 提示（运行期间保持 AI 进程存活）。
- 用输入框左下角的盾牌按钮选择权限：**只读**、**先做计划**（Claude）、**先请求批准**、**允许编辑**（默认）、**自动批准**、**完全访问**。AI 请求许可时，频道会显示它要做什么，并等待你点击**允许**或**拒绝**（在 Discord 中用 `!allow`、`!deny`）。OpenCode 和 GLM 不会阻止写入工作文件夹以外的位置，所以只能选**只读**和**完全访问**（默认）。Orca 聊天的权限也可以在这里更改（选择 **先请求批准** 时，批准提示显示在 Orca 中）。从终端打开的会话只显示当前权限。

## 历史记录库（可选）

默认关闭。在侧边栏的 `历史记录库` 中点击 **开启保存** 后，每分钟会将 Claude Code 的用户指令与 AI 回复增量归档至 `~/.duggle/archive.db`（SQLite，需 **Node 24+**）或 PostgreSQL（`pnpm add pg`），避免旧对话被清理。

## 跨设备使用

通过 [Tailscale](https://tailscale.com) 将端口 `4747` 私有开放给自己的其他设备：

```bash
tailscale serve --bg 4747
```

- 仅允许 `localhost`、`127.0.0.1` 与 `*.ts.net` 主机访问（自定义主机通过 `DUGOUT_HOSTS` 配置）。无登录机制，切勿使用 `0.0.0.0` 或 `tailscale funnel` 公开暴露。
- 跨设备配对两台 duggle 实例（仅在开启时监听 `4748` 端口）：

```bash
duggle pair                         # 托管会话的设备
duggle join <配对码> --name win      # 查看端设备
duggle peers                        # 查看已连接设备
```

## Discord

在本地运行的个人 Discord 机器人（使用内置 `WebSocket`，需要 **Node 22+**），仅响应你本人的消息。

<details>
<summary>初次配置（仅需一次）</summary>

1. 在 [Discord Developer Portal](https://discord.com/developers/applications) 创建 New Application。
2. 在 **Bot** 页面开启 **Message Content Intent** 并复制 Bot Token。
3. 运行 `duggle-discord --setup`（源码目录运行 `pnpm discord:setup`）将 Token 保存到 `~/.duggle/.discord/config.json`（`0600`）。
4. 使用输出的邀请链接将机器人邀请到仅你本人的私密服务器（能查看该频道的人都会看到包含代码的 AI 回复）。
5. 创建与项目目录同名的频道（`#my-app` → `~/code/my_app`）。无工作目录的讨论可使用 `#debate`。

</details>

运行 `duggle-discord` 启动机器人（源码目录运行 `pnpm discord`）。

- 支持 `!debate`、`!redteam`、`!codereview`、`!ideas`、`!role`、`!start`、`!cancel`、`!participants`、`!invite`、`!kick`、`!order`、`!chair`、`!isolate`、`!unisolate`、`!folder`、`!task`、`!merge`、`!take`、`!discard`、`!stop`、`!allow`、`!deny`、`!briefing`、`!notify`、`!help`。
- 所有命令均同步提供 `/` 斜杠菜单（简体中文 Discord 客户端会自动显示英文命令名与简体中文说明）。
- 提醒默认关闭（`!notify on` 会在 Orca 聊天完成 10 分钟未读时私信提醒，回复私信可直接应答）。对 `!briefing` 私信可用 `1/ 可以 2/ 合并吧` 的编号格式回复。
- 隔离参与者（`🔒`）运行在 `sandbox-exec`（macOS）或 `bwrap`（Linux/WSL）沙箱中，除 CLI 配置目录外屏蔽工作区与主目录访问。

## 支持的参与者

| 名称 | 调用命令 | 说明 |
| --- | --- | --- |
| `claude` | `claude -p` | |
| `codex` | `codex exec` | 讨论模式使用 read-only 沙箱 |
| `glm` | `opencode run` | Z.ai 编程方案最新 GLM 模型 |
| `agy` | `agy -p` | Antigravity（讨论使用 plan 模式） |
| `opencode` | `opencode run` | OpenCode 默认模型 |
| `cursor` | `cursor-agent -p` | 尚未实测调用 |

新增参与者只需在 `adapters/<name>.mjs` 中实现 `async turn({ prompt, sessionId, cwd, model, timeoutMs, write, perm })` 并注册到 `adapters/index.mjs`。

## 开发与翻译贡献

```bash
pnpm test        # 单元测试（模拟 CLI 与 Discord）
pnpm test:e2e    # Web UI E2E 测试 (Playwright)
```

- 架构与 UI 设计原则：[`ARCHITECTURE.md`](ARCHITECTURE.md)
- 更新日志：[`CHANGELOG.md`](CHANGELOG.md)
- 多语言翻译（`ko`、`en`、`ja`、`zh-CN` 等）新增与改进 PR 指南：[`locales/README.md`](locales/README.md)

## 商标

Claude、Codex、OpenAI、Antigravity、GLM、Z.ai、OpenCode、Cursor 的名称和标志是其各自所有者的商标。duggle 仅用它们标明是哪个 AI，与这些公司没有关联，也未获得其认可。
