<img src="ui/logo.svg" alt="duggle" height="64">

# duggle

**English** | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

A unified workspace to monitor, reply to, and direct coding AI agents (Claude Code, Codex, Antigravity, OpenCode, etc.) across multiple projects from one screen.

- **Huddle**: See every project's pending replies, merge-ready worktrees, active sessions, and running dev servers at a glance.
- **Batch Dispatch & Autonomous Manager**: Send instructions to multiple projects at once from the fixed bottom bar, and optionally delegate routine follow-ups via 4 manager modes (`Off · Approve · Semi-Auto · Auto`).
- **Multi-AI Debates & 1:1 Tasks**: Run structured debates with a Chair and roles, or isolate 1:1 coding tasks in git worktrees before merging safely.
- **Access Anywhere**: macOS Desktop App (Apple Silicon), Local Web UI (`localhost:4747`), Tailscale remote access, cross-device pairing, and a personal Discord bot.

<img src="docs/screenshots/en/huddle.png" alt="Huddle screen" width="100%">

## Quick Start

Choose either the **macOS Desktop App** or the **Web UI (CLI)** — both provide the same interface and features. Install and sign in to the AI CLIs you plan to use (`claude` and `codex` are the default debate participants).

### macOS Desktop App (Apple Silicon, macOS 13.5+)

No Node.js installation is needed (Node is bundled inside the app).

