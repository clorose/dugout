# Release Notes

## [0.1.4] - 2026-12-31

### Added
- Hot code updates without quitting the app: macOS app updates now download only the lycao code bundle (~1.6 MB) instead of the full app (~46 MB) and refresh in place without interrupting active chats or terminals — you can even trigger it from mobile (versions with native app changes still use full updates; applies to updates after installing 0.1.4)
- AI CLI version check & updates: View installed versions of Claude, Codex, Antigravity, and OpenCode under Settings → `AI & Models` and update them individually or all at once via Homebrew or each CLI's built-in updater (waits for active chats to finish; per-AI auto-update toggle supported, off by default)
- Skills management: Manage installed skills in an AI toggle table under Settings → `Skills`, and preview files and scripts from a GitHub URL before installing, updating, or deleting (skills in shared folders read by multiple AIs cannot be toggled per AI; requires GitHub CLI `gh`; removed or replaced skills are backed up to `~/.lycao/skills-deleted`)
- Full-text conversation search: Top-left search now finds message content across active chats, `/clear` past chats, and archived Claude Code chats in one place, jumping straight to the matching message (available when Chat History is enabled)
- Settings search: Filter settings across all tabs from the search bar at the top of Settings
- Create new folders in the Working Folder dialog: Use `+ New folder` at the top of the folder list to create and select a regular folder or Git repository right away (works on mobile; macOS app also supports `Choose in Finder`)
- Commit format setting: Choose `None`, `File`, or `Custom` under Settings → `Git & Tests` to apply a unified commit format across all chats and lycao (takes priority over repo conventions; file edits apply immediately)
- Run tests through lycao: Enable under Settings → `Git & Tests` to guide chat AIs to delegate test runs to lycao so only change-related tests run and concise results are returned, saving tokens (off by default)
- Global auto-pull for `main`: Choose `On`, `Off`, or `Per chat` (default) for `Pull main automatically when I send a message` under Settings → `Git & Tests`
- Auto-clean leftover worktrees: Automatically removes worktree folders that have no open chat, have been idle for 3+ days, and have no uncommitted changes or unmerged commits (branches are kept; on by default under Settings → `Git & Tests`)
- Automatic merge conflict resolution: When clicking `Merge` hits a conflict, lycao automatically posts the conflicting files and a resolution request to the chat and resumes the merge once the AI resolves it
- Exclude from Briefing & Summary `Select all`: Hide specific chats or projects from Briefing, Summary, and Manager via the eye icon, right-click menu, or Settings, and restore them anytime; added `Select all` in Summary
- Inline audio & video playback in chat: Play `mp3`, `m4a`, `wav`, `mp4`, `mov`, and `webm` files referenced in AI replies directly inside the message (including files from earlier replies if still on disk)
- Sound & CPU overload indicator: When a program started by an AI plays audio (macOS) or sustains high CPU usage, an indicator appears at the end of the tab bar with one-click Stop and notifications
- Idle auto-compact for Codex & Antigravity: 1:1 chats over 200k tokens (or half of smaller context windows) automatically compact after 24 minutes of inactivity (54 minutes for Claude), and manual `/compact` displays pre-compact size and completion status
- Server restart & `.sh` script support: Added a `Restart` button in server details and support for registering and running `.sh` shell scripts from `+ Add server`

### Changed
- Reorganized Settings tabs: Split `Display` into `General`, `Display`, `Chat`, `Chat List & Briefing`, and `Git & Tests`, and renamed `My Models` to `AI & Models` with collapsible per-AI panels grouping usage, CLI version, auto-compact, and models (idle auto-compact can now be toggled per AI)
- Paginated multi-language release notes: Release notes now display one version per page in your selected language with previous/next controls and a version picker, hiding unreleased items
- Redesigned Project Servers screen: Displays servers and ports with connecting lines, prioritizes running servers, supports inline open, restart, and renaming, labels multi-port roles, and groups multi-port scripts under a single entry
- Automatic block on direct AI git merges & pushes: Attempts by chat AIs to merge into or push the default branch directly via git are automatically rejected with guidance to use lycao instead (aborts the task after 3 repeated attempts; on Codex and Antigravity, this only blocks commands that request approval through lycao; toggleable in Settings → `Git & Tests`)
- Cleaner worktree & data paths: New chat worktrees now use `~/.lycao/worktrees/<project>/<branch>` (idle chats migrate automatically), the project `Worktrees` tab is renamed to `Leftover worktrees`, and legacy `~/.duggle` / `~/.dugout` folders automatically migrate to `~/.lycao` on first run (leaving a symlink behind)
- Faster SQLite Chat History: Now supports SQLite from Node 22.13+ and archives lycao chats too when enabled; deletions disappear from the list immediately while file cleanup runs in the background (new PostgreSQL setup is deferred for now while existing connections continue working)
- Improved `main` commit pull UI: Replaced `↓N` in chat lists with calm `main +N` / `Conflict` badges and added a docked strip above the composer to inspect commits or conflicts, pull directly, or click `Hand to the AI`
- Briefing scope & faster long-chat loading: Choose `Current only` or `Include waiting` under Settings → `Chat List & Briefing` (also synced with Summary defaults). Long chats load recent turns first and fetch older turns on scroll, while off-screen videos and HTML automatically release memory
- Immediate update handoff for idle chats: After updating lycao, existing idle chats restart onto the new version automatically while preserving conversation context (busy chats update once finished)

### Fixed
- Fixed 4-second delays on initial chat list loading and refreshes when a paired device or configured SSH host is offline
- Unified update progress wording, refined mobile modal button alignment, added a 60-second server restart timeout, and polished localized UI copy
