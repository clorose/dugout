<img src="ui/logo.svg" alt="duggle" height="64">

# duggle

[English](README.md) | [한국어](README.ko.md) | **日本語** | [简体中文](README.zh-CN.md)

複数プロジェクトで稼働するコーディングAI（Claude Code、Codex、Antigravity、OpenCodeなど）を1つの画面に集約し、監視・返信・指示を行う統合ワークスペースです。

- **ハドル（Huddle）**: 返信待ちの会話、マージ待ちワークツリー、作業中セッション、稼働中の開発サーバーをプロジェクト別に一覧表示します。
- **一括指示 & 自律監督**: 下部固定の指示バーから複数プロジェクトへまとめて指示を送り、4段階の監督モード（`オフ · 承認 · 半自動 · 自動`）で定型返信を任せられます。
- **マルチAIディベート & 1:1タスク**: 議長・役割分担付きのディベートを実行でき、1:1コード修正はgitワークツリーで安全に隔離してマージします。
- **どこからでもアクセス**: ローカルWeb UI（`localhost:4747`）、Tailscaleリモート接続、端末間ペアリング、個人用Discordボットに対応しています。

<img src="docs/screenshots/ja/huddle.png" alt="ハドル画面" width="100%">

## クイックスタート

macOS または Linux（WSL含む）の **Node 20以上** が必要です（Discordボットは **Node 22以上**、組み込みSQLiteの会話履歴DBは **Node 24以上**）。使用するAI CLIは事前にインストール・ログインしておきます（ディベートのデフォルト参加者は `claude` と `codex`、自動振り分け・ブリーフィングには `claude` を使用します）。

```bash
npm i -g duggle      # duggle, duggle-ui, duggle-discord コマンドをインストール
duggle               # バックグラウンドサーバーを起動し http://localhost:4747 を開く
```

