<img src="ui/logo.svg" alt="lycao" height="64">

# lycao

**English** | [한국어](README-ko.md) | [日本語](README-ja.md) | [简体中文](README-zh-CN.md)

A unified workspace to monitor, reply to, and direct coding AI agents (Claude Code, Codex, Antigravity, OpenCode, etc.) across multiple projects from one screen.

- **Project Coach**: Open any project to talk to an AI that knows every chat in it — ask for status, chain follow-ups, or delegate commit, merge, and push.
- **Briefing**: Numbered chats grouped by project on the left and a conversation with the Manager on the right, with inline replies, approvals, merges, and **Summary**.
- **Batch Dispatch & Autonomous Manager**: Address multiple chats by number (`36/`, `4, 5/`) or start new project chats (`B/`) from one input box, and optionally delegate routine follow-ups via 4 manager modes (`Off · Approve · Semi-Auto · Auto`).
- **Multi-AI Group Chats, Debates & 1:1 Chats**: Invite multiple AIs into a read-only group chat (or branch from any 1:1 chat), run structured debates with a Chair and roles, or edit code in isolated git worktree chats with inline HTML charts/mockups, merge confirmation, and push.
- **Access Anywhere**: macOS Desktop App (Apple Silicon), Local Web UI (`localhost:4747`), Tailscale remote access, cross-device pairing (including remote 1:1 chats), and a personal Discord bot.

<img src="docs/screenshots/en/briefing.png" alt="Briefing screen" width="100%">

## Quick Start

Choose either the **macOS Desktop App** or the **Web UI (CLI)** — both provide the same interface and features. Install and sign in to the AI CLIs you plan to use (`claude` and `codex` are the default debate participants).

### macOS Desktop App (Apple Silicon, macOS 13.5+)

No Node.js installation is needed (Node is bundled inside the app).

