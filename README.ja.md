<img src="ui/logo.svg" alt="duggle" height="64">

# duggle

[English](README.md) | [한국어](README.ko.md) | **日本語** | [简体中文](README.zh-CN.md)

複数プロジェクトで稼働するコーディングAI（Claude Code、Codex、Antigravity、OpenCodeなど）を1つの画面に集約し、返信・指示・監視を行うツールです。

- **ハドル（Huddle）**: 返信待ちの会話、マージ待ちワークツリー、作業中セッション、稼働中開発サーバーをプロジェクト別に一覧表示します。
- **一括指示 & 自律監督**: 下部固定の指示バーから複数プロジェクトへまとめて指示を送り、4段階の監督モード（`オフ · 承認 · 半自動 · 自動`）で反復返信を任せられます。
- **マルチAIディベート & 1:1タスク**: 議長・役割分担付きのディベートを実行でき、1:1コード修正はgitワークツリーで安全に隔離してマージします。
- **どこからでもアクセス**: Web UI（`localhost:4747`）、Tailscaleリモート接続、個人用Discordボットに対応しています。

<img src="docs/screenshots/huddle.png" alt="ハドル画面" width="100%">

## クイックスタート

macOS または Linux（WSL含む）の **Node 20以上** が必要です。使用するAI CLIは事前にインストール・ログインしておきます（ディベートのデフォルト参加者は `claude` と `codex`、自動振り分け・ブリーフィングには `claude` を使用）。

```bash
npm i -g duggle      # duggle, duggle-ui, duggle-discord コマンドをインストール
duggle               # バックグラウンドサーバーを起動し http://localhost:4747 を開く
```

- 更新: `npm update -g duggle`
- フォアグラウンドログ確認: `duggle-ui`（バックグラウンドログは `~/.duggle/ui.log`）
- データ保存先: `~/.duggle/`（旧 `~/.dugout/` のみ存在する場合は自動継承、`DUGGLE_ROOT=パス` で変更可能）
- セキュリティ既定値: ログイン機能がないため `localhost` のみにバインドされます。外部アクセスは [他デバイスからの利用](#他デバイスからの利用) を参照してください。

## 主な機能

### ハドル（`⌘K`）と一括指示
- **左ペイン（プロジェクト状況）**: プロジェクトごとに番号を振り、質問・返信待ち・マージ待ち・作業中・開発サーバーポートを表示します。フィルタ・検索にも対応。
- **右ペイン（自律監督パネル）**: `オフ · 承認 · 半自動 · 自動` をワンクリックで切り替え、承認待ちの下書きや処理履歴を確認できます（既定はオフ、連続自律上限は既定3回・最大20回、設定は `~/.duggle/manager.json`）。
- **下部固定指示バー**: `1/ コミットして 3/ テスト実行` のように番号付きで複数プロジェクトへ同時指示できます。番号なし指示は先頭に書くとClaude Haikuが宛先を自動判定します。

### プロジェクト · チャット · 開発サーバー

<img src="docs/screenshots/project.png" alt="プロジェクト画面" width="100%">

- サイドバー下部で **言語**（`自動 · 한국어 · English · 日本語 · 简体中文`）と **テーマ**（`システム · ライト · ダーク`）を切り替えられます。
- チャットのピン留め、テキスト選択引用（`チャットに追加`）、モデル選択・コンテキスト残量リング・トークン数表示、4色のAIアイコンバリエーション、開発サーバーの起動・停止・ログ連携に対応しています。

### ターミナルセッション連携 & キュー
- `claude` の代わりに `duggle claude` で起動すると、普段通りターミナルで使いながらWeb UIからも閲覧・返信できます（`codex`, `agy`, `opencode` 同様、`Ctrl+]` でデタッチ）。
- tmux、Orca、macOS iTerm2/Terminal.app、SSHリモート、ペアリング済み別端末のセッションも統合表示します。
- 作業中に送ったメッセージは番号付きキューに積み上がり、`区切りで` / `完了後` / `今すぐ送信` で制御できます。

### ディベート & 1:1タスク

<img src="docs/screenshots/debate.png" alt="ディベート画面" width="100%">

```bash
duggle "セッション保存先はRedisとMemcachedのどちらが良いか"
duggle "認証設計レビュー" --cwd ~/code/my-app --chair claude:opus
duggle "修正して" --solo --cwd ~/code/my-app
```

- **議長モード（Web既定）**: 議長が次の発言者指名・論点逸脱警告・終了判定・最終結論まとめを行います。
- **スタイル**: `通常ディベート`、`レッドチーム`、`コードレビュー`、`アイデア`。結論からドキュメント生成（`docs/debate/`）および1:1ワークツリー作業へそのまま接続できます。
- **1:1タスク**: gitリポジトリでは `task/<ID>` ワークツリーを分離して編集し、マージ承認まで元フォルダを安全に保ちます。

## 他デバイスからの利用 & Discord

```bash
tailscale serve --bg 4747          # Tailscale経由でスマホ・別PCから安全にアクセス
duggle pair / duggle join <コード>  # 別端末のduggleセッションを統合表示
duggle-discord --setup             # 個人用Discordボット初期設定（!コマンド & /スラッシュ対応）
```

## 対応参加者

| 名前 | コマンド | メモ |
| --- | --- | --- |
| claude | `claude -p` | |
| codex | `codex exec` | ディベート時は read-only サンドボックス |
| glm | `opencode run` | Z.ai コーディングプラン最新 GLM |
| agy | `agy -p` | Antigravity（ディベート時は plan モード） |
| opencode | `opencode run` | OpenCode デフォルトモデル |
| cursor | `cursor-agent -p` | 実呼び出し未検証 |

## 開発・翻訳への貢献

```bash
pnpm test        # ユニットテスト
pnpm test:e2e    # Web UI E2Eテスト (Playwright)
```

- アーキテクチャ: `ARCHITECTURE.md` / 更新履歴: `CHANGELOG.md`
- 多言語翻訳の追加・修正PRガイド: [`locales/README.md`](locales/README.md)