- **更新**: `npm update -g duggle`
- **フォアグラウンドログ確認**: `duggle-ui`（バックグラウンドログは `~/.duggle/ui.log`）
- **データ保存先**: `~/.duggle/`（旧 `~/.dugout/` のみ存在する場合は自動継承、`DUGGLE_ROOT=<パス>` で変更可能）
- **CLI言語**: Web UIで選んだ言語を引き継ぎます。シェルから直接指定する場合は `DUGGLE_LANG=ja`（`ko`, `en`, `ja`, `zh-CN`）を設定します（未設定時の既定は韓国語）。
- **プロジェクトフォルダの登録**: プロジェクトをまとめたフォルダを一度登録します。Webの作業フォルダ画面で［フォルダを登録］を押すか、`~/.duggle/.env` に `DUGGLE_PROJECTS=~/code,~/work` と書きます。その中のプロジェクトは自動で見つけ、登録していない場所は見ません。
- **セキュリティ既定値**: ログイン機能がないため `localhost` のみにバインドされます。外部アクセスは [他デバイスからの利用](#他デバイスからの利用) を参照してください。

<details>
<summary>オプション連携ツール・ソースからのインストール</summary>

| ツール | できること |
| --- | --- |
| `tmux` | tmuxペイン内で実行中のAIセッションの閲覧・返信 |
| Orca | Orcaチャット・ターミナルセッションの閲覧・返信（`DUGOUT_ORCA` でパス指定可能） |
| Tailscale | スマホや別PCから安全にWeb UIへアクセス |
| Discordボット | Discordからディベート・タスク指示、DMブリーフィング・通知受信 |
| `lsof` | リポジトリ別の稼働中開発サーバーを検出 |

- WindowsではWSL内で実行してください。
- `node-pty` はmacOS・Linux（`x64`, `arm64`）向け事前ビルドを利用します。その他の環境ではC++ビルドツール（`build-essential`, `python3`）が必要です。

```bash
git clone https://github.com/clorose/dugout.git && cd dugout && pnpm install && pnpm add -g "link:$PWD"
```

</details>

## Web UI

### ハドル（`⌘K`）

起動時に最初に開くメイン画面です。通常の3カラム一覧（サイドバー · 一覧 · 会話）とは異なり、**プロジェクト状況と指示に集中する2カラム + 下部固定指示バー**の構成になっています。

- **左ペイン — プロジェクト状況**: プロジェクトごとに番号を振り、質問・返信待ち・マージ待ち・作業中・開発サーバーポートを表示します。フィルタ・検索にも対応。
- **右ペイン — 自律監督パネル**: 監督モードをワンクリックで切り替え、承認待ちの下書きや処理履歴を確認できます。
- **下部 — 固定指示バー**: 常に画面下に固定されており、どのプロジェクトにもすぐ指示を送れます。

### 一括指示（バッチディスパッチ）

下部指示バーに番号を付けて、複数プロジェクトへ同時に指示を送れます。

```text
1/ 修正をコミットして
3/ テストを実行して
```

- **番号による振り分け**: 行頭または空白後の `番号/`（`1/ コミット 3/ テスト` のような1行入力も可）で宛先を分割します。先頭に番号なしの指示を置く場合、最初の `番号/` は行頭に書く必要があります。`2/3` のような分数は誤認しません。
- **確認後の送信**: 送信前に宛先セッション・ルームを確認できます。作業中ならキューに入り、未起動なら新規ワークツリータスクを開きます。
- **自動振り分け**: 番号なしの指示を先頭に書くと、Claude Haikuが会話文脈から宛先と理由を提案します。曖昧な名称はエイリアス（`~/.duggle/aliases.json`）として保存できます。
- **即マージ**: `"マージして"` や `"merge"`（番号付き `1/ マージして` も可）を入力すると、マージ待ちワークツリーをそのままマージできます。
- **下書きモデル**: **そのまま送信**のほか、モデル（`Sonnet`, `Opus`, `Fable`, `Haiku`, `Codex`）を選んでリポジトリ文脈に沿った返信を作成できます。コミット・マージ・プッシュ・削除・デプロイ・課金・権限変更を含む返信は必ず確認待ちになります。

### 自律監督（Autonomous Manager）

ハドル右パネルで定型返信の自動進行を有効にできます。既定値は **オフ** です。

| モード | 動作 |
| --- | --- |
| **オフ** | 自動介入しない |
| **承認** | 返信下書きのみ作成し、承認後に送信 |
| **半自動** | 定型フォローアップは自動送信、判断や危険操作のみ承認待ち |
| **自動** | 完了まで自律進行（コミット・ローカルマージ含む）。プッシュ・削除・デプロイ・課金・機密情報は常にブロック |

連続自律ターンの上限は既定 **3回**（**1〜20回**で設定可能）、設定は `~/.duggle/manager.json`（`0600`）に保存されます。監督の判断基準は設定の**監督プロンプト**で編集でき、既定値に戻せます。

### ブリーフィング

ハドルの **ブリーフィング** を押すと、Claude Haikuが未読の返信待ち会話とディベート結論を1行カードに要約し、返信下書きを提案します。下書きをクリックすると入力欄に入るだけで自動送信はされません。ボタンを押さない限りAIは呼び出されません。

### プロジェクト · チャット · 開発サーバー

<img src="docs/screenshots/ja/project.png" alt="プロジェクト画面" width="100%">

- **サイドバー**: 返信待ち、作業中、開いているセッション、ディベート、最近、アーカイブ、会話履歴DB、ゴミ箱、稼働中サーバー、タグ、プロジェクト、言語（`自動 · 한국어 · English · 日本語 · 简体中文`）、テーマ（`システム · ライト · ダーク`）。
- **プロジェクト管理**: `+` でフォルダ追加、`+ 新規チャット` で即開始、ドラッグまたは `Alt+↑/↓` で並び替え。削除してもローカルファイルは消えません。
- **チャット機能**: ピン留め、テキスト選択引用（`チャットに追加`）、モデル切替・コンテキスト残量リング・累計トークン表示、同一AIを識別する4色アイコンバリエーション、`ディベートでレビュー` / `作業に切り替え` に対応。
- **開発サーバー**: リポジトリ別に稼働中サーバーを自動検出し、起動・停止・ログ確認・**このログでAIに依頼**・カスタムラベル（`package.json` の `"duggle": { "servers": { "dev": "管理画面" } }`）をサポートします。
- **タグ & アーカイブ**: 右クリック（モバイルは長押し）で6色タグまたはアーカイブ。2日以上未返信のチャットは自動アーカイブされます。

<details>
<summary>ショートカット・画像貼り付け・ゴミ箱・リリースノート</summary>

- **ショートカット**: `⌘K` ハドル、`/` 検索、`J` / `K` 移動、`Esc` 閉じる。
- **画像貼り付け**: `png`, `jpg`, `gif`, `webp`（最大10 MB）を貼り付け・ドロップすると `~/.duggle/uploads/` に保存されます。
- **ゴミ箱**: 右クリックの **削除** でゴミ箱（`~/.duggle/.trash/`、30日後に自動削除）へ移動し、復元・完全削除が可能です。
- **リリースノート**: `duggle` 横のバージョンバッジからアプリ内で `CHANGELOG.md` を閲覧できます。

</details>

## ターミナルセッション連携 & キュー

`claude` の代わりに `duggle claude` で起動すると、普段通りターミナルで使いながらWeb UIからも閲覧・返信できます（`codex`, `agy`, `opencode` も同様）。

```bash
duggle claude --resume
duggle run <コマンド>   # 任意のCLIコマンドをラップ
duggle ls               # 実行中セッション一覧
duggle attach [ID]      # デタッチ済みセッションに再接続
```

`Ctrl+]` でデタッチしてもバックグラウンドデーモンがセッションを維持します（開いているセッションがない状態が10分続くと自動終了）。

| セッション元 | Web返信 | 必要なもの |
| --- | --- | --- |
| `duggle claude` / Webターミナルセッション | 可能 | なし |
| tmuxペイン | 可能 | `tmux` |
| Orcaチャット・ターミナル | 可能 | Orca |
| macOS iTerm2 / Terminal.app の Claude Code | 可能（初回のみ自動化許可） | なし |
| その他ターミナルの Claude Code | 閲覧のみ | なし |
| SSHリモート機の Claude Code | 閲覧のみ | `~/.duggle/hosts.json` |
| ペアリング済み別端末の duggle セッション | リモート側が返信可能なら可能 | Tailscale、両端末にduggle |

- **見守り（Watch）**: 別セッションの完了時に最終返信を自動で引き継げます。
- **キュー**: AI作業中に送ったメッセージはグループ番号付き（`1, 1, 2`）で積み上がり、`区切りで` / `完了後` / `今すぐ送信` を選べます。

## ディベート

<img src="docs/screenshots/ja/debate.png" alt="ディベート画面" width="100%">

複数AIが順番に議論し合意を形成します。ディベート中はワークスペースの読み取り専用です。

```bash
duggle "セッション保存先はRedisとMemcachedのどちらが良いか"
duggle "認証設計レビュー" --cwd ~/code/my-app --first codex
duggle "トピック" --with claude:opus,claude:sonnet,codex --max-rounds 4
duggle "トピック" --chair claude:opus --lang en
duggle "トピック" --style redteam --files src/pay.ts,src/refund.ts
duggle --room <ID> "キャッシュ失効はどうする？"
```

- **議長モード（Web既定）**: 議長が次の発言者指名・論点逸脱警告・終了判定・最終結論（合意・根拠・異論・担当）まとめを担当します。
- **投票モード**: 議長なしの場合、全員賛成まで `{"proposal": "...", "vote": "..."}` で合意形成します。
- **スタイル**: `通常ディベート`、`役割を分けてディベート`、`レッドチーム`（防御1名 vs ブラインド攻撃）、`コードレビュー`（弁護1名 vs ブラインドレビュー）、`アイデア`（発散→収束）。コピー済みファイル空間で安全に修正案を作り、**取り込む**で反映できます。
- **結論 → ドキュメント → 作業**: **まとめる**で `docs/debate/<日付>-<タイトル>.md` を出力し、**この文書で作業**から1:1ワークツリー作業を開けます。

## 1:1 作業

1つのAIと直接リポジトリを編集します（`新規チャンネル → 1:1 作業` または `duggle "..." --solo`）。

- gitリポジトリでは `task/<room-id>` ワークツリーを分離して作成し（未コミット変更も含む）、**マージ**を押すまで元の作業ツリーを安全に保ちます。

## 会話履歴DB（オプション）

既定はオフです。サイドバーの `会話履歴DB` で **保存をオン** を有効にすると、Claude Codeのユーザー指示とAI返信を1分ごとに `~/.duggle/archive.db`（SQLite、**Node 24以上**）または PostgreSQL（`pnpm add pg`）へ保存し、古い会話の消滅を防ぎます。

## 他デバイスからの利用

[Tailscale](https://tailscale.com) でポート `4747` を自分の端末だけに安全に公開できます。

```bash
tailscale serve --bg 4747
```

- `localhost`、`127.0.0.1`、`*.ts.net` のみ許可されます（追加ホストは `DUGOUT_HOSTS`）。ログイン機能がないため `0.0.0.0` や `tailscale funnel` で公開しないでください。
- 複数端末の duggle 同士をペアリングできます（有効時のみポート `4748` で待受）：

```bash
duggle pair                            # セッション側の端末
duggle join <ペアリングコード> --name win # 閲覧側の端末
duggle peers                           # 接続状況の確認
```

## Discord

自分のPCで動かす個人用Discordボットです（組み込み `WebSocket` を使用するため **Node 22以上** が必要）。自分のメッセージのみ処理します。

<details>
<summary>初期設定（初回のみ）</summary>

1. [Discord Developer Portal](https://discord.com/developers/applications) で New Application を作成します。
2. **Bot** メニューで **Message Content Intent** を有効にし、トークンをコピーします。
3. `duggle-discord --setup`（ソースからは `pnpm discord:setup`）でトークンを `~/.duggle/.discord/config.json`（`0600`）に保存します。
4. 表示された招待リンクから自分専用のサーバーへボットを招待します（チャンネルを閲覧できる人はコードを含むAIの返信も閲覧できます）。
5. プロジェクトフォルダ名と同じ名前のチャンネルを作成します（`#my-app` → `~/code/my_app`）。作業フォルダなしのディベートには `#debate` を使います。

</details>

起動は `duggle-discord`（ソースからは `pnpm discord`）です。

- `!debate`, `!redteam`, `!codereview`, `!ideas`, `!role`, `!start`, `!cancel`, `!participants`, `!invite`, `!kick`, `!order`, `!chair`, `!isolate`, `!unisolate`, `!folder`, `!task`, `!merge`, `!take`, `!discard`, `!stop`, `!briefing`, `!notify`, `!help` に対応。
- すべて `/` スラッシュメニューでも利用できます（日本語Discordでは英語コマンド名＋日本語説明で自動表示されます）。
- 通知は既定でオフです（`!notify on` でOrcaチャット完了後10分間未確認ならDM通知、DM返信でそのまま応答可能）。`!briefing` DM には `1/ それで進めて 2/ マージして` のように番号付きで返信できます。
- 隔離参加者（`🔒`）は `sandbox-exec`（macOS）または `bwrap`（Linux/WSL）内で実行され、CLI設定ディレクトリ以外のワークスペース・ホームへのアクセスを遮断します。

## 対応参加者

| 名前 | コマンド | メモ |
| --- | --- | --- |
| `claude` | `claude -p` | |
| `codex` | `codex exec` | ディベート時は read-only サンドボックス |
| `glm` | `opencode run` | Z.ai コーディングプラン最新 GLM |
| `agy` | `agy -p` | Antigravity（ディベート時は plan モード） |
| `opencode` | `opencode run` | OpenCode デフォルトモデル |
| `cursor` | `cursor-agent -p` | 実呼び出し未検証 |

新しい参加者を追加するには `adapters/<name>.mjs` に `async turn({ prompt, sessionId, cwd, model, timeoutMs, write })` を実装し、`adapters/index.mjs` に登録します。

## 開発・翻訳への貢献

```bash
pnpm test        # ユニットテスト
pnpm test:e2e    # Web UI E2Eテスト (Playwright)
```

- アーキテクチャ・UI設計原則: [`ARCHITECTURE.md`](ARCHITECTURE.md)
- 更新履歴: [`CHANGELOG.md`](CHANGELOG.md)
- 多言語翻訳（`ko`, `en`, `ja`, `zh-CN` 等）の追加・修正PRガイド: [`locales/README.md`](locales/README.md)

## 商標

Claude、Codex、OpenAI、Antigravity、GLM、Z.ai、OpenCode、Cursor の名称とロゴは各社の商標です。duggle はどの AI かを示すためにのみ使用しており、これらの企業と提携関係になく、推奨も受けていません。