1. Download the `.dmg` from [GitHub Releases](https://github.com/clorose/lycao/releases/latest), drag `lycao` into **Applications**, and open it.
2. **First launch (unsigned app)**: Because the app is not Apple-notarized, macOS blocks it the first time. Open it once (it gets blocked) → go to **System Settings → Privacy & Security**, scroll down and click **Open Anyway** → click **Open** in the dialog ([Apple guide](https://support.apple.com/en-us/102445)). After allowing it once, it opens normally.
   - *Why it is unsigned*: Apple Developer signing costs $99/year, and lycao is a free open-source tool. The full source code is on GitHub; if you prefer not to bypass Gatekeeper, use the Web UI via npm below.
3. Closing the window keeps lycao running in the menu bar, and quitting the app lets running AI tasks finish. If lycao is already running, opening the app attaches to that screen.

- **Auto-update & Limitations**: Checks GitHub Releases on launch and once a day, letting you update with one button (starting with updates after installing 0.1.4, code-only updates download ~1.6 MB instead of ~46 MB and refresh in place without quitting the app or interrupting active chats/terminals — even from mobile; versions with native app changes still download the full app and restart; turn off in **Settings → General**; no chats or code are ever sent). Apple Silicon (macOS 13.5+) only; Intel Macs, Linux, and Windows (WSL) should use the Web UI below (Linux and Windows desktop apps are planned).

### Web UI / CLI (macOS · Linux · WSL)

Requires **Node 20+** on macOS or Linux (including WSL) — **Node 22+** for the Discord bot, **Node 22.13+** for built-in SQLite History DB.

```bash
npm i -g lycao      # installs lycao, lycao-ui, lycao-discord
lycao               # starts the background server and opens http://localhost:4747
lycao doctor        # checks which AI CLIs are installed and signed in
```

- **First run**: The first screen shows which AI CLIs are installed and logged in, with the commands to run if any are missing. Pick at least one model to use for briefings, splitting instructions, debate roles, and the Manager. Change it anytime from **Settings** at the bottom of the sidebar.
- **Update**: `npm update -g lycao`
- **Migrating from `duggle`**: `lycao` is the new name for `duggle`, restarting version numbering from `0.1.0` directly after `duggle 0.7.0` (earlier history is in [`CHANGELOG-duggle.md`](CHANGELOG-duggle.md)). Run `npm rm -g duggle && npm i -g lycao` for CLI, or install `lycao.app` and remove `duggle.app` on macOS — your chats, settings, and notification permissions carry over automatically.
- **Foreground logs**: `lycao-ui` (background logs are written to `~/.lycao/ui.log`)
- **Data directory**: `~/.lycao/` (an existing `~/.duggle/` or `~/.dugout/` from earlier versions is automatically migrated to `~/.lycao/` on first run, leaving a symlink at the old path; override with `LYCAO_ROOT=<path>`)
- **CLI language**: Follows the language saved in the web UI, or set `LYCAO_LANG=en` (`ko`, `en`, `ja`, `zh-CN`) directly in your shell (without a saved setting or `LYCAO_LANG`, CLI help defaults to Korean).
- **Project folders**: Add the folders that hold your projects once, from the Working Folder window in the web app or in `~/.lycao/.env` (`LYCAO_PROJECTS=~/code,~/work`). lycao finds the projects inside them and looks nowhere else.
- **Security default**: Because there is no login, the server binds only to `localhost`. For remote access, see [Use from Other Devices](#use-from-other-devices).

<details>
<summary>Optional integrations & installing from source</summary>

| Tool | What it enables |
| --- | --- |
| `tmux` | View and reply to AI sessions running inside tmux panes |
| Orca | View and reply to Orca chat & terminal sessions, and change a chat's model and effort or stop its reply (permissions are view-only). This reads the Orca connection info stored on your computer, so it is off until you allow it on first use (override paths with `DUGOUT_ORCA` and `DUGOUT_ORCA_RUNTIME`) |
| Tailscale | Safely open the web UI from your phone or another computer |
| Discord bot | Start debates, assign tasks, and receive DM briefings/alerts in Discord |
| `lsof` | Detect running dev servers per repository |

- On Windows, run inside WSL.
- `node-pty` ships prebuilt binaries for macOS and Linux (`x64`, `arm64`); other platforms require C++ build tools (`build-essential`, `python3`).

```bash
git clone https://github.com/clorose/lycao.git && cd lycao && pnpm install && pnpm add -g "link:$PWD"
```

</details>

## Web UI

### Briefing (`⌘K`)

The landing screen: your chats on the left, one conversation with the **Manager** on the right.

- **Left — Chats by project**: Projects get letters (`A`, `B`, …) and chats get numbers that run across all projects, so you can just say "chat 36". A number stays with its chat even when the order changes. Only current chats are listed and numbered; search by name, number, or letter (and full message text when Chat History is enabled). To list waiting chats too, choose `Include waiting` in **Settings → Chat List & Briefing**: you can then filter by **All · Current · Waiting**, and chats with no reply for over 24 hours fold under each project. Hide specific chats or projects via the eye icon, right-click menu, or Settings (**Exclude from Briefing**) to keep them out of Briefing, Summary, and Manager (restorable anytime). Clicking a chat opens it on the right, and closing it brings the Manager back (on mobile, you switch between the two). Move between chats with `J` / `K`.
- **Right — Manager**: Everything the AIs asked you appears one after another: questions, permission requests, and finished work to merge. Answer, **Allow**, **Deny**, or **Merge** on the spot, and your answer stays right below the question. Choosing **Write an answer** shows that AI's full last reply. When the Manager is on, its suggestion sits under the question.
- **One input box**: The line above it always says who receives your message, the Manager or the chat you picked.

### Batch Dispatch

Type numbered instructions to the Manager to address multiple chats at once:

```text
36/ commit the fix
4, 5/ run the test suite
B/ start a login page
```

- **Number routing**: A number goes to that chat, and a letter starts a new chat in that project (a git worktree if the folder is a git repository). It works at the start of a line or after whitespace (including inline `1/ commit 3/ run tests`). When placing an unnumbered instruction at the top, the first `number/` must start at the beginning of a line. Fractions like `2/3` are never mistaken for chat numbers, and an unknown number is reported instead of being sent somewhere else.
- **Follow-ups**: `7/ when done 8/ continue from there` hands work over once chat 7 finishes. Handed-over work is listed above the input box, where you can cancel it.
- **Safe confirmation**: Review who receives what before clicking **Send**. Messages to a busy AI are queued.
- **Auto-routing**: Unnumbered instructions placed at the top are routed by the model you set for splitting instructions, using conversation context, with reasons shown before sending. Ambiguous project names can be saved as aliases (`~/.lycao/aliases.json`).
- **Quick merge**: Typing `"merge"` or `"merge it"` (with or without a project number, e.g. `1/ merge`) merges a merge-ready worktree directly.
- **Drafting models**: Choose **Send as written** or pick one of the models you added in **Settings → AI & Models** to draft/polish replies using repo context. The hint line shows which company receives the chat. Risky generated replies (commit, merge, push, delete, deploy, billing, permissions) are always held for confirmation.

### Autonomous Manager

Enable automated follow-up from the **Autopilot** button at the top of the Manager. **Off by default.**

| Mode | Behavior |
| --- | --- |
| **Off** | No automatic calls |
| **Approve** | Drafts replies only; waits for your approval before sending |
| **Semi-Auto** | Sends routine follow-ups automatically; asks approval for decisions & risky actions |
| **Auto** | Runs autonomously until done, including commits & local merges; always blocks push, delete, deploy, billing, and secrets |

The consecutive auto-turn limit defaults to **3** (configurable **1–20**). Live manager activity (such as which chat it is reading or why it skipped) is always shown beside the Manager title and in the sidebar, with an initial check 3 seconds after enabling. Settings are stored in `~/.lycao/manager.json` (`0600`). You can edit how the manager decides under **Manager prompt** in its settings, and reset it to the default.

### Project Coach

Selecting a project opens its **Coach** first — an AI that sees every chat in that project so you don't have to open them one by one.

- **Status & handoffs**: Ask *"Where are we at?"* or chain work like *"When #1 finishes, have #2 continue from it."* Queued handoffs appear above the input box and can be canceled anytime.
- **Commit, merge & push**: Tell the Coach *"Commit, merge, and push anything uncommitted."* It delegates only to chats with remaining work, and lycao verifies the outcome directly via git rather than taking the AI's word for it. Unmerged chats are also listed above the input box without calling any AI.
- **Keep original folder on `main` & tidy uncommitted files**: The coach bar shows the original folder's branch (`M main`); if it is on another branch, click **Switch to main** to move the work into a new worktree and switch the original folder back. When `main` has uncommitted files, click **Tidy** to review, commit, discard (kept in Trash for 30 days), or move them to a new worktree — or ask the Coach to tidy them (`.env` and secret files are never committed).
- **Limitations**: The Coach is read-only (individual chats edit files), can only direct chats in its own project, and calls the AI only when you message it or a queued handoff finishes. Pick its model under **Settings → Project coach**.

### Summary

Click **Summary** in Briefing to preview which chats will be included and how much text will be read before calling any AI (supports **Select all**, with initial selection following your Briefing scope setting). Once confirmed, the model you set for summaries turns unread waiting replies (excluding archived and excluded items) and debate conclusions into one-line cards with optional draft replies. Clicking a draft fills the input box without auto-sending. **Settings → Model per Feature** and Manager settings let you pick from any signed-in AI and add the chosen model to **AI & Models** automatically.

### Projects, Chats & Dev Servers

<img src="docs/screenshots/en/project.png" alt="Project screen" width="100%">

- **Sidebar**: Briefing, **Active** (**Current** · **Waiting** · folds into **Gone quiet** after 24h; read replies stay in **Current** for 30 min), Open Sessions, Debates, Archived, History DB, Trash, Running Servers, Tags, Projects, and **Settings** (with search · **General** [Notifications · Updates], **Display** [Language · Theme · UI/Code/Editor/Terminal Fonts · Font Size · Card Styles], **Chat** [Cumulative Tokens · Scroll], **Chat List & Briefing** [Scope · Exclusions · Auto-Archive], **AI & Models** [Usage Rings · AI CLI Version Check & Updates · Idle Auto-Compact · Models], **Model per Feature**, **Skills** [Per-AI Skill Table · GitHub Install/Update via `gh`], **Git & Tests** [Commit Format · Run Tests through lycao · Block Direct AI Merge/Push · Clean Up Leftover Worktrees · Auto-Pull `main`], **Orca**, **Chat History**). Finished debates appear in **Debates**, and finished chats appear in each project screen.
- **Status cues**: A red dot and bold title mark unread replies, **Needs Permission**, and **Needs answer** (read chats turn gray); orange marks working; charcoal in light mode and a light color in dark mode mark merge-ready; **Background** marks chats where background commands or subagents are still running after a reply. Right-click **Mark as unread** to restore the red dot. Lists also show each chat's git branch (`M` when it is currently on `main`), commit ahead/behind badges (`↑N`, `main +N`, or `Conflict`), and full folder path on hover. Use the docked strip above the composer or `⋯ → Pull new commits` to inspect commits or conflicts and pull without calling any AI, or click **Hand to the AI** on conflict (configure global auto-pull in **Settings → Git & Tests**: `On`, `Off`, or `Per chat`).
- **Projects**: Project views are split into **Chats · Debates · Servers · Leftover worktrees** tabs (hidden when no leftover worktrees exist), with archived chats folded under **Archived** at the bottom of each tab. Add folders with `+` using `+ New folder` (creates a regular folder or Git repo, including on mobile) or `Choose in Finder` (macOS app), start chats via `+ New Chat`, open the original folder in Finder/file manager via the folder icon or right-click **Open folder**, or open/delete an idle worktree from **Leftover worktrees** (clean worktrees unused for 3+ days are auto-cleaned while keeping branches; toggleable in **Settings → Git & Tests**). Reorder projects with drag-and-drop (long-press on mobile) or `Alt+↑/↓`. Removing a project only hides it from lycao without deleting files.
- **Chat UX**:
  - **Group chats & cross-chat questions**: Use `New Channel → Group chat` (`+ Add model` adds AI chips one by one at the top with model & effort selection) or open **Participants** → `+ Add model` in a 1:1 chat to branch into a group chat while keeping the original chat untouched (AIs reply only when relevant or when called with `@`; read-only). In a 1:1 chat, ask another chat directly (e.g. *"Ask the UI copy chat about this"*) without interrupting its active work or modifying files.
  - **Chat tabs**: Clicking chats from the list opens them as tabs across the top right (showing AI logo, title, red dot for unread/approval, spinning orange ring while working, and hover preview of the full title and last reply). Tabs persist across restarts along with unsent drafts and can be reordered by dragging (long-press on mobile) or `Alt+←/→`; close with `×`, middle-click, or `⌘W` (`Ctrl+W`), while `×` at the top right or `Esc` clears the view without closing tabs. When an off-screen tab gets a new reply, a **`1 new`** pill appears at the end to jump straight to it (saved per device, and `J` / `K` reuses one tab).
  - **Open files from replies**: Clicking file links inside AI replies opens the file right in the chat pane (rendered Markdown, syntax-highlighted code with line numbers and highlighted target lines, images, and sandboxed HTML; restricted to the chat's folder and blocks `.env`/secret files). The composer stays active so you can reply while reading, and `‹ Chat`, Backspace/mouse back, or `Esc` returns to the conversation.
  - **Pick any model in New Channel**: Click an AI in `New Channel` to search all models from signed-in AIs and set the effort level before starting (`Default model` also displays the resolved model name; per participant in debates with **Remove this seat** when 3+; terminal sessions pick models inside the AI's own screen).
  - Pinned chats stay on top; rename any chat from `folder / title ✎` in the header (1:1, group, debates, Orca, and terminal chats; unnamed chats start with a temporary name and get named once by the AI); use the header `⋯` menu for color tags, pin, mark unread, delete, **Pull new commits**, **Review in Debate**, **Continue when another chat finishes**, and **Hand off to another chat when done**.
  - **Usage, Participants, Watching & Overload indicator**: The top token button opens **Usage** (per-conversation `Current` tokens plus 5-hour/weekly subscription usage rings for Claude, Codex, and Antigravity), while the participant button opens **Participants** (members, `+ Add model`, and watching chats). Turn on cumulative tokens in **Settings → Chat → Show cumulative tokens** (off by default, per device). When another chat is waiting for this chat to finish, an eye icon and AI avatar (**Watching**) appear on the participant button to jump straight to it. If a program launched by an AI plays sound (macOS) or sustains high CPU usage, an icon and notification appear at the end of the tab bar with one-click Stop.
  - Drag-select text to quote (`Add to chat`) and write replies between multiple quotes before sending at once; reply, copy (with **Copied** feedback), duration, and token counts appear with each message; markdown tables, links, blockquotes, horizontal rules, and nested lists render cleanly. Long chats load recent turns first and fetch earlier turns as you scroll up.
  - **Inline charts, diagrams, mockups & media**: HTML visuals, images, and audio/video (`mp3`, `m4a`, `wav`, `mp4`, `mov`, `webm`) created by a 1:1 channel AI (or an Orca chat AI) render or play right inside the reply. Click images to zoom in place; inline HTML is sandboxed so it cannot access the internet or control lycao. Off-screen videos and HTML release memory automatically, and videos resume from where you left off.
  - Change the model and effort level (Claude, Codex) mid-conversation from the button under the input, or hand a 1:1 channel to another AI, which receives a summary from your `Summary` model along with the latest exchange (every AI in Orca chats can be changed; in terminal sessions, only Claude).
  - Click the context ring to inspect per-category usage (Claude; used/remaining for other AIs), the **Rot index** (0–95 heuristic score & reasons for Claude and Codex), and **Continue in a new chat** to hand a summary from your `Summary` model plus the last exchange and full transcript path to a fresh AI while archiving the old chat (short chats up to 6,000 chars are passed as-is; if summarization fails, ~20 KB of recent messages are passed instead). 1:1 channels over 200k tokens (or half of smaller context windows) auto-compact when idle: after 54 minutes for Claude, 24 minutes for Codex and Antigravity (toggleable per AI in **Settings → AI & Models**).
  - Multiple instances of the same AI in one project get distinct **Icon border colors** (4 colors; customizable via right-click).
  - **Fonts, notifications, scroll & card styles**: Configure per-device **UI / Code / Editor / Terminal fonts & font size** (defaults to system font) and **Action card / Commit-Merge-Push styles** (`Timeline` or `Rail`, cross-selectable) under **Settings → Display**, **Notify me of new replies** (off by default; works even when the Mac app window is closed) under **Settings → General**, and **After sending** (`Jump to latest` or `Stay in place`) under **Settings → Chat**.
- **Dev Servers**: Auto-detects running servers per repo and draws each server and its ports as a connected tree (prioritizing running servers, labeling and grouping multi-port servers), supports start/stop/restart/inline rename from the list, `.sh` script registration via `+ Add server`, log inspection, **Ask AI with this log**, and custom server labels (`package.json` `"lycao": { "servers": { "dev": "Admin" } }`).
- **Tags & Archive**: Right-click (long-press on mobile) for 6 color tags or gray Archive. Read chats with no reply for over 2 days auto-archive (configurable in **Settings → Chat List & Briefing**; unread replies never auto-archive).

<details>
<summary>Shortcuts, image attachments, trash & release notes</summary>

- **Shortcuts**: `⌘K` Briefing, `⌘,` (`Ctrl+,` on Windows/Linux) Settings, `⌘W` (`Ctrl+W`) Close tab, `⌘R` / `F5` Reload Mac app, `/` Search, `J` / `K` Navigate, `Esc` Close or stop an active AI reply.
- **Image attachments**: Attach images (`png`, `jpg`, `gif`, `webp`, `heic`) via the `+` button (including mobile), paste, or drag-and-drop to preview thumbnails and save under `~/.lycao/uploads/`. Photos over 10 MB and HEIC files are automatically resized and converted.
- **Trash**: Right-click **Delete** and discarded uncommitted files move to Trash (`~/.lycao/.trash/`, auto-purged after 30 days) with restore and permanent delete.
- **Release notes**: Click the version badge next to `lycao` to browse paginated per-version Release Notes (`notes/<lang>.md`) inside the app.

</details>

## Terminal Sessions & Queue

Run `lycao claude` instead of `claude` (same for `codex`, `agy`, `opencode`) to use your terminal normally while viewing and replying from the web UI.

```bash
lycao claude --resume
lycao run <command>   # wrap any CLI command
lycao ls              # list running sessions
lycao attach [ID]     # reattach to a detached session
```

Detach with `Ctrl+]` while the background daemon keeps sessions alive (auto-exits after 10 minutes with no open sessions).

| Source | Web Reply | Requirement |
| --- | --- | --- |
| `lycao claude` / Web Terminal Session | Yes | None |
| tmux pane | Yes | `tmux` |
| Orca chat & terminal | Yes | Orca |
| macOS iTerm2 / Terminal.app Claude Code | Yes (one-time Automation prompt) | None |
| Other terminal Claude Code | Read-only | None |
| SSH remote Claude Code | Read-only | `~/.lycao/hosts.json` |
| Paired device lycao session | Yes (if replyable on remote) | Tailscale, lycao on both |

- **Chain chats from the `⋯` menu**: Use **Continue when another chat finishes** or **Hand off to another chat when done** in the header `⋯` menu to pick a chat and an optional follow-up task (leave blank to pass only the last reply; starts immediately if the other chat is already finished). Pending handoffs appear above the input box with an `×` to cancel, and the AI stays idle while waiting while the lycao server checks every 3 seconds (debates can only hand off; merge-ready changes merge automatically before handoff; paired-device 1:1 channels cannot be picked).
- **Continue in lycao**: Move an open Orca or terminal chat into a 1:1 channel via **`⋯ → Continue in lycao`** (or **Bring over a chat from Orca or a terminal** at the bottom of the new channel screen for closed Claude/Codex chats). Importing Claude or Codex into the same AI resumes its original session; other transfers (such as Antigravity chats) pass a summary from your `Summary` model along with the latest exchange and full transcript path (short chats ≤6,000 chars are passed as-is). On git repos, uncommitted changes are copied into a lycao worktree without touching the original folder; non-git folders stay in place. The original chat stays untouched (marked `Moved to lycao` in the list), and busy or remote-device chats cannot be brought over.
- **Stop a reply**: While an AI is replying, click the **Stop** button next to Send to interrupt just the current reply while keeping the conversation open (not supported for Claude launched in Terminal.app or SSH sessions; Orca chats require enabling **Settings → Orca**).
- **Queue**: Messages sent while an AI is busy stack with group numbers (`1, 1, 2`) and configurable delivery timing (`Between steps`, `When done`, `Send now`). Stopping a reply also pauses queued items until you click **Send now** or send a new message. 1:1 channels share the same queue (`Between steps` is supported on Claude and Codex).

## Debates

<img src="docs/screenshots/en/debate.png" alt="Debate screen" width="100%">

Multiple AI participants take turns discussing a topic until consensus. Debate participants have read-only access to the workspace.

```bash
lycao "Redis vs Memcached for session storage"
lycao "Socket auth design review" --cwd ~/code/my-app --first codex
lycao "Topic" --with claude:opus,claude:sonnet,codex --max-rounds 4
lycao "Topic" --with claude:opus@high,codex:@low   # effort level after @
lycao "Topic" --chair claude:opus --lang en
lycao "Topic" --style redteam --files src/pay.ts,src/refund.ts
lycao --room <ID> "What about cache invalidation?"
```

- **Chair Mode (web default)**: A dedicated Chair picks the next speaker, warns on off-topic loops, decides when to conclude, and summarizes agreements, rationale, disagreements, and next owner.
- **Vote Mode**: Without a Chair, participants append `{"proposal": "...", "vote": "..."}` until unanimous agreement.
- **Styles & Roles**: `Plain Debate`, `Debate with roles`, `Red Team` (1 defender vs blind attackers), `Code Review` (1 defender vs blind reviewers), and `Ideas` (diverge then converge). Optional copied-file workspace lets AIs propose edits safely until you click **Take Files**.
- **Conclusion → Doc → Chat**: Click **Write up** to write `docs/debate/<date>-<title>.md`, then **Work from this doc** to open a worktree chat.

## Chats (1:1 Channels)

Work with a single AI directly on your repository (`New Channel → Chat` or `lycao "..." --solo`).

- On git repos, each chat runs in an isolated two-word branch worktree under `~/.lycao/worktrees/<project>/<branch>` such as `amber-otter` (including uncommitted changes) so your main working tree stays untouched until **Merge**. When a unit of work finishes, the AI asks to merge below its reply; review or edit the commit message, included files, and per-file inline diffs in the merge dialog, or use **Undo changes** to revert. If merging hits a conflict, lycao posts the conflicting files directly to the chat and resumes the merge once the AI resolves them. Asking a chat or Coach to push lets lycao push directly and log the result, while attempts by an AI to git-merge or push the default branch directly are automatically blocked (on Codex and Antigravity, this only blocks commands that request approval through lycao; toggleable in **Settings → Git & Tests**, alongside **Commit format** and **Run tests through lycao**). Commit, merge, and push results appear as a timeline (or rail) showing the pushed commit title, dots filling in while pushing, and a direct link to open it on GitHub, GitLab, or Bitbucket. Chats stay open after merging, and you keep working in the same worktree.
- Claude, Codex, and Antigravity stay running for 30 minutes after a reply (with no time cap on running tasks). Changing the model, effort, or permissions is sent to the running AI as a signal, so nothing is added to the conversation (Claude applies changes mid-reply, Antigravity and Codex apply them from the next reply, and switching to **Auto-approve** takes effect immediately mid-turn on all three).
- While they work, the channel shows progress in a single compact line and folds it into **Steps: N** above the finished reply (web only, never posted to Discord). Thinking summaries are supported on Claude, some Codex models, GLM, OpenCode, and Antigravity. Antigravity chats opened in Orca also show what the AI is currently doing: thinking, files read and edited, commands run, task list (`2/5`), and message timestamps.
- **Slash commands, questions & background tasks**: Type `/` in the input box for AI-specific commands (`/clear` works on every AI; Codex also supports `/compact`, `/review`, and skills). Running `/clear` empties the chat while keeping the earlier conversation in a separate file that you can view or delete in **History DB** in the sidebar (cumulative tokens stay as they are). Interactive multiple-choice questions work on Claude, Codex, and Antigravity. On Claude, **Plan first** proposes a plan before editing, and running subagents and background commands appear above the composer with individual **Stop** buttons.
- **Chain chats together**: Tell a 1:1 channel *"When the model room finishes, pull it into the game"* or *"When you finish, tell the game room to continue"*, or use **Continue when another chat finishes** / **Hand off to another chat when done** in the header `⋯` menu. Waiting continues until the goal is achieved (pauses without completing if the other chat stops to ask a question), and auto-merges before handing over if the previous chat marked its work ready to merge.
- Pick permissions with the shield button at the bottom left of the input: **Read only**, **Plan first** (Claude), **Ask first**, **Allow edits** (default), **Auto-approve**, or **Full access**. When the AI asks for permission, the channel shows what it wants to do along with why it is asking (auto-approve holds are automatically tagged with 8 risk categories while keeping the AI's raw reason collapsible), and waits for **Allow** or **Deny** (`!allow` and `!deny` on Discord). OpenCode and GLM don't block writes outside the working folder, so they offer only **Read only** and **Full access** (default). Orca chats and terminal sessions only show their current permissions (Orca restricts permission changes to its own app).

## History DB (Optional)

Off by default. Turn on **Enable Archive** in the sidebar (`History DB`) to archive both Claude Code and lycao chat prompts and AI replies into `~/.lycao/archive.db` (SQLite, **Node 22.13+**) every minute so old conversations survive retention cleanup and become full-text searchable (including `/clear` past chats) from top-left search. Deletions disappear from the list immediately while file cleanup runs in the background.

## Use from Other Devices

Use [Tailscale](https://tailscale.com) to expose port 4747 privately to your own devices:

```bash
tailscale serve --bg 4747
```

- Only `localhost`, `127.0.0.1`, and `*.ts.net` hosts are accepted (`DUGOUT_HOSTS` for custom hosts). Never expose with `0.0.0.0` or `tailscale funnel`.
- Pair two lycao instances across machines (listens on port `4748` only when enabled; when both machines run lycao (or duggle v0.7), you can also open and chat in paired 1:1 channels, send images, and approve/deny permissions — debates, deletion, and permission changes stay on the host machine):

```bash
lycao pair                         # on the machine hosting sessions
lycao join <pair-code> --name win  # on the viewing machine
lycao peers                        # check connected peers
```

## Discord

Run a personal Discord bot on your own machine (**Node 22+** required for built-in `WebSocket`). It only responds to your messages.

<details>
<summary>One-time setup</summary>

1. Create a New Application in the [Discord Developer Portal](https://discord.com/developers/applications).
2. In the **Bot** tab, enable **Message Content Intent** and copy the bot token.
3. Run `lycao-discord --setup` (`pnpm discord:setup` from source) to save the token to `~/.lycao/.discord/config.json` (`0600`).
4. Invite the bot to a private server with only yourself using the printed invite link (anyone who can read the channel can see AI replies containing code).
5. Create channels matching your project folder names (`#my-app` → `~/code/my_app`). Use `#debate` for debates without a working folder.

</details>

Start the bot with `lycao-discord` (`pnpm discord` from source).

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
- Release notes: [`notes/en.md`](notes/en.md)
- Adding or improving translations (`ko`, `en`, `ja`, `zh-CN`, or new languages): [`locales/README.md`](locales/README.md)

## Trademarks

Claude, Codex, OpenAI, Antigravity, GLM, Z.ai, OpenCode, and Cursor names and logos are trademarks of their respective owners. lycao uses them only to show which AI is which, and is not affiliated with or endorsed by these companies.
