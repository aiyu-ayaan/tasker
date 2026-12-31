<div align="center">

<img src="../brand/app-icon.svg" alt="Tasker ロゴ" width="96" />

# Tasker

タスク、マイルストーン、リリース、デザインブック、ノートを備えたセルフホスト型プロジェクト管理ツールです。<br />
Web、デスクトップ、ネイティブ Android アプリがあり、オフラインでもそのまま動作します。<br />
おひとりでの利用ですか？次のリリースからはデスクトップアプリ単体（サーバーなし）でも動作します。

[![最新リリース](https://img.shields.io/github/v/release/aiyu-ayaan/tasker?include_prereleases&label=version&logo=github)](https://github.com/aiyu-ayaan/tasker/releases)
[![ライセンス: MIT](https://img.shields.io/github/license/aiyu-ayaan/tasker)](../../LICENSE)

**ダウンロード:** [Windows](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) · [Linux](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) · [Android](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) · [Docker](#サーバーの運用)

[すべてのダウンロード](#ダウンロード) · [サーバーの運用](#サーバーの運用) · [機能](#機能) · [AI エージェント](#ai-エージェント) · [スクリーンショット](#スクリーンショット) · [開発](#開発)

**言語:** [English](../../README.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Bahasa Indonesia](README.id.md) · [العربية](README.ar.md) · [Français](README.fr.md) · [Русский](README.ru.md) · [Deutsch](README.de.md) · [Türkçe](README.tr.md) · 日本語 · [한국어](README.ko.md) · [Italiano](README.it.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Polski](README.pl.md) · [বাংলা](README.bn.md) · [தமிழ்](README.ta.md) · [తెలుగు](README.te.md) · [मराठी](README.mr.md) · [ગુજરાતી](README.gu.md) · [ಕನ್ನಡ](README.kn.md) · [മലയാളം](README.ml.md) · [ਪੰਜਾਬੀ](README.pa.md) · [اردو](README.ur.md)

<img src="../tasker-launch.gif" alt="Tasker ローンチ映像：配信チャットからアプリ完成まで" width="288" />

</div>

アップデートの前にはデータをバックアップしてください。

![プロジェクトの計画：リリース、マイルストーン、タスク](../screenshots/web-plan.png)

サーバーは 2 つのコンテナと 2 つの SQLite ファイルで構成され、Raspberry Pi でも動作します。Web クライアントは React、サーバーは Node と Hono、ライブ編集は Rust、デスクトップアプリは Electron、Android アプリは Kotlin と Compose で作られています。

## クイックスタート

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
echo "LIVE_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d --build
```

`http://localhost:3000` を開いて最初のアカウントを作成すると、そのアカウントが管理者になります。別マシンでの運用、ビルド済みイメージ、TLS については [サーバーの運用](#サーバーの運用) をご覧ください。

## 機能

### プランニング

- ステータス、優先度、ラベル、マークを設定でき、何階層でもネスト可能なマイルストーンとタスク
- チェック可能なチャネルと完了タスクから自動生成される変更履歴を備えたリリース
- リスト表示・カード表示のプラン、スキルツリー、作業ペースから予測するタイムライン
- タスク・マイルストーン・リリース間の依存関係をグラフで可視化
- 検索（`/` または Ctrl+K）、元に戻す、ワンボタンで復元または空にできるゴミ箱

### ライティング

- タスクの横に置けるデザインブック：番号付きセクション、柱（ピラー）、用語集、未解決の質問、決定事項、カタログ。PDF や Markdown へエクスポート可能
- タスクへのリンク（`$142`）付きでネストできるノートページ。プランの横にページを、ページの横にタスクを開けます
- チェックリスト、画像、ファイル、Excalidraw の描画に対応した Markdown
- テキストで書ける図（Mermaid）：フローチャート、アーキテクチャ、シーケンス、データベースなどをフォルダー付き専用タブで管理。AI エージェントも記述できます
- URL はリンク先ページのプレビュー付きリンクに変換

### コラボレーション

- プロジェクト共有（リンクや追加メンバーに見えるサブプロジェクトを選択可能）や単一ページの共有、再度の非公開化。1 ページあたり最大 200 人が同時に編集可能
- 変更はリロードなしで開いているすべての端末に反映
- メールアドレスとパスワード、Google、GitHub、Microsoft でのログイン、および 1 つのアカウントへの統合

### 暗号化とバックアップ

- 暗号化プロジェクト：テキスト、画像、ファイルを封印して保存。「Ask AI」以外のすべてが動作します
- サーバー全体の定期バックアップ。失敗時には通知を送信（[docs/BACKUP.md](../BACKUP.md)）
- 自分の GitHub リポジトリ（非公開・公開、平文・暗号化）へのプロジェクト保存と復元（[docs/GITHUB.md](../GITHUB.md)）

## AI エージェント

Tasker は MCP エンドポイントを備えています。Claude Code、Antigravity、Codex、GitHub Copilot、OpenCode などがプロジェクト、ページ、タスク、リリース、デザインブック、ファイルを扱え、フォルダー丸ごとの移行ガイドも用意されています。各エージェント用のコマンドは **設定 > AI エージェント** にあります。

[Tasker エージェントプラグイン](../../agent-plugin/README.md) を導入するとセッション開始フックが追加され、プラン・タスク・決定事項・ドキュメントを Tasker に書き込むルールがエージェントに渡されます。Claude Code の場合：

```sh
claude plugin marketplace add aiyu-ayaan/tasker
claude plugin install tasker-agent@tasker-agent
```

### 最初に使えるプロンプト

まず MCP エンドポイントを接続してください。その後リポジトリ内でエージェントを開き、以下のいずれかを貼り付けます。どちらもプラグインなしの小さなサンプルリポジトリで Claude Sonnet を使って動作確認済みです。

**プロジェクトをセットアップする**

```text
Set up this repository in Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, fields, markdown) and call `list_projects`. Reuse the project of this repository if there is one, else create it with mode `both`.
2. From the README, docs and code, add a page "Status and now", a page "Decisions", design book sections (what it is, parts, features, global rules, visual design) and a task for each piece of work that is still open.
3. Do not invent dates, versions or decisions. Copy no secrets or .env values. Change nothing in the repository except adding the Tasker project name and ID to AGENTS.md.
4. At the end, list what you created and what you left empty, with the reason.
```

**既存プロジェクトを Tasker に移行する**

エージェントはまず計画を提示します。「yes」と答えるか、変更点を指示してください。

```text
Move this project's docs and TODO lists into Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, migrate, fields, markdown) and look at the folder. Tell me what you found and the structure you intend, and wait for my yes before you create anything.
2. Documentation becomes pages with the full text, not summarised. TODO lists and roadmaps become milestones and tasks; ticked lines are done.
3. Never copy .env files, keys or passwords. Delete and change nothing in the repository.
4. At the end, compare what you created with the files you read and say what you left out.
```

エディターには管理者が設定したサービスを使う「Ask AI」のほか、原作者による [Godot プラグイン](https://github.com/tomate-salat/godot-tasker) や Codecks CSV エクスポートからのインポート機能もあります。

## スクリーンショット

画像内のデータはすべて架空のものです（`pnpm demo`）。

**Web とデスクトップ**

<p>
  <img src="../screenshots/web-overview.png" width="49%" alt="概要：進行中の作業と最新のページを並べて表示" />
  <img src="../screenshots/web-plan-light.png" width="49%" alt="ライトテーマ：ページを横に並べたプラン画面" />
  <img src="../screenshots/web-skill-tree.png" width="49%" alt="スキルツリー" />
  <img src="../screenshots/web-timeline.png" width="49%" alt="予測付きのタイムライン" />
  <img src="../screenshots/web-design-book.png" width="49%" alt="デザインブック：成熟度ごとのセクション" />
  <img src="../screenshots/web-note.png" width="49%" alt="チェックリストと表を含むノートページ" />
</p>

**Android**

<p>
  <img src="../screenshots/android-overview.png" width="19%" alt="Android：概要" />
  <img src="../screenshots/android-plan.png" width="19%" alt="Android：プラン" />
  <img src="../screenshots/android-timeline.png" width="19%" alt="Android：タイムライン" />
  <img src="../screenshots/android-design-book.png" width="19%" alt="Android：デザインブック" />
  <img src="../screenshots/android-projects.png" width="19%" alt="Android：プロジェクト" />
</p>

## ダウンロード

| プラットフォーム | ダウンロード | 要件 |
| --- | --- | --- |
| Windows | [インストーラー (.exe)](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) | Windows 10 以降、64-bit |
| Linux | [AppImage](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) | x86_64 |
| Android | [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) | Android 8.0 以降 |
| サーバー | [Docker イメージ](#サーバーの運用) | amd64 または arm64 |

旧バージョンとリリースノートは [Releases](https://github.com/aiyu-ayaan/tasker/releases) にあります。Android アプリは初回起動時にサーバーアドレスの入力を求めます。

### サーバーあり / サーバーなし

0.0.1-alpha.5 の次のリリース以降、デスクトップアプリは初回起動時に利用方法を確認します。それ以前のバージョンではサーバーが必要です。

| | このコンピューター上 | サーバーを使用 |
| --- | --- | --- |
| 対象 | 1 人用、アカウントなし | 複数人 |
| データ保存先 | このコンピューター上のフォルダー | サーバー上 |
| タスク、プラン、ページ、図、デザインブック | はい | はい |
| AI、GitHub 同期、MCP 経由のエージェント | はい（設定から構成） | はい（管理者が AI と GitHub を構成） |
| 共有、共同編集、Web と Android | いいえ | はい |
| 自動バックアップ | いいえ：Tasker を閉じてフォルダーをコピー（サーバーメニュー「このコンピューターのデータフォルダーを開く」） | はい |

後からサーバーメニューで切り替えられます。プロジェクトが自動で一方から他方へ移動することはありません。

### アップデート

各アプリは起動時に新しいリリースを確認し、承認後にインストールします（AppImage、Windows インストーラー、APK）。設定でオフにしたり、alpha / beta / stable チャネルを選択したりできます。Web アプリではサーバーに新しいバージョンがある旨のみ通知されます。

### Linux デスクトップ (x86_64)

root 権限なしでインストールまたはアップデートできます：

```bash
curl -fsSL https://raw.githubusercontent.com/aiyu-ayaan/tasker/master/scripts/install-desktop.sh | sh
```

最新の stable リリース、なければ beta、それもなければ alpha を取得します。

```bash
# ... | sh -s -- --channel alpha    すべてのビルド
# ... | sh -s -- --check            インストール済みと最新のバージョンを表示
# ... | sh -s -- --uninstall        アンインストール（設定は保持）
```

起動が遅い場合は `fuse3` をインストールしてください。

### Windows

[インストーラー](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) をダウンロードして実行します。

### Android (8.0 以降)

[APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) をダウンロードし、インストールを許可してください。未検証の項目は [issue #4](https://github.com/aiyu-ayaan/tasker/issues/4) にまとめています。

## サーバーの運用

サーバーは amd64 と arm64（Raspberry Pi で動作）向けの 2 つのイメージで提供されます：
`ghcr.io/aiyu-ayaan/tasker` と `ghcr.io/aiyu-ayaan/tasker-live`。

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
```

`.env` に `LIVE_SECRET`（`openssl rand -hex 32`）を設定します。公開イメージを使うには `docker-compose.override.yml` を追加します：

```yaml
services:
  tasker:
    image: ghcr.io/aiyu-ayaan/tasker:latest
    pull_policy: always
  live:
    image: ghcr.io/aiyu-ayaan/tasker-live:latest
    pull_policy: always
```

```bash
docker compose up -d            # override ファイルなしの場合: docker compose up -d --build
```

`http://<host>:3000` を開き、最初のアカウントを作成します。これが管理者になります。それまではサーバーにアクセスできる誰でもアカウントを作成できるため、起動直後に実施してください。

| `.env` の変数 | デフォルト | 役割 |
| --- | --- | --- |
| `TASKER_PORT` | 3000 | アプリ本体。利用者に必要な唯一のポート |
| `LIVE_PORT` | 3001 | ライブ編集サーバー。このマシン内からのみ到達可能 |
| `TASKER_INSECURE_COOKIE` | 0 | `1` にすると平文の http でのログインを許可 |
| `BACKUP_KEY` | なし | バックアップを暗号化します。未設定だと作成されません。別の場所にも保管してください |
| `SERVER_KEY` | サーバーが生成 | 暗号化プロジェクトの鍵と AI プロバイダーの鍵をデータベース内で封印します |

<details>
<summary><b>バックアップ、暗号化、AI、リバースプロキシ、Docker なしでの実行</b></summary>

`/admin` の「バックアップ」から **バックアップ**：すべてを 1 つの暗号化 zip にまとめ、スケジュールに従ってフォルダー、S3、WebDAV、Google ドライブへ保存し、Telegram、ntfy、Gotify、Discord、Slack、または Webhook で通知します。`BACKUP_KEY` が必要です。設定、復元、別サーバーへの移行方法は [docs/BACKUP.md](../BACKUP.md) をご覧ください。また、各自が単一プロジェクトを自身の GitHub リポジトリに平文または暗号化して保存することもできます：[docs/GITHUB.md](../GITHUB.md)。Postgres も Redis も不要です。

暗号化プロジェクトはログインしたすべての端末で開けます。サーバーが鍵を保持し、`SERVER_KEY` またはデータベース横の `server.key` で封印しているためです。データベースだけを入手しても何も読めませんが、両方を入手した人やサーバー運用者は読めます。この鍵を失うと暗号化プロジェクトは二度と開けなくなります。管理パネルのバックアップには `BACKUP_KEY` で暗号化された状態で含まれます。

**AI** は管理者が `/admin` で設定するまで無効です。約 290 のサービス（OpenAI、Anthropic、Google、NVIDIA、OpenRouter、OpenCode Zen、Ollama など、または OpenAI プロトコルを話す任意のアドレス）から選び、キーを入力し、価格付きリストからモデルを選んで 1 日あたりの質問回数上限を設定します。複数設定すると、1 つが失敗した際に次が応答します。設定後、エディターに「Ask AI」が表示されます。質問対象のテキストとページタイトルがそのサービスに送信されますが、暗号化プロジェクトのテキストは送信されません。同じ画面で各ユーザーのトークン使用量も確認できます。

TLS 付きリバースプロキシ（Caddy、nginx、Cloudflare Tunnel）経由で **どこからでもアクセス** できます。`/live` の WebSocket を通す必要があり、nginx では `Upgrade` と `Connection` ヘッダーが必要です。ライブサーバーを使わない場合、`/api/events` をバッファリングしないでください。

ログイン Cookie には https が必要です（localhost は除外）。`TASKER_INSECURE_COOKIE=1` を使うとパスワードとセッションが暗号化されずに流れるため、信頼できるネットワーク内でのみ使用してください。

**Docker なしの場合：** `pnpm build` の後、永続ディスク上の `DATABASE_PATH` と `NODE_ENV=production` を指定して `pnpm start` を実行します。共同編集を使う場合は `live/` のプログラムも同じ `LIVE_SECRET` で起動し、`LIVE_URL`（デフォルト `http://127.0.0.1:3001`）で Tasker に接続します。画像はデータベースの横、または `AWS_*` 変数を通じて S3 互換ストレージに保存されます。

</details>

## 全体の仕組み

![Web・デスクトップ・Android アプリとツールは Tasker サーバーと通信し、Tasker サーバーは SQLite とフォルダーまたは S3 にデータを保存し、ライブ編集を Rust サーバーへ渡し、設定した場合のみ外部サービスに接続します](../architecture.svg)

- **アドレスは 1 つ。** アプリとツールは Tasker サーバーとのみ通信します。ライブ編集は Rust サーバーへ引き継がれ、ブラウザーが直接接続することはありません。
- **軽量な構成。** 2 つのコンテナと 2 つの SQLite ファイルだけ。破線枠内の要素はすべて任意です。

## バックグラウンドで動く処理

これらを手動で起動・監視する必要はありません。サーバーやアプリの起動とともに開始し、特記がない限り再起動や切断後も自動で再開します。

![4 行の図：操作からサーバー・復帰までのアプリ内キュー、スケジュールから各保存先へのバックアップ、順番待ちで GitHub へ送られる変更プロジェクト、サーバー上のタイマー](../background.svg)

<details>
<summary><b>キュー、バックアップ、GitHub、タイマーの詳細</b></summary>

### アプリ内のキュー

操作は画面に即座に反映され、アプリは操作した順番通りにキューから順次送信します。Web とデスクトップでは作成、編集、移動、並び替え、グループ化、アーカイブ、削除、元に戻すが対象です。Android も同様です。

| 状況 | アプリの動作 |
| --- | --- |
| サーバーが受理した | 特別な表示はありません。キューが空になると現在の状態を 1 回読み込みます |
| オフライン、またはサーバー起動中 | その旨を表示してリクエストを保持し、2 秒後、次に 4 秒、8 秒…と最大 1 分間隔で再試行します。接続復帰時は即座に送信します |
| サーバーが拒否した | 項目が元の状態に戻り、理由のメッセージが表示されます |
| 応答が途中で失われた | アプリが同じキーで再送し、サーバーは二重実行せずに応答を返します |
| 他の人が同じタスクの別箇所を変更した | 両方の変更が残ります。テキストやラベルではマージされます |
| 他の人が同じ箇所を変更した | 相手の変更が残り、その旨のメッセージが表示されます |
| 送信前に「元に戻す」を押した | キューから取り除かれ、サーバーには一切伝わりません |
| 送信後に「元に戻す」を押した | 元に戻す操作もキューを経由します |

キューに入らないもの：画像とそのフォルダー、描画、複製、変換、アーカイブからの復元。これらはキューが空になるのを待ち、接続が必要です。

キューとデータのコピーは端末内に保存されるため、アプリはオフラインでも開け、未送信の操作も終了後に引き継がれます。平文 http のブラウザー上では、暗号化プロジェクトはこのコピーから除外されます。

### サーバーのバックアップ

サーバーは 30 秒ごとにスケジュールを確認します。バックアップと復元は同時に 1 つだけ実行されます。予定時刻にサーバーが停止していた場合は、復帰時に 1 回実行します。追加したすべての保存先にコピーが送られ、指定数に応じて古いものが削除され、各チャネルに通知が届きます。詳細は [docs/BACKUP.md](../BACKUP.md) を参照してください。

### GitHub 上のプロジェクト

2 台の端末が同じコミットを二重に作らないよう、GitHub への送信はアプリではなくサーバーのみが行います。1 分ごとに送信対象を確認し、1 プロジェクトずつ送信します。

- **タイミング：** 1 時間・6 時間・1 日ごと、10・25・100 回の変更ごと、または「今すぐ同期」を押したときのみ。
- **過剰送信の防止：** 自動送信は最短 15 分間隔、ボタン操作でも最短 2 分間隔に制限され、1 人あたり 1 時間に最大 300 件までしか書き込みません。これにより GitHub からスパム扱いされるのを防ぎます。
- **エラー発生時：** 15 分、次に 30 分、1 時間と間隔を伸ばし、最大 1 日まで待機します。

詳細は [docs/GITHUB.md](../GITHUB.md) を参照してください。

### サーバーのライブタイマー

| 対象 | 頻度 |
| --- | --- |
| 同じテキストを開いている全員への入力送信 | 50 ms ごとに集約 |
| 他のユーザーのカーソル | 100 ms ごとに集約 |
| 編集中のテキストをメイン DB へ保存 | 最後のキー入力から 2 秒後、遅くとも 10 秒後 |
| 開いている接続の生存確認 | 25 秒ごと |
| ログアウト済みユーザーの接続切断 | 15 秒ごと |
| 画像とフォルダーまたは S3 との照合 | 変更直後、および失敗分を 5 分ごと |
| バックアップスケジュール | 30 秒ごと |
| GitHub：送信対象の確認 | 1 分ごと |

外部からサーバーを監視する場合は Tasker の `/api/health` を確認してください。ライブサーバーの `/health` は同一マシン内からのみ応答します。

</details>

## アカウントとセキュリティ

<details>
<summary><b>登録、ロール、パスワード、ロックアウト</b></summary>

- 管理者が `/admin` で登録を閉じるまで、サーバーに到達できる誰でもアカウントを作成できます。
- 各ユーザーには自分のプロジェクトと共有されたプロジェクトのみが見えます。管理者はさらにユーザー一覧と画像設定を確認できます。
- パスワードは Argon2id ハッシュ、セッションは HttpOnly Cookie（「ログイン状態を維持」で 90 日間）として保存されます。
- 適用される中で最も高いロールが優先されます：閲覧、編集（内容の変更・追加・ゴミ箱への移動）、オーナー（共有、プロジェクトのゴミ箱移動、完全削除）。ページは所属プロジェクトと親ページの設定に従います。
- アカウントを持たない人は共有ページのテキスト変更までが可能で、タスクは変更できません。
- Google、GitHub、Microsoft は別メールアドレスであっても既存アカウントに接続できます（パスワードでの初回ログイン時、または後から設定画面で）。メールアドレスが同じというだけで 2 つのアカウントが統合されることはありません。
- アクセストークンは作成者以上の権限を持たず、初期状態では権限ゼロです。AI エージェントが何を読取・作成・編集・削除できるかは **設定 > AI エージェント** でプロジェクトごとに設定します。エージェントはそこからアクセス権をリクエストできます。
- 利用状況データとフィードバックはオフです。自前の [Dwell](https://github.com/aiyu-ayaan/Dwell) サーバーがあれば `/admin` から有効にできます。事前に各ユーザーへ確認が表示され、設定から全端末一括で利用状況データの送信をオフにできます。タイトル、本文、名前、メールアドレスは送信されず、暗号化プロジェクトでは何も計測されません。
- ログインは 10 回連続失敗で 15 分間ロックされます。1 つのアドレスからは 1 時間に 5 アカウントまで作成可能です。
- パスワード忘れ：管理者が `/admin` でワンタイムリンクを作成します。管理者自身のパスワードには `docker compose exec tasker node dist/server/index.js reset-password` で同様のリンクを表示できます。
- **シングルアカウント版からの移行：** 既存のアカウントが管理者になり、すべてのプロジェクトが引き継がれます。先にデータベースをバックアップしてください。移行後は旧バージョンで開けなくなります。

</details>

## 開発

Node 22+、pnpm（`corepack enable`）、およびライブ編集用に Rust が必要です。

```bash
pnpm install
cp .env.example .env
pnpm dev                  # http://localhost:5173 を開く
```

`pnpm demo` は専用データベースにサンプルデータ（5 プロジェクト、約 5,000 タスク）を用意して起動します。`demo@example.com` / `demo-password-1234` でログインしてください。cargo がない場合は `pnpm dev:live` で Docker 上のライブサーバーを起動できます。

| コマンド | 用途 |
| --- | --- |
| `pnpm check` | 型チェック |
| `pnpm test` | テスト。ライブサーバーのテストには `live/` で `cargo build` が必要（未ビルド時はスキップ） |
| `pnpm loadtest` | 1 ページに 200 人接続テスト。`live/` で `cargo build --release` が必要 |
| `pnpm build` / `pnpm start` | 本番ビルドと起動 |
| `pnpm desktop` / `pnpm desktop:dist` | デスクトップアプリの起動 / パッケージ化 |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Docker Compose |
| `pnpm db:generate` / `db:migrate` | マイグレーションの作成 / 適用 |

Android アプリは `android/` にあります。[android/README.md](../../android/README.md) をご覧ください。リリースの作成方法は [docs/RELEASE.md](../RELEASE.md) に記載しています。

**翻訳：** Web のすべての文言は [`src/shared/i18n/en.json`](../../src/shared/i18n/en.json) にあります（`src/shared/i18n/` と `android/` に 27 言語）。言語の切り替えは **設定 > 言語** から行えます。

## コントリビュート

バグ報告やアイデアは [issues](https://github.com/aiyu-ayaan/tasker/issues) へどうぞ。計画は [開発ボード](https://github.com/users/aiyu-ayaan/projects/4) で公開されています。変更はプルリクエストで受け付けています。事前に `pnpm check` と `pnpm test` を実行してください。

## tomate_salat 氏の Tasker をベースに構築

Tasker は [**tomate_salat**](https://github.com/tomate-salat) 氏によって作られました。リリースとマイルストーンによる計画、スキルツリー、予測付きタイムライン、依存関係グラフ、デザインブック、描画、MCP エンドポイント、[Godot プラグイン](https://github.com/tomate-salat/godot-tasker) など、アイデアとアプリの核は同氏によるものです。ソロ開発者向けの洗練されたツールとして設計され、MIT ライセンスで公開されたからこそこのフォークが可能になりました。感謝します。ここでの機能が気に入ったら、ぜひオリジナルの作品も訪れてみてください。

<details>
<summary><b>このフォークで追加されたもの</b></summary>

このフォークは、その個人向けツールを複数人とより多くの端末向けに拡張したものです。

| | オリジナル | このフォーク |
| --- | --- | --- |
| ユーザー | 意図的に 1 アカウント | 複数人分のアカウント（各自のプロジェクトを保持） |
| 共有 | なし | プロジェクトまたはページを特定の相手、全アカウント、またはリンク保持者と共有（閲覧または編集） |
| 言語 | ドイツ語 | 英語、および Web UI の全文言を 1 ファイルに集約 |
| クライアント | Web | Web、デスクトップ（Linux、Windows）、スマートフォン・タブレット向けネイティブ Android アプリ |
| ノート | タスク説明とデザインブック | `/` メニュー、カラム、コールアウト、数式などを備えたネスト可能なページを追加 |
| 共同編集 | タブと端末間の同期 | カーソル表示付きで複数人が同一テキストを同時編集、オフライン編集もマージ |
| プロジェクト | フラット | 独自アイコン付きのサブプロジェクト、タスク専用・ノート専用・両用を選択可能、任意で暗号化 |
| ホスティング | `npm`、Railway 上で運用 | amd64 と arm64 向け Docker イメージ、`pnpm` |
| リリース | ソースから実行 | GitHub Actions によるインストーラー、署名済み APK、イメージ |

</details>

## ライセンス

[MIT](../../LICENSE)。原著作物 © 2026 [tomate_salat](https://github.com/tomate-salat)。