1. Download the `.dmg` from [GitHub Releases](https://github.com/clorose/dugout/releases/latest), drag `duggle` into **Applications**, and open it.
2. **First launch (unsigned app)**: Because the app is not Apple-notarized, macOS blocks it the first time. Open it once (it gets blocked) → go to **System Settings → Privacy & Security**, scroll down and click **Open Anyway** → click **Open** in the dialog ([Apple guide](https://support.apple.com/en-us/102445)). After allowing it once, it opens normally.
   - *Why it is unsigned*: Apple Developer signing costs $99/year, and duggle is a free open-source tool. The full source code is on GitHub; if you prefer not to bypass Gatekeeper, use the Web UI via npm below.
3. Closing the window keeps duggle running in the menu bar, and quitting the app lets running AI tasks finish. If duggle is already running, opening the app attaches to that screen.

- **Limitations**: Apple Silicon (macOS 13.5+) only. Intel Macs, Linux, and Windows (WSL) should use the Web UI below (Linux and Windows desktop apps are planned for 1.0). Auto-update is not available yet.

### Web UI / CLI (macOS · Linux · WSL)

Requires **Node 20+** on macOS or Linux (including WSL) — **Node 22+** for the Discord bot, **Node 24+** for built-in SQLite History DB.

```bash
npm i -g duggle      # installs duggle, duggle-ui, duggle-discord
duggle               # starts the background server and opens http://localhost:4747
duggle doctor        # checks which AI CLIs are installed and signed in
```

- **First run**: The first screen shows which AI CLIs are installed and logged in, with the commands to run if any are missing. Pick at least one model to use for briefings, splitting instructions, debate roles, and the Manager. Change it anytime from **Settings** at the bottom of the sidebar.
- **Update**: `npm update -g duggle`
- **Foreground logs**: `duggle-ui` (background logs are written to `~/.duggle/ui.log`)
- **Data directory**: `~/.duggle/` (automatically reuses legacy `~/.dugout/` if present; override with `DUGGLE_ROOT=<path>`)
- **CLI language**: Follows the language saved in the web UI, or set `DUGGLE_LANG=en` (`ko`, `en`, `ja`, `zh-CN`) directly in your shell (without a saved setting or `DUGGLE_LANG`, CLI help defaults to Korean).
- **Project folders**: Add the folders that hold your projects once, from the Working Folder window in the web app or in `~/.duggle/.env` (`DUGGLE_PROJECTS=~/code,~/work`). duggle finds the projects inside them and looks nowhere else.
- **Security default**: Because there is no login, the server binds only to `localhost`. For remote access, see [Use from Other Devices](#use-from-other-devices).

<details>
<summary>Optional integrations & installing from source</summary>

| Tool | What it enables |
| --- | --- |
| `tmux` | View and reply to AI sessions running inside tmux panes |
| Orca | View and reply to Orca chat & terminal sessions, and change a chat's model, effort, and permissions or stop its reply. This reads the Orca connection info stored on your computer, so it is off until you allow it on first use (override paths with `DUGOUT_ORCA` and `DUGOUT_ORCA_RUNTIME`) |
| Tailscale | Safely open the web UI from your phone or another computer |
| Discord bot | Start debates, assign tasks, and receive DM briefings/alerts in Discord |
| `lsof` | Detect running dev servers per repository |

- On Windows, run inside WSL.
- `node-pty` ships prebuilt binaries for macOS and Linux (`x64`, `arm64`); other platforms require C++ build tools (`build-essential`, `python3`).

```bash
git clone https://github.com/clorose/dugout.git && cd dugout && pnpm install && pnpm add -g "link:$PWD"
```

</details>

## Web UI

### Huddle (`⌘K`)

The landing screen. Unlike standard 3-column list views (sidebar · list · conversation), Huddle uses a **2-column layout + full-width fixed command bar** focused on project status and action:

- **Left — Project Status**: Numbered projects showing questions, active/waiting replies, merge-ready worktrees, active runs, and dev server ports. Filter by **All · Current · Waiting** or search instantly; conversations with no reply for over 24 hours fold under each project.
- **Side-by-side browsing**: Clicking a row keeps Huddle docked on the left while opening the conversation on the right (on mobile, it switches between Huddle and the chat). Project numbers and the bottom command bar stay visible so you can read replies while composing `1/ … 2/ …` instructions and move to the next chat with `J` / `K`.
- **Right — Autonomous Manager**: One-click mode switch (`Off · Approve · Semi-Auto · Auto`), pending approval drafts, and collapsible activity logs.
- **Bottom — Fixed Command Bar**: Always anchored at the bottom so you can dispatch instructions to any project immediately.

### Batch Dispatch

Type numbered instructions into the bottom bar to address multiple projects at once:

```text
1/ commit the fix
3/ run the test suite
```

- **Number routing**: Splits targets by `number/` at the start of a line or after whitespace (including inline `1/ commit 3/ run tests`). When placing an unnumbered instruction at the top, the first `number/` must start at the beginning of a line. Fractions like `2/3` are never mistaken for project numbers.
- **Safe confirmation**: Review target rooms/sessions before clicking **Send**. Messages route to the project's active session or open task room (opening a new git worktree task room if none exists, or queueing if busy).
- **Auto-routing**: Unnumbered instructions placed at the top are routed by the model you set for splitting instructions, using conversation context, with reasons shown before sending. Ambiguous project names can be saved as aliases (`~/.duggle/aliases.json`).
- **Quick merge**: Typing `"merge"` or `"merge it"` (with or without a project number, e.g. `1/ merge`) merges a merge-ready worktree directly.
- **Drafting models**: Choose **Send as written** or pick one of the models you added in **Settings → My Models** to draft/polish replies using repo context. The hint line shows which company receives the chat. Risky generated replies (commit, merge, push, delete, deploy, billing, permissions) are always held for confirmation.

### Autonomous Manager

Enable automated follow-up in the right Huddle panel. **Off by default.**

| Mode | Behavior |
| --- | --- |
| **Off** | No automatic calls |
| **Approve** | Drafts replies only; waits for your approval before sending |
| **Semi-Auto** | Sends routine follow-ups automatically; asks approval for decisions & risky actions |
| **Auto** | Runs autonomously until done, including commits & local merges; always blocks push, delete, deploy, billing, and secrets |

The consecutive auto-turn limit defaults to **3** (configurable **1–20**). Settings are stored in `~/.duggle/manager.json` (`0600`). You can edit how the manager decides under **Manager prompt** in its settings, and reset it to the default.

### Briefing

Click **Briefing** in Huddle to have the model you set for briefing summarize unread waiting replies and debate conclusions into one-line cards with optional draft replies. Clicking a draft fills the input box without auto-sending. Nothing is called unless you click the button. In **Settings → Model per Feature** and Manager settings, you can pick from any signed-in AI's models (Claude, Codex, GLM, Antigravity, OpenCode), and the chosen model is added to **My Models** automatically.

### Projects, Chats & Dev Servers

<img src="docs/screenshots/en/project.png" alt="Project screen" width="100%">

- **Sidebar**: Huddle, **Active** (split into **Current** — unread replies above working chats, with read replies staying in **Current** for 30 minutes before moving to **Waiting** — and **Waiting**, with chats unanswered for over 24 hours folded into **Gone quiet** at the bottom; all timers configurable in **Settings → Display**), Open Sessions, Debates, Recent, Archived, History DB, Trash, Running Servers, Tags (collapsible), Projects, and **Settings** at the bottom (**My Models**, **Model per Feature**, **Display** for Language · Theme · **Notify me of new replies** · **After sending** · timing thresholds, **Orca**, and **Chat History**).
- **Status cues**: A red dot and bold title mark unread replies, **Needs Permission**, and **Needs answer** (read chats turn gray); orange marks working; navy marks merge-ready. Right-click **Mark as unread** to restore the red dot. Lists also show each chat's git branch (omitting the repo's default branch) and full folder path on hover.
- **Projects**: Add folders with `+`, start chats per project via `+ New Chat`, and reorder with drag-and-drop or `Alt+↑/↓`. Removing a project only hides it from duggle without deleting files.
- **Chat UX**:
  - Pinned chats stay on top; rename any chat from `folder / title ✎` in the header (1:1, debates, Orca, and terminal chats); use the header `⋯` menu for color tags, pin, mark unread, delete, and **Get the answer when another chat finishes**.
  - Drag-select any text to quote (`Add to chat`); reply, copy (with **Copied** feedback), and token counts appear below each message; markdown tables, links, blockquotes, horizontal rules, and nested lists render cleanly.
  - Change the model and effort level (Claude, Codex) mid-conversation from the button under the input, or hand a 1:1 channel to another AI, which rereads the conversation first (every AI in Orca chats can be changed; in terminal sessions, only Claude).
  - Click the context ring to inspect per-category usage (Claude; used/remaining for other AIs), the **Rot index** (0–95 heuristic score & reasons for Claude and Codex), and **Continue in a new chat** to hand recent messages (up to 60k chars) to a fresh AI while archiving the old chat.
  - Multiple instances of the same AI in one project get distinct **Icon border colors** (4 colors; customizable via right-click); switch between `Review in Debate` and `Switch to Task`.
  - **Notifications & scroll**: Turn on **Settings → Display → Notify me of new replies** (off by default, per device) to get OS/browser alerts when duggle isn't focused — clicking opens that chat in Huddle (works even when the Mac app window is closed; browsers require `localhost` or HTTPS with an open tab). Choose **After sending** (`Jump to latest` or `Stay in place`) per browser.
- **Dev Servers**: Auto-detects running servers per repo, supports start/stop, log inspection, **Ask AI with this log**, and custom server labels (`package.json` `"duggle": { "servers": { "dev": "Admin" } }`).
- **Tags & Archive**: Right-click (long-press on mobile) for 6 color tags or gray Archive. Read chats with no reply for over 2 days auto-archive (configurable in **Settings → Display**; unread replies never auto-archive).

<details>
<summary>Shortcuts, image paste, trash & release notes</summary>

- **Shortcuts**: `⌘K` Huddle, `/` Search, `J` / `K` Navigate, `Esc` Close.
- **Image paste**: Paste or drag images (`png`, `jpg`, `gif`, `webp`, up to 10 MB) into the composer to save under `~/.duggle/uploads/`.
- **Trash**: Right-click **Delete** moves channels to Trash (`~/.duggle/.trash/`, auto-purged after 30 days) with restore and permanent delete.
- **Release notes**: Click the version badge next to `duggle` to open in-app Release Notes (`CHANGELOG.md`).

</details>

## Terminal Sessions & Queue

Run `duggle claude` instead of `claude` (same for `codex`, `agy`, `opencode`) to use your terminal normally while viewing and replying from the web UI.

```bash
duggle claude --resume
duggle run <command>   # wrap any CLI command
duggle ls              # list running sessions
duggle attach [ID]     # reattach to a detached session
```

Detach with `Ctrl+]` while the background daemon keeps sessions alive (auto-exits after 10 minutes with no open sessions).

| Source | Web Reply | Requirement |
| --- | --- | --- |
| `duggle claude` / Web Terminal Session | Yes | None |
| tmux pane | Yes | `tmux` |
| Orca chat & terminal | Yes | Orca |
| macOS iTerm2 / Terminal.app Claude Code | Yes (one-time Automation prompt) | None |
| Other terminal Claude Code | Read-only | None |
| SSH remote Claude Code | Read-only | `~/.duggle/hosts.json` |
| Paired device duggle session | Yes (if replyable on remote) | Tailscale, duggle on both |

- **Get the answer when another chat finishes**: Available from the header `⋯` menu in both open sessions and 1:1 channels so one chat automatically receives another chat's final reply when it finishes.
- **Continue in duggle**: From an open Orca or terminal session, click **`⋯ → Continue in duggle`** to move the conversation into a 1:1 channel along with its messages (latest 400 loaded first; scroll to the top to load 100 earlier messages at a time), model, effort, permissions, color tag, pin, icon border color, and active answer-on-finish links. Claude and Codex keep their memory; other AIs read the carried-over messages first. On git repos, your current work (including uncommitted changes) is copied into a duggle working folder (worktree) while the original folder stays untouched, and merging or discarding keeps the channel open for further work. Non-git folders keep working in the original folder as-is (deleting that folder removes uncommitted work). For closed Claude and Codex conversations, use **Bring over a chat from Orca or a terminal** at the bottom of the new channel screen. The original conversation is left unchanged (archived in duggle's list). Busy chats and chats on other devices cannot be brought over, and later replies in the original chat do not sync over.
- **Stop a reply**: While an AI is replying, click the **Stop** button next to Send to interrupt just the current reply while keeping the conversation open (not supported for Claude launched in Terminal.app or SSH sessions; Orca chats require enabling **Settings → Orca**).
- **Queue**: Messages sent while an AI is busy stack with group numbers (`1, 1, 2`) and configurable delivery timing (`Between steps`, `When done`, `Send now`). Stopping a reply also pauses queued items until you click **Send now** or send a new message. 1:1 channels share the same queue (`Between steps` is supported on Claude and Codex).

## Debates

<img src="docs/screenshots/en/debate.png" alt="Debate screen" width="100%">

Multiple AI participants take turns discussing a topic until consensus. Debate participants have read-only access to the workspace.

```bash
duggle "Redis vs Memcached for session storage"
duggle "Socket auth design review" --cwd ~/code/my-app --first codex
duggle "Topic" --with claude:opus,claude:sonnet,codex --max-rounds 4
duggle "Topic" --with claude:opus@high,codex:@low   # effort level after @
duggle "Topic" --chair claude:opus --lang en
duggle "Topic" --style redteam --files src/pay.ts,src/refund.ts
duggle --room <ID> "What about cache invalidation?"
```

- **Chair Mode (web default)**: A dedicated Chair picks the next speaker, warns on off-topic loops, decides when to conclude, and summarizes agreements, rationale, disagreements, and next owner.
- **Vote Mode**: Without a Chair, participants append `{"proposal": "...", "vote": "..."}` until unanimous agreement.
- **Styles & Roles**: `Plain Debate`, `Debate with roles`, `Red Team` (1 defender vs blind attackers), `Code Review` (1 defender vs blind reviewers), and `Ideas` (diverge then converge). Optional copied-file workspace lets AIs propose edits safely until you click **Take Files**.
- **Conclusion → Doc → Task**: Click **Write up** to write `docs/debate/<date>-<title>.md`, then **Work from this doc** to open a 1:1 worktree task room.

## 1:1 Tasks

Work with a single AI directly on your repository (`New Channel → 1:1 Task` or `duggle "..." --solo`).

- On git repos, each task runs in an isolated `task/<room-id>` worktree (including uncommitted changes). Your main working tree stays untouched until you click **Merge**. Newly created 1:1 tasks clean up their worktree on merge, while chats brought over via **Continue in duggle** stay open after merging or discarding so you can keep working.
- Claude, Codex, and Antigravity stay running for 10 minutes after a reply (with no 10-minute cap on running tasks). Changing the model, effort, or permissions is sent to the running AI as a signal, so nothing is added to the conversation.
- While they work, the channel shows what they write, their thinking summaries (Claude and some Codex models), the files they read, and the commands they run. When the reply is done, this folds into **Steps: N** above it. It is shown only on the web, never posted to Discord.
- **Claude-specific 1:1 features**: **Plan first** permission (reads and proposes a plan without editing files; click **Go ahead** to switch back to your previous permission and run it), interactive multiple-choice questions (**Needs answer** in the list; numbered replies in Discord), slash commands such as `/compact`, and a **Background commands: N** pill above the composer (keeping the AI alive while background commands run).
- Pick permissions with the shield button at the bottom left of the input: **Read only**, **Plan first** (Claude), **Ask first**, **Allow edits** (default), **Auto-approve**, or **Full access**. When the AI asks for permission, the channel shows what it wants to do and waits for **Allow** or **Deny** (`!allow` and `!deny` on Discord). OpenCode and GLM don't block writes outside the working folder, so they offer only **Read only** and **Full access** (default). Orca chats can be changed here too (with **Ask first**, the prompt appears in Orca). Terminal sessions only show their current permissions.

## History DB (Optional)

Off by default. Turn on **Enable Archive** in the sidebar (`History DB`) to archive Claude Code user prompts and AI replies into `~/.duggle/archive.db` (SQLite, **Node 24+**) or PostgreSQL (`pnpm add pg`) every minute so old conversations survive Claude's retention cleanup.

## Use from Other Devices

Use [Tailscale](https://tailscale.com) to expose port 4747 privately to your own devices:

```bash
tailscale serve --bg 4747
```

- Only `localhost`, `127.0.0.1`, and `*.ts.net` hosts are accepted (`DUGOUT_HOSTS` for custom hosts). Never expose with `0.0.0.0` or `tailscale funnel`.
- Pair two duggle instances across machines (listens on port `4748` only when enabled):

```bash
duggle pair                         # on the machine hosting sessions
duggle join <pair-code> --name win  # on the viewing machine
duggle peers                        # check connected peers
```

## Discord

Run a personal Discord bot on your own machine (**Node 22+** required for built-in `WebSocket`). It only responds to your messages.

<details>
<summary>One-time setup</summary>

1. Create a New Application in the [Discord Developer Portal](https://discord.com/developers/applications).
2. In the **Bot** tab, enable **Message Content Intent** and copy the bot token.
3. Run `duggle-discord --setup` (`pnpm discord:setup` from source) to save the token to `~/.duggle/.discord/config.json` (`0600`).
4. Invite the bot to a private server with only yourself using the printed invite link (anyone who can read the channel can see AI replies containing code).
5. Create channels matching your project folder names (`#my-app` → `~/code/my_app`). Use `#debate` for debates without a working folder.

</details>

Start the bot with `duggle-discord` (`pnpm discord` from source).

- Supports `!debate`, `!redteam`, `!codereview`, `!ideas`, `!role`, `!start`, `!cancel`, `!participants`, `!invite`, `!kick`, `!order`, `!chair`, `!isolate`, `!unisolate`, `!folder`, `!task`, `!merge`, `!take`, `!discard`, `!stop`, `!allow`, `!deny`, `!briefing`, `!notify`, `!help`.
- All commands are also available in the `/` slash menu (automatically localized to English command names outside Korean Discord clients, with Japanese and Simplified Chinese descriptions included).
- Notifications are off by default (`!notify on` sends a DM if an Orca chat reply goes unread for 10 minutes; reply to the DM to answer directly). Reply to `!briefing` DMs with numbered lines such as `1/ sounds good 2/ merge`.
- Isolated participants (`🔒`) run inside `sandbox-exec` (macOS) or `bwrap` (Linux/WSL) with workspace and home blocked except CLI config directories.

## Participants

| Name | Command | Notes |
| --- | --- | --- |
| `claude` | `claude -p` | |
| `codex` | `codex exec` | Read-only sandbox for debates |
| `glm` | `opencode run` | Latest GLM via Z.ai coding plan |
| `agy` | `agy -p` | Antigravity, plan mode for debates |
| `opencode` | `opencode run` | OpenCode default model |
| `cursor` | `cursor-agent -p` | Unverified in live runs |

To add a participant, implement `async turn({ prompt, sessionId, cwd, model, timeoutMs, write, perm })` in `adapters/<name>.mjs` and register it in `adapters/index.mjs`.

## Development & Translations

```bash
pnpm test        # Unit tests (mock CLI & mock Discord)
pnpm test:e2e    # Web UI E2E tests (Playwright)
```

- Architecture & UI principles: [`ARCHITECTURE.md`](ARCHITECTURE.md)
- Release history: [`CHANGELOG.md`](CHANGELOG.md)
- Adding or improving translations (`ko`, `en`, `ja`, `zh-CN`, or new languages): [`locales/README.md`](locales/README.md)

## Trademarks

Claude, Codex, OpenAI, Antigravity, GLM, Z.ai, OpenCode, and Cursor names and logos are trademarks of their respective owners. duggle uses them only to show which AI is which, and is not affiliated with or endorsed by these companies.
