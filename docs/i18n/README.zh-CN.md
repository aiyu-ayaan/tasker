<div align="center">

<img src="../brand/app-icon.svg" alt="Tasker 徽标" width="96" />

# Tasker

一个自托管的项目管理工具，集成了任务、里程碑、发布、设计手册和笔记。<br />
提供网页端、桌面端和原生 Android 应用，离线也能持续工作。<br />
独自工作？从下一个版本起，桌面应用还将支持无服务器运行。

[![Latest release](https://img.shields.io/github/v/release/aiyu-ayaan/tasker?include_prereleases&label=version&logo=github)](https://github.com/aiyu-ayaan/tasker/releases)
[![License: MIT](https://img.shields.io/github/license/aiyu-ayaan/tasker)](../../LICENSE)

**下载：** [Windows](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) · [Linux](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) · [Android](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) · [Docker](#运行你的服务器)

[全部下载](#下载) · [运行你的服务器](#运行你的服务器) · [功能特性](#功能特性) · [AI 代理](#ai-代理) · [界面截图](#界面截图) · [开发](#开发)

**语言：** [English](../../README.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Bahasa Indonesia](README.id.md) · [العربية](README.ar.md) · [Français](README.fr.md) · [Русский](README.ru.md) · [Deutsch](README.de.md) · [Türkçe](README.tr.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Italiano](README.it.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · 简体中文 · [繁體中文](README.zh-TW.md) · [Polski](README.pl.md) · [বাংলা](README.bn.md) · [தமிழ்](README.ta.md) · [తెలుగు](README.te.md) · [मराठी](README.mr.md) · [ગુજરાતી](README.gu.md) · [ಕನ್ನಡ](README.kn.md) · [മലയാളം](README.ml.md) · [ਪੰਜਾਬੀ](README.pa.md) · [اردو](README.ur.md)

<img src="../tasker-launch.gif" alt="Tasker 发布短片：从直播聊天室到成品应用" width="288" />

</div>

更新前请备份你的数据。

![项目规划：发布版本、里程碑与任务](../screenshots/web-plan.png)

服务端仅包含两个容器和两个 SQLite 文件，可在 Raspberry Pi 上运行。网页客户端使用 React，服务端使用
Node 与 Hono，实时协作编辑使用 Rust，桌面应用使用 Electron，Android 应用使用 Kotlin 与 Compose。

## 快速开始

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
echo "LIVE_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d --build
```

打开 `http://localhost:3000` 并创建第一个账号，它将成为管理员。如需在其他机器上部署、使用预构建镜像或配置 TLS，请参阅[运行你的服务器](#运行你的服务器)。

## 功能特性

### 规划

- 里程碑与任务支持任意深度的嵌套，带有状态、优先级、标签和标记
- 发布版本支持逐项勾选渠道，并根据已完成的任务自动生成更新日志
- 支持列表或卡片视图、技能树，以及根据你的进度进行预测的时间线
- 任务、里程碑和发布版本之间的依赖关系，以图表形式展示
- 搜索（`/` 或 Ctrl+K）、撤销，以及可一键恢复或清空的回收站

### 写作

- 任务旁边的设计手册：编号章节、核心原则（pillars）、术语表、待决问题、决策记录和目录；支持导出为 PDF 或 Markdown
- 支持链接到任务（`$142`）的嵌套笔记页面；可在规划旁打开页面，或在页面旁打开任务
- 支持清单、图片、文件和 Excalidraw 绘图的 Markdown
- 用文本编写的图表（Mermaid）：流程图、架构图、时序图、数据库等，拥有带文件夹的专属标签页；AI 代理也能编写
- 网址会自动转为链接，并附带目标页面的预览

### 协作

- 分享项目（可挑选链接或受邀成员能看到的子项目）或单个页面，并可随时收回为私密；同一页面最多支持 200 人同时编写
- 更改会实时显示在所有已打开的设备上，无需刷新页面
- 支持邮箱和密码、Google、GitHub 或 Microsoft 登录，并可绑定到同一个账号

### 加密与备份

- 加密项目：文本、图片和文件均以密封状态存储。除“询问 AI”外，其余功能均可正常使用
- 按计划自动备份整个服务器，备份失败时会发送通知（[docs/BACKUP.md](../BACKUP.md)）
- 将单个项目保存在你自己的 GitHub 仓库中（私有或公开、明文或加密），并可从仓库恢复（[docs/GITHUB.md](../GITHUB.md)）

## AI 代理

Tasker 提供 MCP 端点。Claude Code、Antigravity、Codex、GitHub Copilot、OpenCode 等工具均可操作项目、页面、任务、发布版本、设计手册和文件，并附带将整个文件夹迁移进来的指南。各代理的就绪命令位于**设置，AI 代理**。

[Tasker 代理插件](../../agent-plugin/README.md)添加了会话启动钩子（hook），为代理提供将计划、任务、决策和文档写入 Tasker 的规则。在 Claude Code 中安装：

```sh
claude plugin marketplace add aiyu-ayaan/tasker
claude plugin install tasker-agent@tasker-agent
```

### 起步提示词

请先连接 MCP 端点。然后在仓库目录中打开你的代理并粘贴以下任一提示词。两者均已在未使用插件的情况下，使用 Claude Sonnet 在小型示例仓库中测试通过。

**初始化项目**

```text
Set up this repository in Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, fields, markdown) and call `list_projects`. Reuse the project of this repository if there is one, else create it with mode `both`.
2. From the README, docs and code, add a page "Status and now", a page "Decisions", design book sections (what it is, parts, features, global rules, visual design) and a task for each piece of work that is still open.
3. Do not invent dates, versions or decisions. Copy no secrets or .env values. Change nothing in the repository except adding the Tasker project name and ID to AGENTS.md.
4. At the end, list what you created and what you left empty, with the reason.
```

**将现有项目迁入 Tasker**

代理会先展示它的计划。回复“yes”或说明需要修改的地方。

```text
Move this project's docs and TODO lists into Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, migrate, fields, markdown) and look at the folder. Tell me what you found and the structure you intend, and wait for my yes before you create anything.
2. Documentation becomes pages with the full text, not summarised. TODO lists and roadmaps become milestones and tasks; ticked lines are done.
3. Never copy .env files, keys or passwords. Delete and change nothing in the repository.
4. At the end, compare what you created with the files you read and say what you left out.
```

编辑器中还内置了由管理员指定服务的“询问 AI”、原作者开发的 [Godot 插件](https://github.com/tomate-salat/godot-tasker)，以及从 Codecks CSV 导出文件导入的功能。

## 界面截图

截图中的所有数据均为模拟数据（`pnpm demo`）。

**网页与桌面端**

<p>
  <img src="../screenshots/web-overview.png" width="49%" alt="概览：最新页面旁正在进行的工作" />
  <img src="../screenshots/web-plan-light.png" width="49%" alt="浅色主题：带有侧边页面的规划视图" />
  <img src="../screenshots/web-skill-tree.png" width="49%" alt="技能树" />
  <img src="../screenshots/web-timeline.png" width="49%" alt="带预测功能的时间线" />
  <img src="../screenshots/web-design-book.png" width="49%" alt="设计手册：按成熟度划分的章节" />
  <img src="../screenshots/web-note.png" width="49%" alt="包含清单和表格的笔记页面" />
</p>

**Android**

<p>
  <img src="../screenshots/android-overview.png" width="19%" alt="Android：概览" />
  <img src="../screenshots/android-plan.png" width="19%" alt="Android：规划" />
  <img src="../screenshots/android-timeline.png" width="19%" alt="Android：时间线" />
  <img src="../screenshots/android-design-book.png" width="19%" alt="Android：设计手册" />
  <img src="../screenshots/android-projects.png" width="19%" alt="Android：项目" />
</p>

## 下载

| 平台 | 下载 | 系统要求 |
| --- | --- | --- |
| Windows | [安装程序 (.exe)](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) | Windows 10 或更高版本，64 位 |
| Linux | [AppImage](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) | x86_64 |
| Android | [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) | Android 8.0 或更高版本 |
| 服务器 | [Docker 镜像](#运行你的服务器) | amd64 或 arm64 |

旧版本和发布说明位于 [Releases](https://github.com/aiyu-ayaan/tasker/releases)。Android 应用在首次启动时会询问你的服务器地址。

### 使用或不使用服务器

自 0.0.1-alpha.5 之后的版本起，桌面应用在首次启动时会询问你的使用方式。该版本及更早版本需要连接服务器。

| | 在此电脑上 | 连接服务器 |
| --- | --- | --- |
| 适用对象 | 单人使用，无需账号 | 多人协作 |
| 你的数据 | 存放在此电脑的文件夹中 | 存放在服务器上 |
| 任务、规划、页面、图表、设计手册 | 支持 | 支持 |
| AI、GitHub 同步、通过 MCP 使用代理 | 支持，在“设置”中配置 | 支持，AI 和 GitHub 由管理员配置 |
| 分享、协同写作、网页端与 Android | 不支持 | 支持 |
| 自动备份 | 不支持：关闭 Tasker 后复制其文件夹（服务器菜单，“打开此电脑的数据文件夹”） | 支持 |

之后可以在“服务器”菜单中更改此模式。项目不会在两种模式之间自动迁移。

### 更新

客户端应用在启动时会检查新版本，并在你确认后安装（AppImage、Windows 安装程序和 APK）。你可以在“设置”中关闭自动检查，或选择 alpha、beta 或 stable 通道。网页端仅提示服务器有更新版本。

### Linux 桌面端 (x86_64)

无需 root 权限即可安装或更新：

```bash
curl -fsSL https://raw.githubusercontent.com/aiyu-ayaan/tasker/master/scripts/install-desktop.sh | sh
```

脚本会优先获取最新的 stable 版本，其次是 beta，再次是 alpha。

```bash
# ... | sh -s -- --channel alpha    every build
# ... | sh -s -- --check            show the installed and newest version
# ... | sh -s -- --uninstall        remove it; settings are kept
```

如果启动较慢，请安装 `fuse3`。

### Windows

下载[安装程序](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe)并运行。

### Android (8.0 或更高版本)

下载 [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) 并允许安装。尚未测试的功能列在 [issue #4](https://github.com/aiyu-ayaan/tasker/issues/4) 中。

## 运行你的服务器

服务端提供两个镜像，支持 amd64 和 arm64（可在 Raspberry Pi 上运行）：
`ghcr.io/aiyu-ayaan/tasker` 和 `ghcr.io/aiyu-ayaan/tasker-live`。

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
```

在 `.env` 中设置 `LIVE_SECRET`（`openssl rand -hex 32`）。如需使用已发布的镜像，请添加 `docker-compose.override.yml`：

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

打开 `http://<host>:3000` 并创建第一个账号，它将成为管理员。请在启动后立即操作，因为在此之前任何能访问服务器的人都可以创建该账号。

| `.env` 中的变量 | 默认值 | 作用 |
| --- | --- | --- |
| `TASKER_PORT` | 3000 | 应用端口，用户唯一需要访问的端口 |
| `LIVE_PORT` | 3001 | 实时服务端口，仅限本机访问 |
| `TASKER_INSECURE_COOKIE` | 0 | 设为 `1` 允许通过纯 http 登录 |
| `BACKUP_KEY` | 无 | 用于加密备份。未设置则无法进行备份。请将其妥善保存在另一处 |
| `SERVER_KEY` | 由服务器生成 | 用于密封数据库中的加密项目密钥和 AI 提供商密钥 |

<details>
<summary><b>备份、加密、AI、反向代理以及不使用 Docker 运行</b></summary>

**备份**位于 `/admin` 的“备份”页面：按计划将所有内容打包为一个加密的 zip 文件，发送至文件夹、S3、WebDAV 或 Google Drive，并通过 Telegram、ntfy、Gotify、Discord、Slack 或 webhook 发送通知。需要设置 `BACKUP_KEY`。配置、恢复和迁移到另一台服务器的方法请参阅 [docs/BACKUP.md](../BACKUP.md)。每个人也可以将单个项目保存在自己的 GitHub 仓库中（明文或加密）：[docs/GITHUB.md](../GITHUB.md)。不需要 Postgres 或 Redis。

加密项目会在用户登录的每台设备上打开，因为服务器保管着它们的密钥。服务器使用 `SERVER_KEY` 或数据库旁的 `server.key` 文件将其密封。只有数据库的人无法读取任何内容；同时拥有两者或运行服务器的人可以读取。如果丢失该密钥，加密项目将无法再打开。管理面板生成的备份中包含该密钥，并使用 `BACKUP_KEY` 加密。

**AI** 在管理员于 `/admin` 完成配置前处于关闭状态：从约 290 个服务中选择一个（OpenAI、Anthropic、Google、NVIDIA、OpenRouter、OpenCode Zen、Ollama 等，或任何兼容 OpenAI 协议的地址），输入密钥，从带价格的列表中选择模型，并设置每人每天的提问次数上限。配置多个服务时，其中一个失败会自动由下一个接替应答。配置完成后，编辑器中才会出现“询问 AI”。用户提问的文本及其所在页面的标题会发送给该服务；加密项目的文本永远不会发送。同一页面还会显示每位用户的 token 消耗量。

**随时随地访问**需要通过带 TLS 的反向代理（Caddy、nginx、Cloudflare Tunnel）。代理必须为 `/live` 转发 WebSocket；nginx 需要配置 `Upgrade` 和 `Connection` 请求头。若未启用实时服务，请勿对 `/api/events` 进行缓冲。

登录 Cookie 需要 https（localhost 除外）。使用 `TASKER_INSECURE_COOKIE=1` 时，密码和会话将以明文传输，因此仅可在受信任的网络中使用。

**不使用 Docker：** 在持久化磁盘上配置 `NODE_ENV=production` 和 `DATABASE_PATH`，然后执行 `pnpm build` 和 `pnpm start`。如需协同写作，还需使用相同的 `LIVE_SECRET` 运行 `live/` 中的程序，并通过 `LIVE_URL`（默认 `http://127.0.0.1:3001`）让 Tasker 指向它。图片存储在数据库旁，或通过 `AWS_*` 变量存储在兼容 S3 的存储中。

</details>

## 整体架构

![网页、桌面与 Android 应用及工具均与 Tasker 服务器通信；服务器将数据保存在 SQLite 和文件夹或 S3 中，将实时写作转发给 Rust 服务器，仅在用户配置时才连接其他服务](../architecture.svg)

- **单一入口。** 应用和工具只与 Tasker 服务器通信。服务器将实时写作转发给 Rust 服务器，浏览器永远不会直接访问它。
- **轻量运行。** 只需两个容器和两个 SQLite 文件。虚线框中的所有组件均为可选项。

## 后台运行机制

无需人工启动或值守。它们随服务器或应用一同启动，并在重启或断线后自动恢复，除非文中另有说明。

![四行流程：应用内从点击到服务器再返回的队列、按计划备份到各个位置、等待轮次推送到 GitHub 的已更改项目，以及服务器的定时器](../background.svg)

<details>
<summary><b>队列、备份、GitHub 与定时器详情</b></summary>

### 应用中的队列

你的操作会立即显示在屏幕上；应用会按你操作的顺序从队列中逐一发送到服务器。在网页和桌面端，这包括创建、编辑、移动、排序、分组、归档、删除和撤销。Android 端也是如此。

| 发生的情况 | 应用的处理方式 |
| --- | --- |
| 服务器接受请求 | 无需额外提示。队列清空后，应用会加载一次当前状态 |
| 无网络连接，或服务器正在启动 | 提示状态并保留请求，2 秒后重试，随后 4 秒、8 秒直至最多 1 分钟；网络恢复时立即发送 |
| 服务器拒绝请求 | 该条目会退回，并附带说明原因的消息 |
| 响应在传输途中丢失 | 应用使用相同的键重新请求，服务器直接返回结果而不重复执行 |
| 他人修改了同一任务的其他部分 | 双方的更改都会保留。文本和标签中的更改会合并 |
| 他人修改了同一任务的相同部分 | 保留对方的更改，并弹出消息提示 |
| 在发送前点击“撤销” | 该操作会从队列中移除，服务器不会收到任何记录 |
| 在发送后点击“撤销” | 回退操作同样会进入队列发送 |

不进入队列的操作：图片及其文件夹、绘图、复制、转换以及从归档恢复。它们会等待队列清空，且需要网络连接。

队列和一份数据副本保存在本地设备上：应用在离线状态下也能打开，尚未发送的操作在关闭应用后依然保留。在纯 http 的浏览器中，加密项目不会包含在该本地副本中。

### 服务器备份

服务器每 30 秒检查一次计划。同一时间只运行一个备份或恢复任务。如果服务器在预定时间处于关闭状态，恢复运行后会补做一次备份。你添加的每个位置都会收到一份副本，旧备份按你设定的数量自动清理，你的通知渠道也会收到消息。详情见 [docs/BACKUP.md](../BACKUP.md)。

### GitHub 上的项目

只有服务器会向 GitHub 推送，应用绝不直接推送，从而避免两台设备重复提交相同的 commit。服务器每分钟检查一次到期项目，每次推送一个项目。

- **何时推送：** 每小时、每 6 小时或每天，每发生 10、25 或 100 次更改后，或仅在你点击“立即同步”时。
- **避免过于频繁：** 单个项目自动同步间隔不少于 15 分钟，手动点击按钮间隔不少于 2 分钟，且每人每小时最多写入 300 项。这样可以防止被 GitHub 判定为垃圾操作。
- **出错后：** 先等待 15 分钟，然后 30 分钟，再 1 小时，最多延长至一天。

详情见 [docs/GITHUB.md](../GITHUB.md)。

### 服务器上的实时定时器

| 项目 | 频率 |
| --- | --- |
| 将输入内容发送给同一文本中的所有人 | 每 50 ms 收集一次 |
| 其他人的光标位置 | 每 100 ms 收集一次 |
| 正在编写的文本保存到主数据库 | 最后一次按键后 2 秒，最迟不超过 10 秒 |
| 已打开连接的心跳信号 | 每 25 秒 |
| 关闭已退出登录用户的连接 | 每 15 秒 |
| 将图片与文件夹或 S3 核对同步 | 更改后立即执行，失败项每 5 分钟重试 |
| 备份计划 | 每 30 秒 |
| GitHub：检查到期项目 | 每分钟 |

如需从外部监控服务器状态，请访问 Tasker 的 `/api/health`；实时服务仅在本机响应 `/health`。

</details>

## 账号与安全

<details>
<summary><b>注册、角色、密码与锁定</b></summary>

- 在管理员于 `/admin` 关闭注册之前，任何能访问服务器的人都可以创建账号。
- 每位用户只能看到自己的项目和被分享的项目。管理员还可以看到用户列表和图片设置。
- 密码使用 Argon2id 哈希存储，会话使用 HttpOnly Cookie 存储（勾选“保持登录”时有效期为 90 天）。
- 按生效的最高角色权限执行：查看、编辑（更改、添加和将内部内容移入回收站）或所有者（分享、将项目移入回收站、永久删除）。页面权限跟随其所属项目和上级页面。
- 没有账号的访客最多只能修改已分享页面的文本，绝不能修改任务。
- 可将 Google、GitHub 或 Microsoft 绑定到现有账号，即使邮箱不同也可以：在首次使用对应密码登录时绑定，或之后在设置中绑定。系统绝不会仅因邮箱相同就自动合并两个账号。
- 访问令牌（access token）拥有的权限绝不会超过创建它的人，且初始没有任何权限：AI 代理可以读取、创建、编辑或删除的内容，需在“设置，AI 代理”中按项目单独配置。代理可以在那里申请访问权限。
- 使用数据与反馈默认关闭。如果你有自己的 [Dwell](https://github.com/aiyu-ayaan/Dwell) 服务器，可以在 `/admin` 中开启。系统会先征求每位用户的同意，用户也可在设置中一次性关闭所有设备上的使用数据收集。标题、文本、姓名和邮箱绝不会被发送，加密项目也不会统计任何数据。
- 连续 10 次登录失败后将锁定 15 分钟。同一地址每小时最多创建 5 个账号。
- 忘记密码：管理员可在 `/admin` 生成一次性重置链接。若是管理员自己的密码，可运行 `docker compose exec tasker node dist/server/index.js reset-password` 打印该链接。
- **从单账号版本迁移：** 你的账号将成为管理员并保留所有项目。请先备份数据库；迁移后旧版本将无法再打开该数据库。

</details>

## 开发

需要 Node 22+、pnpm（`corepack enable`），以及用于实时编辑的 Rust。

```bash
pnpm install
cp .env.example .env
pnpm dev                  # open http://localhost:5173
```

`pnpm demo` 会在独立数据库中加载示例数据（5 个项目，约 5,000 个任务）并启动。使用 `demo@example.com` / `demo-password-1234` 登录。如果没有 cargo，可通过 `pnpm dev:live` 在 Docker 中运行实时服务。

| 命令 | 用途 |
| --- | --- |
| `pnpm check` | 类型检查 |
| `pnpm test` | 运行测试；实时服务测试需要在 `live/` 中执行 `cargo build`，否则会跳过 |
| `pnpm loadtest` | 单页面 200 人并发压测；需要在 `live/` 中执行 `cargo build --release` |
| `pnpm build` / `pnpm start` | 生产环境构建与运行 |
| `pnpm desktop` / `pnpm desktop:dist` | 运行 / 打包桌面应用 |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Docker Compose |
| `pnpm db:generate` / `db:migrate` | 创建 / 应用数据库迁移 |

Android 应用位于 `android/`；请参阅 [android/README.md](../../android/README.md)。发布流程说明见 [docs/RELEASE.md](../RELEASE.md)。

**翻译：** 所有网页文本均位于 [`src/shared/i18n/en.json`](../../src/shared/i18n/en.json)（`src/shared/i18n/` 和 `android/` 中共有 27 种语言）；可在**设置，语言**中切换语言。

## 贡献

欢迎通过 [issues](https://github.com/aiyu-ayaan/tasker/issues) 提交漏洞报告和想法。开发计划公开在[开发看板](https://github.com/users/aiyu-ayaan/projects/4)上。所有更改请通过 pull request 提交，并先运行 `pnpm check` 和 `pnpm test`。

## 基于 tomate_salat 的 Tasker 构建

Tasker 由 [**tomate_salat**](https://github.com/tomate-salat) 创建。应用的核心理念与主体功能均源自他们的成果：包含发布与里程碑的规划、技能树、带预测的时间线、依赖关系图、设计手册、绘图、MCP 端点以及 [Godot 插件](https://github.com/tomate-salat/godot-tasker)。他们将其打造为一个面向独立开发者、专注且设计精良的工具，并以 MIT 许可证开源，这才使得本分支（fork）成为可能。谨致谢意。如果你喜欢这里展示的内容，请去看看他们的原作。

<details>
<summary><b>本分支新增内容</b></summary>

本分支将这个单人工具扩展为支持多人和更多设备。

| | 原版 | 本分支 |
| --- | --- | --- |
| 用户 | 刻意设计为单账号 | 多人账号，各自拥有独立项目 |
| 分享 | 无 | 可将项目或页面分享给指定人员、所有账号或任何持有链接的人；支持查看或编辑 |
| 语言 | 德语 | 英语，并将所有网页界面文本集中在一个文件中 |
| 客户端 | 网页 | 网页、桌面端（Linux、Windows）以及适用于手机和平板的原生 Android 应用 |
| 笔记 | 任务描述和设计手册 | 还有支持 `/` 菜单、分栏、标注框、公式等的嵌套页面 |
| 协同写作 | 标签页与设备间保持同步 | 多人在同一文本中协作，带光标显示；离线编辑会自动合并 |
| 项目 | 扁平结构 | 支持子项目，各自拥有图标；可用于任务、笔记或两者；可选加密 |
| 托管 | `npm`，托管在 Railway | 适用于 amd64 和 arm64 的 Docker 镜像，`pnpm` |
| 发布 | 从源码运行 | 通过 GitHub Actions 生成的安装程序、签名 APK 和镜像 |

</details>

## 许可证

[MIT](../../LICENSE)。原作版权所有 © 2026 [tomate_salat](https://github.com/tomate-salat)。
