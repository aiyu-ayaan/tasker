<div align="center">

<img src="../brand/app-icon.svg" alt="Tasker 로고" width="96" />

# Tasker

작업, 마일스톤, 릴리스, 디자인 북, 노트를 갖춘 셀프 호스팅 프로젝트 관리자입니다.<br />
연결 없이도 계속 작동하는 웹, 데스크톱, 네이티브 Android 앱을 제공합니다.<br />
혼자 작업하시나요? 다음 릴리스부터는 데스크톱 앱을 서버 없이도 실행할 수 있습니다.

[![Latest release](https://img.shields.io/github/v/release/aiyu-ayaan/tasker?include_prereleases&label=version&logo=github)](https://github.com/aiyu-ayaan/tasker/releases)
[![License: MIT](https://img.shields.io/github/license/aiyu-ayaan/tasker)](../../LICENSE)

**다운로드:** [Windows](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) · [Linux](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) · [Android](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) · [Docker](#서버-실행하기)

[모든 다운로드](#다운로드) · [서버 실행하기](#서버-실행하기) · [기능](#기능) · [AI 에이전트](#ai-에이전트) · [스크린샷](#스크린샷) · [개발](#개발)

**언어:** [English](../../README.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Bahasa Indonesia](README.id.md) · [العربية](README.ar.md) · [Français](README.fr.md) · [Русский](README.ru.md) · [Deutsch](README.de.md) · [Türkçe](README.tr.md) · [日本語](README.ja.md) · 한국어 · [Italiano](README.it.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Polski](README.pl.md) · [বাংলা](README.bn.md) · [தமிழ்](README.ta.md) · [తెలుగు](README.te.md) · [मराठी](README.mr.md) · [ગુજરાતી](README.gu.md) · [ಕನ್ನಡ](README.kn.md) · [മലയാളം](README.ml.md) · [ਪੰਜਾਬੀ](README.pa.md) · [اردو](README.ur.md)

<img src="../tasker-launch.gif" alt="Tasker 출시 영상: 스트리밍 채팅에서 완성된 앱까지" width="288" />

</div>

업데이트하기 전에 데이터를 백업하세요.

![프로젝트 계획: 릴리스, 마일스톤 및 작업](../screenshots/web-plan.png)

서버는 두 개의 SQLite 파일이 있는 두 개의 컨테이너로 구성되며 Raspberry Pi에서도 실행됩니다. 웹 클라이언트는 React, 서버는 Hono를 사용한 Node, 실시간 편집은 Rust, 데스크톱 앱은 Electron, Android 앱은 Compose를 사용한 Kotlin으로 제작되었습니다.

## 빠른 시작

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
echo "LIVE_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d --build
```

`http://localhost:3000`을 열고 첫 번째 계정을 만드세요. 해당 계정이 관리자가 됩니다. 다른 기기, 준비된 이미지 및 TLS에 대해서는 [서버 실행하기](#서버-실행하기)를 참조하세요.

## 기능

### 계획

- 상태, 우선순위, 레이블, 마크와 함께 원하는 만큼 깊이 중첩할 수 있는 마일스톤 및 작업
- 체크할 수 있는 채널과 완료된 작업으로 생성되는 변경 로그를 갖춘 릴리스
- 목록 또는 카드, 스킬 트리, 속도를 기반으로 예측하는 타임라인 형태의 계획
- 그래프로 표시되는 작업, 마일스톤 및 릴리스 간의 종속성
- 검색(`/` 또는 Ctrl+K), 실행 취소, 버튼 하나로 복원하거나 비울 수 있는 휴지통

### 글쓰기

- 작업 옆에 있는 디자인 북: 번호가 매겨진 섹션, 핵심 원칙(pillars), 용어집, 미결 질문, 결정 사항 및 카탈로그; PDF 또는 Markdown으로 내보내기 가능
- 작업(`$142`)에 대한 링크가 있는 중첩된 노트 페이지; 계획 옆에 페이지를, 페이지 옆에 작업을 열 수 있음
- 체크리스트, 이미지, 파일 및 Excalidraw 드로잉을 지원하는 Markdown
- 텍스트로 작성하는 다이어그램(Mermaid): 플로차트, 아키텍처, 시퀀스, 데이터베이스 등을 폴더가 있는 전용 탭에서 관리; AI 에이전트도 작성 가능
- 주소를 입력하면 링크로 변환되며 해당 페이지의 미리 보기를 제공

### 협업

- 프로젝트(링크나 추가된 사용자가 볼 수 있는 하위 프로젝트 선택 가능) 또는 단일 페이지를 공유하고 다시 비공개로 전환; 한 페이지에서 최대 200명이 동시에 작성 가능
- 새로고침 없이 열려 있는 모든 기기에 변경 사항이 표시됨
- 이메일과 비밀번호, Google, GitHub 또는 Microsoft로 로그인하고 하나의 계정에 연결

### 암호화 및 백업

- 암호화된 프로젝트: 텍스트, 그림 및 파일이 봉인되어 저장됨. "AI에게 묻기"를 제외한 모든 기능이 작동함
- 예약된 일정에 따라 전체 서버를 백업하며 실패 시 알림 전송([docs/BACKUP.md](../BACKUP.md))
- 비공개 또는 공개, 읽기 가능 또는 암호화된 상태로 나만의 GitHub 리포지토리에 프로젝트를 보관하고 거기에서 복원 가능([docs/GITHUB.md](../GITHUB.md))

## AI 에이전트

Tasker에는 MCP 엔드포인트가 있습니다. Claude Code, Antigravity, Codex, GitHub Copilot, OpenCode 등이 프로젝트, 페이지, 작업, 릴리스, 디자인 북 및 파일과 함께 작동하며 전체 폴더를 옮기는 가이드도 제공됩니다. 각 에이전트에 바로 사용할 수 있는 명령어는 **설정, AI 에이전트**에 있습니다.

[Tasker 에이전트 플러그인](../../agent-plugin/README.md)은 세션 시작 훅을 추가합니다. 에이전트에게 계획, 작업, 결정 사항 및 문서를 Tasker에 작성하는 규칙을 제공합니다. Claude Code에서 설치:

```sh
claude plugin marketplace add aiyu-ayaan/tasker
claude plugin install tasker-agent@tasker-agent
```

### 시작하기 위한 프롬프트

먼저 MCP 엔드포인트를 연결하세요. 그런 다음 리포지토리에서 에이전트를 열고 다음 중 하나를 붙여넣으세요. 두 프롬프트 모두 플러그인 없이 작은 예제 리포지토리에서 Claude Sonnet으로 테스트되었습니다.

**프로젝트 설정하기**

```text
Set up this repository in Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, fields, markdown) and call `list_projects`. Reuse the project of this repository if there is one, else create it with mode `both`.
2. From the README, docs and code, add a page "Status and now", a page "Decisions", design book sections (what it is, parts, features, global rules, visual design) and a task for each piece of work that is still open.
3. Do not invent dates, versions or decisions. Copy no secrets or .env values. Change nothing in the repository except adding the Tasker project name and ID to AGENTS.md.
4. At the end, list what you created and what you left empty, with the reason.
```

**기존 프로젝트를 Tasker로 옮기기**

에이전트가 먼저 계획을 보여줍니다. "yes"라고 답하거나 변경할 내용을 말하세요.

```text
Move this project's docs and TODO lists into Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, migrate, fields, markdown) and look at the folder. Tell me what you found and the structure you intend, and wait for my yes before you create anything.
2. Documentation becomes pages with the full text, not summarised. TODO lists and roadmaps become milestones and tasks; ticked lines are done.
3. Never copy .env files, keys or passwords. Delete and change nothing in the repository.
4. At the end, compare what you created with the files you read and say what you left out.
```

에디터에는 관리자가 선택한 서비스를 사용하는 "AI에게 묻기", 원작자가 만든 [Godot 플러그인](https://github.com/tomate-salat/godot-tasker), Codecks CSV 내보내기에서 가져오는 기능도 있습니다.

## 스크린샷

그림의 모든 데이터는 가상의 데이터입니다(`pnpm demo`).

**웹 및 데스크톱**

<p>
  <img src="../screenshots/web-overview.png" width="49%" alt="개요: 최신 페이지 옆의 진행 중인 작업" />
  <img src="../screenshots/web-plan-light.png" width="49%" alt="라이트 테마: 옆에 페이지가 있는 계획" />
  <img src="../screenshots/web-skill-tree.png" width="49%" alt="스킬 트리" />
  <img src="../screenshots/web-timeline.png" width="49%" alt="예측이 포함된 타임라인" />
  <img src="../screenshots/web-design-book.png" width="49%" alt="디자인 북: 성숙도별 섹션" />
  <img src="../screenshots/web-note.png" width="49%" alt="체크리스트와 표가 있는 노트 페이지" />
</p>

**Android**

<p>
  <img src="../screenshots/android-overview.png" width="19%" alt="Android: 개요" />
  <img src="../screenshots/android-plan.png" width="19%" alt="Android: 계획" />
  <img src="../screenshots/android-timeline.png" width="19%" alt="Android: 타임라인" />
  <img src="../screenshots/android-design-book.png" width="19%" alt="Android: 디자인 북" />
  <img src="../screenshots/android-projects.png" width="19%" alt="Android: 프로젝트" />
</p>

## 다운로드

| 플랫폼 | 다운로드 | 요구 사항 |
| --- | --- | --- |
| Windows | [설치 프로그램 (.exe)](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) | Windows 10 이상, 64비트 |
| Linux | [AppImage](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) | x86_64 |
| Android | [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) | Android 8.0 이상 |
| 서버 | [Docker 이미지](#서버-실행하기) | amd64 또는 arm64 |

이전 버전과 릴리스 노트는 [Releases](https://github.com/aiyu-ayaan/tasker/releases)에 있습니다. Android 앱은 처음 시작할 때 서버 주소를 묻습니다.

### 서버 사용 또는 미사용

0.0.1-alpha.5 이후 릴리스부터 데스크톱 앱은 처음 시작할 때 어떻게 사용할지 묻습니다. 해당 버전까지는 서버가 필요합니다.

| | 이 컴퓨터에서 | 서버와 함께 |
| --- | --- | --- |
| 대상 | 한 사람, 계정 없음 | 여러 사람 |
| 데이터 위치 | 이 컴퓨터의 폴더 | 서버 |
| 작업, 계획, 페이지, 다이어그램, 디자인 북 | 예 | 예 |
| AI, GitHub 동기화, MCP를 통한 에이전트 | 예, 설정에서 구성 | 예, AI 및 GitHub는 관리자가 구성 |
| 공유, 공동 작성, 웹 및 Android | 아니요 | 예 |
| 자동 백업 | 아니요: Tasker를 닫고 해당 폴더 복사(서버 메뉴, "이 컴퓨터의 데이터 폴더 열기") | 예 |

나중에 서버 메뉴에서 변경할 수 있습니다. 프로젝트는 한쪽에서 다른 쪽으로 자동으로 이동하지 않습니다.

### 업데이트

앱은 시작 시 새 릴리스를 확인하고 확인 후 설치합니다(AppImage, Windows 설치 프로그램 및 APK). 설정에서 이를 끄거나 alpha, beta, stable 채널을 선택할 수 있습니다. 웹 앱은 서버에 더 최신 버전이 있음을 알리기만 합니다.

### Linux 데스크톱 (x86_64)

root 권한 없이 설치 또는 업데이트:

```bash
curl -fsSL https://raw.githubusercontent.com/aiyu-ayaan/tasker/master/scripts/install-desktop.sh | sh
```

가장 최신 stable 릴리스를 가져오며, 없으면 beta, 없으면 alpha를 가져옵니다.

```bash
# ... | sh -s -- --channel alpha    every build
# ... | sh -s -- --check            show the installed and newest version
# ... | sh -s -- --uninstall        remove it; settings are kept
```

시작이 느리면 `fuse3`를 설치하세요.

### Windows

[설치 프로그램](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe)을 다운로드하여 실행하세요.

### Android (8.0 이상)

[APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk)를 다운로드하고 설치를 허용하세요. 아직 테스트되지 않은 항목은 [issue #4](https://github.com/aiyu-ayaan/tasker/issues/4)에 나열되어 있습니다.

## 서버 실행하기

서버는 amd64 및 arm64용 두 개의 이미지로 제공됩니다(Raspberry Pi에서도 작동):
`ghcr.io/aiyu-ayaan/tasker` 및 `ghcr.io/aiyu-ayaan/tasker-live`.

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
```

`.env`에 `LIVE_SECRET` (`openssl rand -hex 32`)를 설정하세요. 게시된 이미지를 사용하려면 `docker-compose.override.yml`을 추가하세요:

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

`http://<host>:3000`을 열고 첫 번째 계정을 만드세요. 이 계정이 관리자가 됩니다. 그전까지는 서버에 접속할 수 있는 누구나 계정을 만들 수 있으므로 시작 직후 바로 생성하세요.

| `.env`의 변수 | 기본값 | 역할 |
| --- | --- | --- |
| `TASKER_PORT` | 3000 | 앱 포트, 사용자에게 필요한 유일한 포트 |
| `LIVE_PORT` | 3001 | 라이브 서버 포트, 이 머신에서만 접근 가능 |
| `TASKER_INSECURE_COOKIE` | 0 | `1`이면 일반 http를 통한 로그인 허용 |
| `BACKUP_KEY` | 없음 | 백업을 암호화합니다. 없으면 백업이 생성되지 않습니다. 다른 곳에 보관하세요 |
| `SERVER_KEY` | 서버에서 생성 | 데이터베이스에서 암호화된 프로젝트의 키와 AI 제공자의 키를 봉인합니다 |

<details>
<summary><b>백업, 암호화, AI, 리버스 프록시 및 Docker 없이 실행하기</b></summary>

**백업**은 `/admin`의 백업 메뉴에서 설정합니다: 모든 내용을 담은 하나의 암호화된 zip 파일을 예약된 일정에 따라 폴더, S3, WebDAV 또는 Google Drive로 전송하고, Telegram, ntfy, Gotify, Discord, Slack 또는 웹훅으로 알림을 보냅니다. `BACKUP_KEY`가 필요합니다. 설정, 복원 및 다른 서버로 이전하는 방법: [docs/BACKUP.md](../BACKUP.md). 모든 사용자는 읽기 가능하거나 암호화된 형태로 개인 GitHub 리포지토리에 개별 프로젝트를 보관할 수도 있습니다: [docs/GITHUB.md](../GITHUB.md). Postgres나 Redis는 필요하지 않습니다.

서버가 암호화된 프로젝트의 키를 보관하므로 로그인한 모든 기기에서 암호화된 프로젝트가 열립니다. 서버는 `SERVER_KEY` 또는 데이터베이스 옆의 `server.key` 파일로 키를 봉인합니다. 데이터베이스만 가진 사람은 아무것도 읽을 수 없지만, 둘 다 가지거나 서버를 실행하는 사람은 읽을 수 있습니다. 해당 키를 분실하면 암호화된 프로젝트를 더 이상 열 수 없습니다. 관리자 패널의 백업에는 `BACKUP_KEY`로 암호화된 상태로 이 키가 포함됩니다.

**AI**는 관리자가 `/admin`에서 설정하기 전까지 꺼져 있습니다: 약 290개 서비스(OpenAI, Anthropic, Google, NVIDIA, OpenRouter, OpenCode Zen, Ollama 등 또는 OpenAI 프로토콜을 지원하는 모든 주소) 중 하나를 선택하고, 키를 입력하고, 가격이 표시된 목록에서 모델을 고르고, 하루에 몇 번 질문할 수 있는지 설정하세요. 여러 서비스를 등록하면 하나가 실패할 때 다음 서비스가 응답합니다. 설정해야만 에디터에 "AI에게 묻기"가 나타납니다. 사용자가 질문하는 텍스트와 해당 페이지의 제목이 해당 서비스로 전송되며, 암호화된 프로젝트의 텍스트는 절대 전송되지 않습니다. 같은 페이지에서 각 사용자가 얼마나 많은 토큰을 사용했는지 확인할 수 있습니다.

**어디서나 접속하기** 위해 TLS가 적용된 리버스 프록시(Caddy, nginx, Cloudflare Tunnel)를 사용하세요. `/live`에 대해 WebSocket을 전달해야 하며, nginx에는 `Upgrade` 및 `Connection` 헤더가 필요합니다. 라이브 서버가 없는 경우 `/api/events`를 버퍼링하지 마세요.

로그인 쿠키는 https가 필요합니다(localhost는 예외). `TASKER_INSECURE_COOKIE=1`을 사용하면 비밀번호와 세션이 암호화되지 않은 상태로 전송되므로 신뢰할 수 있는 네트워크에서만 사용하세요.

**Docker 없이 실행:** 영구 디스크에 `NODE_ENV=production` 및 `DATABASE_PATH`를 설정하고 `pnpm build` 후 `pnpm start`를 실행하세요. 공동 작성을 위해서는 동일한 `LIVE_SECRET`로 `live/`의 프로그램도 실행하고 `LIVE_URL`(기본값 `http://127.0.0.1:3001`)로 Tasker가 이를 가리키게 하세요. 이미지는 데이터베이스 옆이나 `AWS_*` 변수를 통해 S3 호환 스토리지에 저장됩니다.

</details>

## 구성 방식

![웹, 데스크톱 및 Android 앱과 도구는 Tasker 서버와 통신하며, 서버는 데이터를 SQLite와 폴더 또는 S3에 보관하고 실시간 작성은 Rust 서버로 전달하며, 사용자가 설정한 경우에만 다른 서비스에 연결합니다](../architecture.svg)

- **하나의 주소.** 앱과 도구는 Tasker 서버하고만 통신합니다. 서버는 실시간 작성을 Rust 서버로 전달하며 브라우저는 Rust 서버에 직접 접근하지 않습니다.
- **가벼운 실행.** 두 개의 컨테이너와 두 개의 SQLite 파일만 있으면 됩니다. 점선 상자 안의 모든 항목은 선택 사항입니다.

## 백그라운드에서 실행되는 작업

사용자가 직접 시작하거나 감시할 필요가 없습니다. 서버나 앱과 함께 시작되며 텍스트에 별도로 명시되지 않은 한 재시작이나 연결 끊김 후에도 자동으로 재개됩니다.

![네 개의 행: 탭에서 서버로 갔다가 돌아오는 앱의 대기열, 일정에 따라 모든 위치로 가는 백업, 차례를 기다리며 GitHub로 가는 변경된 프로젝트, 그리고 서버의 타이머](../background.svg)

<details>
<summary><b>대기열, 백업, GitHub 및 타이머 상세 정보</b></summary>

### 앱의 대기열

수행한 작업은 화면에 즉시 표시되며, 앱은 작업한 순서대로 대기열에서 하나씩 서버로 전송합니다. 웹과 데스크톱에서는 생성, 편집, 이동, 정렬, 그룹화, 보관, 삭제 및 실행 취소가 이에 해당합니다. Android도 동일합니다.

| 상황 | 앱의 동작 |
| --- | --- |
| 서버가 수락함 | 추가로 표시될 내용 없음. 대기열이 비면 앱이 현재 상태를 한 번 불러옴 |
| 연결이 없거나 서버가 시작 중임 | 상태를 알리고 요청을 보관한 뒤 2초, 4초, 8초 순으로 최대 1분까지 재시도하며, 연결이 돌아오면 즉시 전송 |
| 서버가 거부함 | 이유를 알리는 메시지와 함께 항목이 되돌아옴 |
| 응답이 전송 중 유실됨 | 앱이 동일한 키로 다시 요청하며 서버는 중복 실행 없이 응답 |
| 다른 사람이 같은 작업의 다른 부분을 변경함 | 두 변경 사항 모두 유지됨. 텍스트와 레이블은 병합됨 |
| 다른 사람이 같은 부분을 변경함 | 상대방의 변경 사항이 유지되며 알림 메시지가 표시됨 |
| 전송되기 전에 실행 취소를 누름 | 대기열에서 제거되며 서버는 이를 알지 못함 |
| 전송된 후에 실행 취소를 누름 | 되돌리는 작업 역시 대기열을 통해 전송됨 |

대기열에 포함되지 않는 작업: 그림 및 폴더, 드로잉, 복제, 변환, 아카이브에서 복원. 이러한 작업은 대기열이 빌 때까지 기다리며 연결이 필요합니다.

대기열과 데이터 사본은 기기에 보관됩니다: 앱은 연결 없이도 열리며 아직 대기 중인 작업은 앱을 닫아도 유지됩니다. 일반 http를 사용하는 브라우저에서는 암호화된 프로젝트가 이 사본에서 제외됩니다.

### 서버 백업

서버는 30초마다 일정을 확인합니다. 한 번에 하나의 백업 또는 복원만 실행됩니다. 예정된 시간에 서버가 꺼져 있었다면 다시 켜졌을 때 백업을 한 번 실행합니다. 추가한 모든 위치에 사본이 저장되고, 설정한 개수에 따라 오래된 백업이 삭제되며, 설정한 채널로 메시지가 전송됩니다. 자세한 내용은 [docs/BACKUP.md](../BACKUP.md)를 참조하세요.

### GitHub의 프로젝트

두 기기가 같은 커밋을 두 번 만들지 않도록 앱이 아닌 서버만 GitHub로 전송합니다. 1분마다 보낼 항목을 확인하고 한 번에 하나의 프로젝트를 전송합니다.

- **시점:** 매시간, 6시간마다 또는 매일, 10개/25개/100개 변경 후, 또는 지금 동기화를 누를 때만.
- **과도한 전송 방지:** 프로젝트는 자동으로 최소 15분마다, 버튼으로는 최소 2분마다 전송되며, 각 사용자는 시간당 최대 300개 항목을 기록합니다. 이는 GitHub가 스패머로 간주하는 것을 방지합니다.
- **오류 발생 후:** 15분, 그다음 30분, 그다음 1시간, 최대 하루까지 대기합니다.

자세한 내용은 [docs/GITHUB.md](../GITHUB.md)를 참조하세요.

### 서버의 실시간 타이머

| 항목 | 주기 |
| --- | --- |
| 같은 텍스트에 있는 모든 사람에게 타이핑 전송 | 50 ms 동안 수집 |
| 다른 사람의 커서 | 100 ms 동안 수집 |
| 작성 중인 텍스트가 기본 데이터베이스에 저장됨 | 마지막 키 입력 후 2초, 늦어도 10초 후 |
| 열린 연결의 생존 신호 | 25초마다 |
| 로그아웃된 사용자의 연결 종료 | 15초마다 |
| 그림을 폴더 또는 S3와 대조 | 변경 직후 및 실패한 항목에 대해 5분마다 |
| 백업 일정 | 30초마다 |
| GitHub: 전송 대상 확인 | 매분 |

외부에서 서버를 모니터링하려면 Tasker의 `/api/health`를 호출하세요. 라이브 서버는 같은 머신에서만 `/health`로 응답합니다.

</details>

## 계정 및 보안

<details>
<summary><b>가입, 역할, 비밀번호 및 잠금</b></summary>

- 관리자가 `/admin`에서 가입을 닫기 전까지는 서버에 접속할 수 있는 누구나 계정을 만들 수 있습니다.
- 모든 사람은 자신의 프로젝트와 공유된 프로젝트만 볼 수 있습니다. 관리자는 추가로 사용자 목록과 이미지 설정을 볼 수 있습니다.
- 비밀번호는 Argon2id 해시로 저장되며, 세션은 HttpOnly 쿠키("로그인 유지" 선택 시 90일)로 저장됩니다.
- 적용되는 가장 높은 역할이 우선합니다: 보기, 편집(내부 항목 변경, 추가 및 휴지통 이동) 또는 소유자(공유, 프로젝트 휴지통 이동, 영구 삭제). 페이지는 해당 프로젝트와 상위 페이지를 따릅니다.
- 계정이 없는 사람은 공유된 페이지의 텍스트만 변경할 수 있으며 작업은 절대 변경할 수 없습니다.
- Google, GitHub 또는 Microsoft를 기존 계정에 연결할 수 있으며 다른 이메일로도 가능합니다: 비밀번호로 첫 로그인할 때 또는 나중에 설정에서 연결하세요. 이메일이 같다고 해서 두 계정이 자동으로 합쳐지지는 않습니다.
- 액세스 토큰은 이를 생성한 사람보다 더 많은 권한을 갖지 않으며 처음에는 권한이 없습니다: AI 에이전트가 읽고, 만들고, 편집하거나 삭제할 수 있는 범위는 설정, AI 에이전트에서 프로젝트별로 지정합니다. 에이전트는 거기에서 접근 권한을 요청할 수 있습니다.
- 사용 데이터 및 피드백은 꺼져 있습니다. 자체 [Dwell](https://github.com/aiyu-ayaan/Dwell) 서버가 있다면 `/admin`에서 켤 수 있습니다. 각 사용자에게 먼저 동의를 구하며 사용자는 설정에서 모든 기기의 사용 데이터를 한 번에 끌 수 있습니다. 제목, 텍스트, 이름, 이메일은 절대 전송되지 않으며 암호화된 프로젝트에서는 아무것도 집계되지 않습니다.
- 로그인 시도가 10회 실패하면 15분 동안 잠깁니다. 하나의 주소에서 시간당 5개의 계정을 만들 수 있습니다.
- 비밀번호 분실: 관리자가 `/admin`에서 일회용 링크를 생성합니다. 관리자 본인의 비밀번호의 경우 `docker compose exec tasker node dist/server/index.js reset-password` 명령으로 해당 링크를 출력할 수 있습니다.
- **단일 계정 버전에서 이전하는 경우:** 기존 계정이 관리자가 되며 모든 프로젝트를 유지합니다. 먼저 데이터베이스를 백업하세요. 이후에는 이전 버전으로 데이터베이스를 열 수 없습니다.

</details>

## 개발

Node 22+, pnpm (`corepack enable`), 그리고 실시간 편집을 위해 Rust가 필요합니다.

```bash
pnpm install
cp .env.example .env
pnpm dev                  # open http://localhost:5173
```

`pnpm demo`는 자체 데이터베이스에 예제 데이터(5개 프로젝트, 약 5,000개 작업)를 담아 시작합니다. `demo@example.com` / `demo-password-1234`로 로그인하세요. cargo가 없다면 `pnpm dev:live`로 Docker에서 라이브 서버를 실행하세요.

| 명령어 | 용도 |
| --- | --- |
| `pnpm check` | 타입 검사 |
| `pnpm test` | 테스트; 라이브 서버 테스트는 `live/`에서 `cargo build`가 필요하며, 없으면 건너뜁니다 |
| `pnpm loadtest` | 한 페이지에 200명 동시 접속; `live/`에서 `cargo build --release` 필요 |
| `pnpm build` / `pnpm start` | 프로덕션 빌드 및 실행 |
| `pnpm desktop` / `pnpm desktop:dist` | 데스크톱 앱 실행 / 패키징 |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Docker Compose |
| `pnpm db:generate` / `db:migrate` | 마이그레이션 생성 / 적용 |

Android 앱은 `android/`에 있습니다. [android/README.md](../../android/README.md)를 참조하세요. 릴리스 제작 방법은 [docs/RELEASE.md](../RELEASE.md)에 있습니다.

**번역:** 모든 웹 텍스트는 [`src/shared/i18n/en.json`](../../src/shared/i18n/en.json)에 있으며(`src/shared/i18n/` 및 `android/`에 27개 언어 지원), **설정, 언어**에서 언어를 전환할 수 있습니다.

## 기여하기

버그 리포트와 아이디어는 [issues](https://github.com/aiyu-ayaan/tasker/issues)로 언제든 환영합니다. 계획은 [개발 보드](https://github.com/users/aiyu-ayaan/projects/4)에 공개되어 있습니다. 변경 사항은 풀 리퀘스트를 통해 진행하며, 먼저 `pnpm check`와 `pnpm test`를 실행하세요.

## tomate_salat의 Tasker를 기반으로 제작됨

Tasker는 [**tomate_salat**](https://github.com/tomate-salat)이 만들었습니다. 앱의 아이디어와 핵심은 그들의 것입니다: 릴리스와 마일스톤이 있는 계획, 스킬 트리, 예측이 포함된 타임라인, 종속성 그래프, 디자인 북, 드로잉, MCP 엔드포인트 및 [Godot 플러그인](https://github.com/tomate-salat/godot-tasker). 그들은 1인 개발자를 위한 집중적이고 잘 설계된 도구로 이를 구축하고 MIT 라이선스로 공유했으며, 덕분에 이 포크가 가능해졌습니다. 감사합니다. 이 프로젝트가 마음에 든다면 원작자의 작업도 꼭 방문해 보세요.

<details>
<summary><b>이 포크에서 추가된 사항</b></summary>

이 포크는 1인용 도구를 여러 사람과 더 많은 기기에서 사용할 수 있도록 확장합니다.

| | 원본 | 이 포크 |
| --- | --- | --- |
| 사용자 | 의도적으로 단일 계정 | 각자의 프로젝트를 가진 여러 사람의 계정 |
| 공유 | 없음 | 프로젝트 또는 페이지를 특정 사람, 모든 계정 또는 링크가 있는 누구나와 공유; 보기 또는 편집 |
| 언어 | 독일어 | 영어, 모든 웹 인터페이스 텍스트를 하나의 파일로 관리 |
| 클라이언트 | 웹 | 웹, 데스크톱(Linux, Windows) 및 휴대폰/태블릿용 네이티브 Android 앱 |
| 노트 | 작업 설명 및 디자인 북 | `/` 메뉴, 열, 콜아웃, 수식 등을 갖춘 중첩 페이지 지원 |
| 공동 작성 | 탭과 기기 간 동기화 | 커서와 함께 여러 사람이 한 텍스트에서 작업; 오프라인 편집 병합 |
| 프로젝트 | 평면 구조 | 각기 다른 아이콘을 가진 하위 프로젝트; 작업, 노트 또는 둘 다용; 원하는 경우 암호화 |
| 호스팅 | `npm`, Railway에서 호스팅 | amd64 및 arm64용 Docker 이미지, `pnpm` |
| 릴리스 | 소스에서 실행 | GitHub Actions에서 생성된 설치 프로그램, 서명된 APK 및 이미지 |

</details>

## 라이선스

[MIT](../../LICENSE). 원작 © 2026 [tomate_salat](https://github.com/tomate-salat).
