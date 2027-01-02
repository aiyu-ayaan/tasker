<div align="center">

<img src="docs/brand/app-icon.svg" alt="Tasker logo" width="96" />

# Tasker

A self-hosted project manager with tasks, milestones, releases, a design book and notes.<br />
It has web, desktop and native Android apps that keep working without a connection.<br />
Working alone? The desktop app will also run without a server, from the next release on.

[![Latest release](https://img.shields.io/github/v/release/aiyu-ayaan/tasker?include_prereleases&label=version&logo=github)](https://github.com/aiyu-ayaan/tasker/releases)
[![License: MIT](https://img.shields.io/github/license/aiyu-ayaan/tasker)](LICENSE)

**Download:** [Windows](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.5/Tasker-1.0.5-Setup.exe) · [Linux](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.5/Tasker-1.0.5.AppImage) · [Android](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.5/Tasker-1.0.5.apk) · [Docker](#run-your-server)

[All downloads](#download) · [Run your server](#run-your-server) · [Features](#features) · [AI agents](#ai-agents) · [Screenshots](#screenshots) · [Develop](#development)

**Languages:** English · [हिन्दी](docs/i18n/README.hi.md) · [Español](docs/i18n/README.es.md) · [Português (Brasil)](docs/i18n/README.pt-BR.md) · [Bahasa Indonesia](docs/i18n/README.id.md) · [العربية](docs/i18n/README.ar.md) · [Français](docs/i18n/README.fr.md) · [Русский](docs/i18n/README.ru.md) · [Deutsch](docs/i18n/README.de.md) · [Türkçe](docs/i18n/README.tr.md) · [日本語](docs/i18n/README.ja.md) · [한국어](docs/i18n/README.ko.md) · [Italiano](docs/i18n/README.it.md) · [Tiếng Việt](docs/i18n/README.vi.md) · [ไทย](docs/i18n/README.th.md) · [简体中文](docs/i18n/README.zh-CN.md) · [繁體中文](docs/i18n/README.zh-TW.md) · [Polski](docs/i18n/README.pl.md) · [বাংলা](docs/i18n/README.bn.md) · [தமிழ்](docs/i18n/README.ta.md) · [తెలుగు](docs/i18n/README.te.md) · [मराठी](docs/i18n/README.mr.md) · [ગુજરાતી](docs/i18n/README.gu.md) · [ಕನ್ನಡ](docs/i18n/README.kn.md) · [മലയാളം](docs/i18n/README.ml.md) · [ਪੰਜਾਬੀ](docs/i18n/README.pa.md) · [اردو](docs/i18n/README.ur.md)

<img src="docs/tasker-launch.gif" alt="Tasker launch film: from a stream chat to the finished app" width="288" />

</div>

Back up your data before you update.

![The plan of a project: a release, its milestone and tasks](docs/screenshots/web-plan.png)

The server is two containers with two SQLite files and runs on a Raspberry Pi. The web client is React, the server
Node with Hono, live editing is Rust, the desktop app is Electron and the Android app is Kotlin with Compose.

## Quick start

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
echo "LIVE_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d --build
```

Open `http://localhost:3000` and create the first account; it becomes the administrator. For another machine, ready
images and TLS, see [Run your server](#run-your-server).

## Features

### Planning

- Milestones and tasks nested as deep as you like, with status, priority, labels and marks
- Releases with channels to tick off and a changelog made from finished tasks
- Plan as a list or cards, skill tree, and a timeline that forecasts from your pace
- Dependencies between tasks, milestones and releases, shown as a graph
- Search (`/` or Ctrl+K), undo, and a trash to restore from or to empty with one button

### Writing

- A design book beside the tasks: numbered sections, pillars, glossary, open questions, decisions and catalogs;
  export as PDF or Markdown
- Nested note pages with links to tasks (`$142`); a page opens beside the plan, a task beside the page
- Markdown with checklists, images, files and Excalidraw drawings
- Diagrams written as text (Mermaid): flowcharts, architecture, sequences, databases and more, in a tab of their own with
  folders; AI agents can write them too
- Addresses become links, with a preview of the page behind them

### Working together

- Share projects (picking which sub-projects a link or added person sees) or single pages, and make them private again; up to 200 people can write in one page at once
- Changes show on every open device without reloading
- Sign in with email and password, Google, GitHub or Microsoft, and connect them to one account

### Encryption and backups

- Encrypted projects: texts, pictures and files are stored sealed. Everything works in them except "Ask AI"
- Backups of the whole server on a schedule, with a message when one fails ([docs/BACKUP.md](docs/BACKUP.md))
- A project in your own GitHub repository, private or public, readable or encrypted, and back from there
  ([docs/GITHUB.md](docs/GITHUB.md))

## AI agents

Tasker has an MCP endpoint. Claude Code, Antigravity, Codex, GitHub Copilot, OpenCode and others work with projects, pages,
tasks, releases, the design book and files, and there is a guide for moving a whole folder in. The ready command for
each agent is in **Settings, AI agents**.

The [Tasker agent plugin](agent-plugin/README.md) adds a session start hook. It gives the
agent the rules for writing plans, tasks, decisions and docs into Tasker. In Claude Code:

```sh
claude plugin marketplace add aiyu-ayaan/tasker
claude plugin install tasker-agent@tasker-agent
```

### Prompts to start with

Connect the MCP endpoint first. Then open your agent in the repository and paste one of these. Both were run with Claude
Sonnet on a small example repository, without the plugin.

**Set up a project**

```text
Set up this repository in Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, fields, markdown) and call `list_projects`. Reuse the project of this repository if there is one, else create it with mode `both`.
2. From the README, docs and code, add a page "Status and now", a page "Decisions", design book sections (what it is, parts, features, global rules, visual design) and a task for each piece of work that is still open.
3. Do not invent dates, versions or decisions. Copy no secrets or .env values. Change nothing in the repository except adding the Tasker project name and ID to AGENTS.md.
4. At the end, list what you created and what you left empty, with the reason.
```

**Move an existing project into Tasker**

The agent shows its plan first. Answer "yes" or say what to change.

```text
Move this project's docs and TODO lists into Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, migrate, fields, markdown) and look at the folder. Tell me what you found and the structure you intend, and wait for my yes before you create anything.
2. Documentation becomes pages with the full text, not summarised. TODO lists and roadmaps become milestones and tasks; ticked lines are done.
3. Never copy .env files, keys or passwords. Delete and change nothing in the repository.
4. At the end, compare what you created with the files you read and say what you left out.
```

There is also "Ask AI" in the editor, with the service your administrator chooses, the
[Godot plugin](https://github.com/tomate-salat/godot-tasker) by the original author, and an import from the Codecks CSV
export.

## Screenshots

All data in the pictures is made up (`pnpm demo`).

**Web and desktop**

<p>
  <img src="docs/screenshots/web-overview.png" width="49%" alt="Overview: work in progress beside the latest pages" />
  <img src="docs/screenshots/web-plan-light.png" width="49%" alt="Light theme: the plan with a page beside it" />
  <img src="docs/screenshots/web-skill-tree.png" width="49%" alt="Skill tree" />
  <img src="docs/screenshots/web-timeline.png" width="49%" alt="Timeline with forecast" />
  <img src="docs/screenshots/web-design-book.png" width="49%" alt="Design book: sections by maturity" />
  <img src="docs/screenshots/web-note.png" width="49%" alt="A note page with checklist and table" />
</p>

**Android**

<p>
  <img src="docs/screenshots/android-overview.png" width="19%" alt="Android: overview" />
  <img src="docs/screenshots/android-plan.png" width="19%" alt="Android: plan" />
  <img src="docs/screenshots/android-timeline.png" width="19%" alt="Android: timeline" />
  <img src="docs/screenshots/android-design-book.png" width="19%" alt="Android: design book" />
  <img src="docs/screenshots/android-projects.png" width="19%" alt="Android: projects" />
</p>

## Download

| Platform | Download | Needs |
| --- | --- | --- |
| Windows | [Installer (.exe)](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.5/Tasker-1.0.5-Setup.exe) | Windows 10 or newer, 64-bit |
| Linux | [AppImage](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.5/Tasker-1.0.5.AppImage) | x86_64 |
| Android | [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.5/Tasker-1.0.5.apk) | Android 8.0 or newer |
| Server | [Docker images](#run-your-server) | amd64 or arm64 |

Older versions and release notes are under [Releases](https://github.com/aiyu-ayaan/tasker/releases). The Android app
asks for the address of your server on first start.

### With or without a server

From the release after 0.0.1-alpha.5 on, the desktop app asks on first start how you want to use it. Up to that version
it needs a server.

| | On this computer | With a server |
| --- | --- | --- |
| For | One person, no account | Several people |
| Your data | In a folder on this computer | On the server |
| Tasks, plan, pages, diagrams, design book | Yes | Yes |
| AI, GitHub sync, agents over MCP | Yes, set up in Settings | Yes, AI and GitHub set up by the administrator |
| Sharing, writing together, web and Android | No | Yes |
| Automatic backups | No: close Tasker and copy its folder (menu Server, "Open the data folder of this computer") | Yes |

You can change this later in the menu Server. Projects do not move from one to the other by themselves.

### Updates

The apps look for new releases at start and install them after you confirm (the AppImage, the Windows installer and the
APK). Switch that off, or pick the alpha, beta or stable channel, in Settings. The web app only says that the server
has a newer version.

### Linux desktop (x86_64)

Install or update, without root:

```bash
curl -fsSL https://raw.githubusercontent.com/aiyu-ayaan/tasker/master/scripts/install-desktop.sh | sh
```

It takes the newest stable release, else beta, else alpha.

```bash
# ... | sh -s -- --channel alpha    every build
# ... | sh -s -- --check            show the installed and newest version
# ... | sh -s -- --uninstall        remove it; settings are kept
```

If it starts slowly, install `fuse3`.

### Windows

Download the [installer](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.5/Tasker-1.0.5-Setup.exe) and run it.

### Android (8.0 or newer)

Download the [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.5/Tasker-1.0.5.apk) and allow installing it. What is still untried is
listed in [issue #4](https://github.com/aiyu-ayaan/tasker/issues/4).

## Run your server

The server comes as two images, for amd64 and arm64 (a Raspberry Pi works):
`ghcr.io/aiyu-ayaan/tasker` and `ghcr.io/aiyu-ayaan/tasker-live`.

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
```

Set `LIVE_SECRET` (`openssl rand -hex 32`) in `.env`. To use the published
images, add `docker-compose.override.yml`:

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

Open `http://<host>:3000` and create the first account: it becomes the administrator. Do it right after the start,
because until then anyone who reaches the server can.

| Variable in `.env` | Default | What it does |
| --- | --- | --- |
| `TASKER_PORT` | 3000 | The app, the only port people need |
| `LIVE_PORT` | 3001 | The live server, reachable from this machine only |
| `TASKER_INSECURE_COOKIE` | 0 | `1` allows sign-in over plain http |
| `BACKUP_KEY` | none | Encrypts backups. Without it there are none. Keep it in a second place |
| `SERVER_KEY` | made by the server | Seals the keys of encrypted projects and of AI providers in the database |

<details>
<summary><b>Backups, encryption, AI, reverse proxy and running without Docker</b></summary>

**Back up** under `/admin`, Backups: one encrypted zip of everything, on a schedule, to a folder, S3, WebDAV or Google
Drive, with a message on Telegram, ntfy, Gotify, Discord, Slack or a webhook. It needs `BACKUP_KEY`. How to set it up,
restore and move to another server: [docs/BACKUP.md](docs/BACKUP.md). Everybody can also keep single projects in a
repository of their own on GitHub, readable or encrypted: [docs/GITHUB.md](docs/GITHUB.md). Neither Postgres nor Redis is needed.

Encrypted projects open on every device somebody signs in on, because the server keeps their keys. It seals them with
`SERVER_KEY`, or with the file `server.key` beside the database. Whoever has only the database can read nothing;
whoever has both, or runs the server, can. If that key is lost, encrypted projects cannot be opened any more. Backups
from the admin panel contain it, encrypted with `BACKUP_KEY`.

**AI** is off until an administrator sets it up under `/admin`: choose one of about 290 services (OpenAI, Anthropic,
Google, NVIDIA, OpenRouter, OpenCode Zen, Ollama and others, or any address that speaks the protocol of OpenAI), enter
a key, pick a model from the list with prices, and say how often people may ask per day. With several services, the next one answers when one fails. Only then
does "Ask AI" appear in the editor. The text somebody asks about and the title of its page go to that service; texts of encrypted projects never do.
The same page shows how many tokens each person has used.

**Reach it from anywhere** through a reverse proxy with TLS (Caddy, nginx, Cloudflare Tunnel). It has to pass
WebSockets on for `/live`; nginx needs the `Upgrade` and `Connection` headers. Without a live server, do not buffer
`/api/events`.

Sign-in cookies require https (localhost is exempt). With `TASKER_INSECURE_COOKIE=1`, passwords and sessions travel
unencrypted, so use it only on a network you trust.

**Without Docker:** `pnpm build`, then `pnpm start` with `NODE_ENV=production` and `DATABASE_PATH` on a persistent
disk. For writing together, also run the program from `live/` with the same `LIVE_SECRET`, and point Tasker to it with
`LIVE_URL` (default `http://127.0.0.1:3001`). Images go next to the database, or to S3-compatible storage through the
`AWS_*` variables.

</details>

## How it fits together

![Web, desktop and Android apps and tools talk to the Tasker server, which keeps its data in SQLite and a folder or S3, passes live writing on to a Rust server, and reaches other services only if you set them up](docs/architecture.svg)

- **One address.** Apps and tools talk only to the Tasker server. It passes live writing on to the Rust server, which
  browsers never reach directly.
- **Little to run.** Two containers and two SQLite files. Everything in the dashed box is optional.

## What runs in the background

Nobody has to start or watch any of this. It begins with the server or the app and picks up again after a restart or a
lost connection, except where the text says otherwise.

![Four rows: the queue in the apps from the tap to the server and back, backups from the schedule to every place, changed projects waiting for their turn and going to GitHub, and the timers of the server](docs/background.svg)

<details>
<summary><b>Queue, backups, GitHub and timers in detail</b></summary>

### The queue in the apps

What you do shows on the screen immediately; the app sends it from a queue, one after another, in the order you did it.
On the web and desktop that is creating, editing, moving, sorting, grouping, archiving, deleting and undoing. Android does the same.

| What happens | What the app does |
| --- | --- |
| The server accepts it | Nothing more to see. Once the queue is empty, the app loads the current state once |
| No connection, or the server is starting | It says so, keeps the request and tries again after 2 seconds, then 4, 8 and so on up to a minute; at once when the connection is back |
| The server refuses it | The entry comes back, with a message that says why |
| The answer gets lost on the way | The app asks again with the same key, and the server answers without doing it twice |
| Somebody else changed something else on the same task | Both changes stay. In texts and labels they are merged |
| Somebody else changed the same thing | Theirs stays, and a message says so |
| You press Undo before it was sent | It is taken out of the queue; the server never hears of it |
| You press Undo afterwards | The way back goes through the queue as well |

Not in the queue: pictures and their folders, drawings, duplicating, converting, and restoring from the archive. They
wait until the queue is empty and need a connection.

The queue and a copy of your data are kept on the device: the app opens without a connection, and what still waits
survives closing it. In a browser over plain http, encrypted projects are left out of that copy.

### Backups of the server

The server looks at the schedule every 30 seconds. One backup or restore runs at a time. If the server was off at the
planned time, it makes one backup when it is back. Every place you added gets a copy, old ones are deleted by the
number you chose, and your channels get a message. More in [docs/BACKUP.md](docs/BACKUP.md).

### Projects on GitHub

The server alone sends to GitHub, never the apps, so two devices do not make the same commit twice. It checks once a
minute what is due and sends one project at a time.

- **When:** every hour, 6 hours or day, after 10, 25 or 100 changes, or only when you press Sync now.
- **Never too often:** a project goes by itself at most every 15 minutes, with the button at most every 2 minutes, and
  each person writes at most 300 things an hour. This keeps GitHub from taking you for a spammer.
- **After an error:** it waits 15 minutes, then 30, then an hour, up to a day.

More in [docs/GITHUB.md](docs/GITHUB.md).

### Live timers on the server

| What | How often |
| --- | --- |
| Typing goes to everybody in the same text | collected for 50 ms |
| Cursors of the others | collected for 100 ms |
| A text that is being written is stored in the main database | 2 seconds after the last key, at the latest after 10 |
| Sign of life on open connections | every 25 seconds |
| Connections of people who were signed out are closed | every 15 seconds |
| Pictures are matched with their folder or S3 | shortly after a change, and every 5 minutes for what failed |
| Backup schedule | every 30 seconds |
| GitHub: what is due | every minute |

To watch a server from outside, ask `/api/health` on Tasker; the live server answers on `/health`, from the same
machine only.

</details>

## Account and security

<details>
<summary><b>Sign-up, roles, passwords and lockout</b></summary>

- Anyone who can reach the server can create an account, until the administrator closes sign-up under `/admin`.
- Everyone sees only their own and shared projects. The administrator additionally sees the list of people and the
  image settings.
- Passwords are stored as Argon2id hashes, sessions as HttpOnly cookies (90 days with "Keep me signed in").
- The highest role that applies wins: view, edit (change, add and trash what is inside) or owner (share, trash the
  project, delete for good). Pages follow their project and the pages above them.
- People without an account can at most change the text of a shared page, never tasks.
- Google, GitHub or Microsoft can be connected to an account that exists, also with another email: at the first sign-in
  with its password, or later in the settings. Two accounts are never joined just because the email is the same.
- An access token never has more rights than the person who created it, and starts with none: what an AI agent may read,
  create, edit or delete is set per project under Settings, AI agents. Agents can ask for access there.
- Usage data and feedback are off. With a [Dwell](https://github.com/aiyu-ayaan/Dwell) server of your own you can switch
  them on under `/admin`. Each person is asked first and can turn usage data off in the settings, for all their devices
  at once. Titles, texts, names and emails are never sent, and of encrypted projects nothing is counted.
- Sign-in locks for 15 minutes after 10 failed attempts. One address can create 5 accounts per hour.
- Forgotten password: the administrator creates a one-time link under `/admin`. For the administrator's own
  password, `docker compose exec tasker node dist/server/index.js reset-password` prints such a link.
- **Coming from the version with one account:** your account becomes the administrator and keeps all its projects.
  Back up the database first; the older version cannot open it afterwards.

</details>

## Development

Needs Node 22+, pnpm (`corepack enable`) and, for live editing, Rust.

```bash
pnpm install
cp .env.example .env
pnpm dev                  # open http://localhost:5173
```

`pnpm demo` starts with example data (five projects, about 5,000 tasks) in its own database. Sign in with
`demo@example.com` / `demo-password-1234`. Without cargo, run the live server in Docker with `pnpm dev:live`.

| Command | Purpose |
| --- | --- |
| `pnpm check` | Type check |
| `pnpm test` | Tests; those of the live server need `cargo build` in `live/`, otherwise they are skipped |
| `pnpm loadtest` | 200 people in one page; needs `cargo build --release` in `live/` |
| `pnpm build` / `pnpm start` | Production build and run |
| `pnpm desktop` / `pnpm desktop:dist` | Run / package the desktop app |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Docker Compose |
| `pnpm db:generate` / `db:migrate` | Create / apply migrations |

The Android app is in `android/`; see [android/README.md](android/README.md). How releases are made is in
[docs/RELEASE.md](docs/RELEASE.md).

**Translating:** all web text is in [`src/shared/i18n/en.json`](src/shared/i18n/en.json) (27 languages in `src/shared/i18n/` and `android/`); switch languages in **Settings, Language**.

## Contributing

Bug reports and ideas are welcome as [issues](https://github.com/aiyu-ayaan/tasker/issues). The plan is public on the
[development board](https://github.com/users/aiyu-ayaan/projects/4). Changes go through a pull request; run
`pnpm check` and `pnpm test` first.

## Built on tomate_salat's Tasker

Tasker was created by [**tomate_salat**](https://github.com/tomate-salat). The idea and the heart of the app are
theirs: the plan with releases and milestones, the skill tree, the timeline with its forecast, the dependency graph,
the design book, drawings, the MCP endpoint and the [Godot plugin](https://github.com/tomate-salat/godot-tasker).
They built it as a focused, well-thought-out tool for a solo developer and shared it under the MIT license, which is
what made this fork possible. Thank you. If you like what you see here, give their work a visit.

<details>
<summary><b>What this fork added</b></summary>

This fork takes that one-person tool and opens it to several people and more devices.

| | The original | This fork |
| --- | --- | --- |
| People | One account, deliberately | Accounts for several people, each with their own projects |
| Sharing | None | A project or a page, with people, all accounts or anyone with the link; view or edit |
| Language | German | English, with all web interface text in one file |
| Clients | Web | Web, desktop (Linux, Windows) and a native Android app for phones and tablets |
| Notes | Task descriptions and the design book | Also nested pages with a `/` menu, columns, callouts, equations and more |
| Writing together | Tabs and devices kept in sync | Several people in one text, with cursors; edits made offline are merged |
| Projects | Flat | Sub-projects, each with its own icon; for tasks, notes or both; encrypted if you like |
| Hosting | `npm`, hosted on Railway | Docker images for amd64 and arm64, `pnpm` |
| Releases | Run from source | Installers, a signed APK and images from GitHub Actions |

</details>

## Acknowledgements

The icon search for projects is powered by [Iconify](https://iconify.design), a free service that brings many open
icon sets together. Every set has its own author and licence: look it up at
[icon-sets.iconify.design](https://icon-sets.iconify.design) before you use an icon outside your own Tasker.

## License

[MIT](LICENSE). Original work © 2026 [tomate_salat](https://github.com/tomate-salat).
