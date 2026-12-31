<div align="center">

<img src="../brand/app-icon.svg" alt="Tasker 標誌" width="96" />

# Tasker

一個自託管的專案管理工具，整合了任務、里程碑、發布、設計手冊和筆記。<br />
提供網頁版、桌面版和原生 Android 應用程式，離線也能持續運作。<br />
獨自工作嗎？從下一個版本起，桌面應用程式還將支援無伺服器執行。

[![Latest release](https://img.shields.io/github/v/release/aiyu-ayaan/tasker?include_prereleases&label=version&logo=github)](https://github.com/aiyu-ayaan/tasker/releases)
[![License: MIT](https://img.shields.io/github/license/aiyu-ayaan/tasker)](../../LICENSE)

**下載：** [Windows](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) · [Linux](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) · [Android](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) · [Docker](#運行你的伺服器)

[全部下載](#下載) · [運行你的伺服器](#運行你的伺服器) · [功能特色](#功能特色) · [AI 代理](#ai-代理) · [介面截圖](#介面截圖) · [開發](#開發)

**語言：** [English](../../README.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Bahasa Indonesia](README.id.md) · [العربية](README.ar.md) · [Français](README.fr.md) · [Русский](README.ru.md) · [Deutsch](README.de.md) · [Türkçe](README.tr.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Italiano](README.it.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [简体中文](README.zh-CN.md) · 繁體中文 · [Polski](README.pl.md) · [বাংলা](README.bn.md) · [தமிழ்](README.ta.md) · [తెలుగు](README.te.md) · [मराठी](README.mr.md) · [ગુજરાતી](README.gu.md) · [ಕನ್ನಡ](README.kn.md) · [മലയാളം](README.ml.md) · [ਪੰਜਾਬੀ](README.pa.md) · [اردو](README.ur.md)

<img src="../tasker-launch.gif" alt="Tasker 發布短片：從直播聊天室到成品應用程式" width="288" />

</div>

更新前請備份你的資料。

![專案規劃：發布版本、里程碑與任務](../screenshots/web-plan.png)

伺服器僅包含兩個容器與兩個 SQLite 檔案，可在 Raspberry Pi 上執行。網頁用戶端使用 React，伺服器使用
Node 與 Hono，即時協作編輯使用 Rust，桌面應用程式使用 Electron，Android 應用程式使用 Kotlin 與 Compose。

## 快速開始

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
echo "LIVE_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d --build
```

開啟 `http://localhost:3000` 並建立第一個帳號，它將成為管理員。如需在其他機器上部署、使用預建映像檔或設定 TLS，請參閱[運行你的伺服器](#運行你的伺服器)。

## 功能特色

### 規劃

- 里程碑與任務支援任意深度的巢狀結構，帶有狀態、優先順序、標籤與標記
- 發布版本支援逐項勾選發佈管道，並根據已完成的任務自動產生更新日誌
- 支援清單或卡片檢視、技能樹，以及根據你的進度進行預測的時間軸
- 任務、里程碑與發布版本之間的相依關係，以圖表形式呈現
- 搜尋（`/` 或 Ctrl+K）、復原，以及可一鍵還原或清空的垃圾桶

### 寫作

- 任務旁邊的設計手冊：編號章節、核心原則（pillars）、詞彙表、待決問題、決策紀錄與目錄；支援匯出為 PDF 或 Markdown
- 支援連結至任務（`$142`）的巢狀筆記頁面；可在規劃旁開啟頁面，或在頁面旁開啟任務
- 支援核取清單、圖片、檔案與 Excalidraw 繪圖的 Markdown
- 以文字編寫的圖表（Mermaid）：流程圖、架構圖、循序圖、資料庫等，擁有含資料夾的專屬分頁；AI 代理也能編寫
- 網址會自動轉為連結，並附帶目標頁面的預覽

### 協作

- 分享專案（可挑選連結或受邀成員能看到的子專案）或單一頁面，並可隨時收回為私人；同一頁面最多支援 200 人同時編寫
- 變更會即時顯示在所有已開啟的裝置上，無需重新整理頁面
- 支援電子郵件與密碼、Google、GitHub 或 Microsoft 登入，並可連結至同一個帳號

### 加密與備份

- 加密專案：文字、圖片與檔案均以密封狀態儲存。除了「詢問 AI」外，其餘功能皆可正常使用
- 依排程自動備份整個伺服器，備份失敗時會傳送通知（[docs/BACKUP.md](../BACKUP.md)）
- 將單一專案保存在你自己的 GitHub 儲存庫中（私人或公開、明文或加密），並可從儲存庫還原（[docs/GITHUB.md](../GITHUB.md)）

## AI 代理

Tasker 提供 MCP 端點。Claude Code、Antigravity、Codex、GitHub Copilot、OpenCode 等工具皆可操作專案、頁面、任務、發布版本、設計手冊與檔案，並附帶將整個資料夾遷入的指南。各代理的就緒指令位於**設定，AI 代理**。

[Tasker 代理外掛](../../agent-plugin/README.md)新增了工作階段啟動掛鉤（hook），為代理提供將計畫、任務、決策與文件寫入 Tasker 的規則。在 Claude Code 中安裝：

```sh
claude plugin marketplace add aiyu-ayaan/tasker
claude plugin install tasker-agent@tasker-agent
```

### 起步提示詞

請先連接 MCP 端點。接著在儲存庫目錄中開啟你的代理並貼上以下任一提示詞。兩者皆已在未使用外掛的情況下，使用 Claude Sonnet 於小型範例儲存庫中測試通過。

**設定專案**

```text
Set up this repository in Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, fields, markdown) and call `list_projects`. Reuse the project of this repository if there is one, else create it with mode `both`.
2. From the README, docs and code, add a page "Status and now", a page "Decisions", design book sections (what it is, parts, features, global rules, visual design) and a task for each piece of work that is still open.
3. Do not invent dates, versions or decisions. Copy no secrets or .env values. Change nothing in the repository except adding the Tasker project name and ID to AGENTS.md.
4. At the end, list what you created and what you left empty, with the reason.
```

**將現有專案遷入 Tasker**

代理會先展示它的計畫。回覆「yes」或說明需要修改的地方。

```text
Move this project's docs and TODO lists into Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, migrate, fields, markdown) and look at the folder. Tell me what you found and the structure you intend, and wait for my yes before you create anything.
2. Documentation becomes pages with the full text, not summarised. TODO lists and roadmaps become milestones and tasks; ticked lines are done.
3. Never copy .env files, keys or passwords. Delete and change nothing in the repository.
4. At the end, compare what you created with the files you read and say what you left out.
```

編輯器中也內建了由管理員指定服務的「詢問 AI」、原作者開發的 [Godot 外掛](https://github.com/tomate-salat/godot-tasker)，以及從 Codecks CSV 匯出檔匯入的功能。

## 介面截圖

截圖中的所有資料皆為模擬資料（`pnpm demo`）。

**網頁與桌面版**

<p>
  <img src="../screenshots/web-overview.png" width="49%" alt="概覽：最新頁面旁正在進行的工作" />
  <img src="../screenshots/web-plan-light.png" width="49%" alt="淺色主題：帶有側邊頁面的規劃檢視" />
  <img src="../screenshots/web-skill-tree.png" width="49%" alt="技能樹" />
  <img src="../screenshots/web-timeline.png" width="49%" alt="附帶預測功能的時間軸" />
  <img src="../screenshots/web-design-book.png" width="49%" alt="設計手冊：依成熟度劃分的章節" />
  <img src="../screenshots/web-note.png" width="49%" alt="包含核取清單與表格的筆記頁面" />
</p>

**Android**

<p>
  <img src="../screenshots/android-overview.png" width="19%" alt="Android：概覽" />
  <img src="../screenshots/android-plan.png" width="19%" alt="Android：規劃" />
  <img src="../screenshots/android-timeline.png" width="19%" alt="Android：時間軸" />
  <img src="../screenshots/android-design-book.png" width="19%" alt="Android：設計手冊" />
  <img src="../screenshots/android-projects.png" width="19%" alt="Android：專案" />
</p>

## 下載

| 平台 | 下載 | 系統需求 |
| --- | --- | --- |
| Windows | [安裝程式 (.exe)](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) | Windows 10 或更新版本，64 位元 |
| Linux | [AppImage](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) | x86_64 |
| Android | [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) | Android 8.0 或更新版本 |
| 伺服器 | [Docker 映像檔](#運行你的伺服器) | amd64 或 arm64 |

舊版本與發布說明位於 [Releases](https://github.com/aiyu-ayaan/tasker/releases)。Android 應用程式在首次啟動時會詢問你的伺服器位址。

### 使用或不使用伺服器

自 0.0.1-alpha.5 之後的版本起，桌面應用程式在首次啟動時會詢問你的使用方式。該版本及更早版本需要連接伺服器。

| | 在這台電腦上 | 連接伺服器 |
| --- | --- | --- |
| 適用對象 | 單人使用，無需帳號 | 多人協作 |
| 你的資料 | 存放在這台電腦的資料夾中 | 存放在伺服器上 |
| 任務、規劃、頁面、圖表、設計手冊 | 支援 | 支援 |
| AI、GitHub 同步、透過 MCP 使用代理 | 支援，在「設定」中配置 | 支援，AI 與 GitHub 由管理員配置 |
| 分享、協同寫作、網頁版與 Android | 不支援 | 支援 |
| 自動備份 | 不支援：關閉 Tasker 後複製其資料夾（伺服器選單，「開啟這台電腦的資料資料夾」） | 支援 |

之後可以在「伺服器」選單中變更此模式。專案不會在兩種模式之間自動遷移。

### 更新

用戶端應用程式在啟動時會檢查新版本，並在你確認後安裝（AppImage、Windows 安裝程式與 APK）。你可以在「設定」中關閉自動檢查，或選擇 alpha、beta 或 stable 頻道。網頁版僅會提示伺服器有更新的版本。

### Linux 桌面版 (x86_64)

無需 root 權限即可安裝或更新：

```bash
curl -fsSL https://raw.githubusercontent.com/aiyu-ayaan/tasker/master/scripts/install-desktop.sh | sh
```

腳本會優先取得最新的 stable 版本，其次是 beta，再其次是 alpha。

```bash
# ... | sh -s -- --channel alpha    every build
# ... | sh -s -- --check            show the installed and newest version
# ... | sh -s -- --uninstall        remove it; settings are kept
```

如果啟動較慢，請安裝 `fuse3`。

### Windows

下載[安裝程式](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe)並執行。

### Android (8.0 或更新版本)

下載 [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) 並允許安裝。尚未測試的項目列於 [issue #4](https://github.com/aiyu-ayaan/tasker/issues/4)。

## 運行你的伺服器

伺服器提供兩個映像檔，支援 amd64 與 arm64（可在 Raspberry Pi 上執行）：
`ghcr.io/aiyu-ayaan/tasker` 與 `ghcr.io/aiyu-ayaan/tasker-live`。

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
```

在 `.env` 中設定 `LIVE_SECRET`（`openssl rand -hex 32`）。如需使用已發布的映像檔，請新增 `docker-compose.override.yml`：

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
docker compose up -d            # without the override file: docker compose up -d --build
```

開啟 `http://<host>:3000` 並建立第一個帳號，它將成為管理員。請在啟動後立即完成此步驟，因為在此之前任何能連上伺服器的人都可以建立該帳號。

| `.env` 中的變數 | 預設值 | 作用 |
| --- | --- | --- |
| `TASKER_PORT` | 3000 | 應用程式連接埠，使用者唯一需要存取的連接埠 |
| `LIVE_PORT` | 3001 | 即時服務連接埠，僅限本機存取 |
| `TASKER_INSECURE_COOKIE` | 0 | 設為 `1` 允許透過純 http 登入 |
| `BACKUP_KEY` | 無 | 用於加密備份。未設定則不會建立備份。請將其妥善保存在另一處 |
| `SERVER_KEY` | 由伺服器產生 | 用於密封資料庫中的加密專案金鑰與 AI 提供者金鑰 |

<details>
<summary><b>備份、加密、AI、反向代理以及不使用 Docker 執行</b></summary>

**備份**位於 `/admin` 的「備份」頁面：依排程將所有內容打包為一個加密的 zip 檔案，傳送至資料夾、S3、WebDAV 或 Google Drive，並透過 Telegram、ntfy、Gotify、Discord、Slack 或 webhook 傳送通知。需要設定 `BACKUP_KEY`。設定、還原與遷移至另一台伺服器的方法請參閱 [docs/BACKUP.md](../BACKUP.md)。每個人也可以將單一專案保存在自己的 GitHub 儲存庫中（明文或加密）：[docs/GITHUB.md](../GITHUB.md)。不需要 Postgres 或 Redis。

加密專案會在使用者登入的每台裝置上開啟，因為伺服器保管著它們的金鑰。伺服器使用 `SERVER_KEY` 或資料庫旁的 `server.key` 檔案將其密封。僅有資料庫的人無法讀取任何內容；同時擁有兩者或運行伺服器的人才能讀取。如果遺失該金鑰，加密專案將無法再開啟。管理面板產生的備份中包含該金鑰，並以 `BACKUP_KEY` 加密。

**AI** 在管理員於 `/admin` 完成設定前處於關閉狀態：從約 290 個服務中選擇一個（OpenAI、Anthropic、Google、NVIDIA、OpenRouter、OpenCode Zen、Ollama 等，或任何支援 OpenAI 協定的位址），輸入金鑰，從附有價格的清單中選擇模型，並設定每人每日的提問次數上限。設定多個服務時，其中一個失敗會自動由下一個接替回應。設定完成後，編輯器中才會出現「詢問 AI」。使用者提問的文字及其所在頁面的標題會傳送給該服務；加密專案的文字永遠不會傳送。同一頁面也會顯示每位使用者的 token 使用量。

**隨時隨地存取**需要透過支援 TLS 的反向代理（Caddy、nginx、Cloudflare Tunnel）。代理必須為 `/live` 轉發 WebSocket；nginx 需要設定 `Upgrade` 與 `Connection` 標頭。若未啟用即時服務，請勿對 `/api/events` 進行緩衝。

登入 Cookie 需要 https（localhost 除外）。使用 `TASKER_INSECURE_COOKIE=1` 時，密碼與工作階段將以明文傳輸，因此僅可在受信任的網路中使用。

**不使用 Docker：** 在持久化磁碟上設定 `NODE_ENV=production` 與 `DATABASE_PATH`，接著執行 `pnpm build` 與 `pnpm start`。如需協同寫作，還需使用相同的 `LIVE_SECRET` 執行 `live/` 中的程式，並透過 `LIVE_URL`（預設 `http://127.0.0.1:3001`）讓 Tasker 指向它。圖片儲存在資料庫旁，或透過 `AWS_*` 變數儲存在相容 S3 的儲存空間中。

</details>

## 整體架構

![網頁、桌面與 Android 應用程式及工具皆與 Tasker 伺服器通訊；伺服器將資料儲存在 SQLite 與資料夾或 S3 中，將即時寫作轉發給 Rust 伺服器，僅在使用者設定時才連接其他服務](../architecture.svg)

- **單一位址。** 應用程式與工具只與 Tasker 伺服器通訊。伺服器將即時寫作轉發給 Rust 伺服器，瀏覽器永遠不會直接存取它。
- **輕量執行。** 只需兩個容器與兩個 SQLite 檔案。虛線框中的所有元件皆為選用項目。

## 背景運作機制

無需人工啟動或看守。它們會隨伺服器或應用程式一同啟動，並在重新啟動或斷線後自動恢復，除非文中另有說明。

![四行流程：應用程式內從點擊到伺服器再返回的佇列、依排程備份至各個位置、等待輪次推送至 GitHub 的已變更專案，以及伺服器的計時器](../background.svg)

<details>
<summary><b>佇列、備份、GitHub 與計時器詳情</b></summary>

### 應用程式中的佇列

你的操作會立即顯示在畫面上；應用程式會依你操作的順序從佇列中逐一傳送到伺服器。在網頁與桌面端，這包含建立、編輯、移動、排序、分組、封存、刪除與復原。Android 端亦然。

| 發生的情況 | 應用程式的處理方式 |
| --- | --- |
| 伺服器接受請求 | 無需額外提示。佇列清空後，應用程式會載入一次目前狀態 |
| 無網路連線，或伺服器正在啟動 | 提示狀態並保留請求，2 秒後重試，接著 4 秒、8 秒直至最多 1 分鐘；網路恢復時立即傳送 |
| 伺服器拒絕請求 | 該項目會退回，並附帶說明原因的訊息 |
| 回應在傳輸途中遺失 | 應用程式使用相同的鍵重新請求，伺服器直接回傳結果而不重複執行 |
| 他人修改了同一任務的其他部分 | 雙方的變更都會保留。文字與標籤中的變更會合併 |
| 他人修改了同一任務的相同部分 | 保留對方的變更，並顯示訊息通知 |
| 在傳送前點擊「復原」 | 該操作會從佇列中移除，伺服器不會收到任何紀錄 |
| 在傳送後點擊「復原」 | 回退操作同樣會進入佇列傳送 |

不進入佇列的操作：圖片及其資料夾、繪圖、複製、轉換以及從封存還原。它們會等待佇列清空，且需要網路連線。

佇列與一份資料副本保存在本機裝置上：應用程式在離線狀態下也能開啟，尚未傳送的操作在關閉應用程式後依然保留。在純 http 的瀏覽器中，加密專案不會包含在該本機副本中。

### 伺服器備份

伺服器每 30 秒檢查一次排程。同一時間只執行一個備份或還原工作。如果伺服器在預定時間處於關閉狀態，恢復運行後會補做一次備份。你新增的每個位置都會收到一份副本，舊備份依你設定的數量自動清除，你的通知管道也會收到訊息。詳情見 [docs/BACKUP.md](../BACKUP.md)。

### GitHub 上的專案

只有伺服器會向 GitHub 推送，應用程式絕不直接推送，從而避免兩台裝置重複提交相同的 commit。伺服器每分鐘檢查一次到期專案，每次推送一個專案。

- **何時推送：** 每小時、每 6 小時或每天，每發生 10、25 或 100 次變更後，或僅在你點擊「立即同步」時。
- **避免過於頻繁：** 單一專案自動同步間隔不少於 15 分鐘，手動點擊按鈕間隔不少於 2 分鐘，且每人每小時最多寫入 300 項。這能防止被 GitHub 判定為垃圾行為。
- **發生錯誤後：** 先等待 15 分鐘，接著 30 分鐘，再 1 小時，最多延長至一天。

詳情見 [docs/GITHUB.md](../GITHUB.md)。

### 伺服器上的即時計時器

| 項目 | 頻率 |
| --- | --- |
| 將輸入內容傳送給同一文字中的所有人 | 每 50 ms 收集一次 |
| 其他人的游標位置 | 每 100 ms 收集一次 |
| 正在編寫的文字儲存至主資料庫 | 最後一次按鍵後 2 秒，最遲不超過 10 秒 |
| 已開啟連線的心跳訊號 | 每 25 秒 |
| 關閉已登出使用者的連線 | 每 15 秒 |
| 將圖片與資料夾或 S3 核對同步 | 變更後立即執行，失敗項目每 5 分鐘重試 |
| 備份排程 | 每 30 秒 |
| GitHub：檢查到期專案 | 每分鐘 |

如需從外部監控伺服器狀態，請查詢 Tasker 的 `/api/health`；即時服務僅在本機回應 `/health`。

</details>

## 帳號與安全

<details>
<summary><b>註冊、角色、密碼與鎖定</b></summary>

- 在管理員於 `/admin` 關閉註冊之前，任何能連上伺服器的人都可以建立帳號。
- 每位使用者只能看到自己的專案與被分享的專案。管理員還可以看到使用者清單與圖片設定。
- 密碼使用 Argon2id 雜湊儲存，工作階段使用 HttpOnly Cookie 儲存（勾選「保持登入」時效期為 90 天）。
- 依適用的最高角色權限執行：檢視、編輯（變更、新增與將內部內容移入垃圾桶）或擁有者（分享、將專案移入垃圾桶、永久刪除）。頁面權限跟隨其所屬專案與上層頁面。
- 沒有帳號的訪客最多只能修改已分享頁面的文字，絕不能修改任務。
- 可將 Google、GitHub 或 Microsoft 連結至現有帳號，即使電子郵件不同也可以：在首次使用對應密碼登入時連結，或之後在設定中連結。系統絕不會僅因電子郵件相同就自動合併兩個帳號。
- 存取權杖（access token）擁有的權限絕不會超過建立它的人，且初始沒有任何權限：AI 代理可以讀取、建立、編輯或刪除的內容，需在「設定，AI 代理」中依專案個別設定。代理可以在那裡申請存取權限。
- 使用資料與意見回饋預設關閉。如果你有自己的 [Dwell](https://github.com/aiyu-ayaan/Dwell) 伺服器，可以在 `/admin` 中開啟。系統會先徵求每位使用者的同意，使用者也可在設定中一次關閉所有裝置上的使用資料收集。標題、文字、姓名與電子郵件絕不會被傳送，加密專案也不會統計任何資料。
- 連續 10 次登入失敗後將鎖定 15 分鐘。同一個位址每小時最多建立 5 個帳號。
- 忘記密碼：管理員可在 `/admin` 產生一次性重設連結。若是管理員自己的密碼，可執行 `docker compose exec tasker node dist/server/index.js reset-password` 印出該連結。
- **從單帳號版本遷移：** 你的帳號將成為管理員並保留所有專案。請先備份資料庫；遷移後舊版本將無法再開啟該資料庫。

</details>

## 開發

需要 Node 22+、pnpm（`corepack enable`），以及用於即時編輯的 Rust。

```bash
pnpm install
cp .env.example .env
pnpm dev                  # open http://localhost:5173
```

`pnpm demo` 會在獨立資料庫中載入範例資料（5 個專案，約 5,000 個任務）並啟動。使用 `demo@example.com` / `demo-password-1234` 登入。如果沒有 cargo，可透過 `pnpm dev:live` 在 Docker 中運行即時服務。

| 指令 | 用途 |
| --- | --- |
| `pnpm check` | 型別檢查 |
| `pnpm test` | 執行測試；即時服務測試需要在 `live/` 中執行 `cargo build`，否則會略過 |
| `pnpm loadtest` | 單頁面 200 人並發壓測；需要在 `live/` 中執行 `cargo build --release` |
| `pnpm build` / `pnpm start` | 正式環境建置與執行 |
| `pnpm desktop` / `pnpm desktop:dist` | 執行 / 封裝桌面應用程式 |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Docker Compose |
| `pnpm db:generate` / `db:migrate` | 建立 / 套用資料庫遷移 |

Android 應用程式位於 `android/`；請參閱 [android/README.md](../../android/README.md)。發布流程說明見 [docs/RELEASE.md](../RELEASE.md)。

**翻譯：** 所有網頁文字皆位於 [`src/shared/i18n/en.json`](../../src/shared/i18n/en.json)（`src/shared/i18n/` 與 `android/` 中共有 27 種語言）；可在**設定，語言**中切換語言。

## 貢獻

歡迎透過 [issues](https://github.com/aiyu-ayaan/tasker/issues) 回報錯誤與提出想法。開發計畫公開於[開發看板](https://github.com/users/aiyu-ayaan/projects/4)。所有變更請透過 pull request 提交，並先執行 `pnpm check` 與 `pnpm test`。

## 基於 tomate_salat 的 Tasker 建構

Tasker 由 [**tomate_salat**](https://github.com/tomate-salat) 建立。應用程式的核心理念與主體功能皆源自他們的成果：包含發布與里程碑的規劃、技能樹、附帶預測的時間軸、相依關係圖、設計手冊、繪圖、MCP 端點以及 [Godot 外掛](https://github.com/tomate-salat/godot-tasker)。他們將其打造為一個專為獨立開發者設計、專注且精良的工具，並以 MIT 授權條款開源，這才使得本分支（fork）成為可能。謹致謝意。如果你喜歡這裡展示的內容，請去看看他們的原作。

<details>
<summary><b>本分支新增內容</b></summary>

本分支將這個單人工具擴展為支援多人與更多裝置。

| | 原版 | 本分支 |
| --- | --- | --- |
| 使用者 | 刻意設計為單帳號 | 多人帳號，各自擁有獨立專案 |
| 分享 | 無 | 可將專案或頁面分享給指定人員、所有帳號或任何持有連結的人；支援檢視或編輯 |
| 語言 | 德語 | 英語，並將所有網頁介面文字集中在一個檔案中 |
| 用戶端 | 網頁 | 網頁、桌面端（Linux、Windows）以及適用於手機與平板的原生 Android 應用程式 |
| 筆記 | 任務描述與設計手冊 | 還有支援 `/` 選單、分欄、標註框、方程式等的巢狀頁面 |
| 協同寫作 | 分頁與裝置間保持同步 | 多人在同一文字中協作，附帶游標顯示；離線編輯會自動合併 |
| 專案 | 扁平結構 | 支援子專案，各自擁有圖示；可用於任務、筆記或兩者；可選加密 |
| 託管 | `npm`，託管於 Railway | 適用於 amd64 與 arm64 的 Docker 映像檔，`pnpm` |
| 發布 | 從原始碼執行 | 透過 GitHub Actions 產生的安裝程式、簽署 APK 與映像檔 |

</details>

## 授權條款

[MIT](../../LICENSE)。原作版權所有 © 2026 [tomate_salat](https://github.com/tomate-salat)。
