# Tasker

A self-hosted project management tool: tasks, milestones, releases and notes, kept in sync across your devices.
Several people can use one server, each with their own projects, and share projects or single pages.

![Plan view with a release, a milestone and its tasks](docs/screenshots/plan.png)

It is a fork of [tomate_salat's](https://github.com/tomate-salat) Tasker, translated to English, with accounts,
Docker self-hosting and a desktop client.

## Features

- **Projects** with sub-projects under them. Each has its own tasks and notes; whoever may open a project may open
  its sub-projects.
- **Milestones and tasks**, nested as deep as you like, with status, priority, labels and marks.
- **Views:** plan (releases and milestones), skill tree and timeline with forecast.
- **Design book:** a structured document next to the tasks, with pillars, glossary, open questions,
  decisions and catalogs. Export as PDF or Markdown.
- **Dependencies** between tasks and milestones, with a graph.
- **Notes:** pages with an icon, nested as deep as you like, under their project in the sidebar. Written in Markdown
  with a `/` menu, checklists, images and links to tasks (`$142`).
- **Notes and tasks on one screen:** a page opens beside the plan, a task beside the page. A page lists the tasks it
  names, a task the pages that name it, and a task dragged onto a page becomes a link.
- **Overview** of a project: work in progress and what comes next, beside the latest pages.
- **Projects for tasks, notes or both:** chosen when creating a project, changeable in its menu.
- **Task descriptions** in Markdown with checklists, images, gallery and Excalidraw drawings.
- **Search** (`/` or Ctrl+K) and a trash instead of instant deletion.
- **Sharing:** a project or a single page with its subpages, with people by email, with everyone who has an account,
  or with everyone who has the link, without signing in. Each time either to view or to edit.
- **Writing together:** up to 200 people in one page at the same time, with cursors and names. Edits made while the
  connection is gone are kept and merged afterwards.
- **Live sync:** changes appear on every open device without reloading.
- **MCP endpoint** with access tokens, so tools such as Claude Code can read and create tasks.
- **[Godot plugin](https://github.com/tomate-salat/godot-tasker)** by the original author.
- **Import** from the Codecks CSV export.

## Run locally

Needs Node 22+ and pnpm (`corepack enable`).

```bash
pnpm install
cp .env.example .env      # set TASKER_EMAIL and TASKER_PASSWORD
pnpm dev                  # open http://localhost:5173
```

The two variables create the administrator's account on the first start and are ignored afterwards. Without them,
the first person who signs up becomes the administrator.

To look around with example data (five projects, about 5,000 tasks), run `pnpm demo` instead and sign in with
`demo@example.com` / `demo-password-1234`. It uses its own database, `data/demo.db`; delete that file to start over.

`pnpm dev` also builds and starts the live server (needs Rust/cargo; the first build takes a minute or two), so notes
can be written together. If `.env` has no `LIVE_SECRET`, one is made up for that run. Without cargo, run the live
server in Docker with `pnpm dev:live` (set `LIVE_SECRET` in `.env` first; `pnpm dev:live:stop` stops it, and it never
starts with the system). Without any live server notes work as everything else.

## Self-host with Docker

```bash
cp .env.example .env      # set TASKER_EMAIL, TASKER_PASSWORD and LIVE_SECRET (openssl rand -hex 32)
pnpm docker:up            # or: docker compose up -d --build
```

This starts two containers: Tasker, and the live server that lets people write in a note together. Open
`http://<host>:3000`.

| Variable in `.env` | Default | Port on the host |
|---|---|---|
| `TASKER_PORT` | 3000 | The app, the only one people need |
| `LIVE_PORT` | 3001 | The live server, reachable from this machine only; browsers get there through Tasker |

Data lives in the `tasker-data` volume; back up that volume. `live-data` holds the last seconds of typing and the
merge history of notes. Neither Postgres nor Redis is needed.

To reach it from anywhere, put it behind a reverse proxy with TLS (Caddy, nginx, Cloudflare Tunnel).
It has to pass WebSockets on for `/live` (Caddy and Cloudflare do; nginx needs the `Upgrade` and `Connection` headers).
Without a live server, do not buffer `/api/events`, or live sync stalls.

Sign-in cookies require https (localhost is exempt). If you only use plain http on a trusted network, set
`TASKER_INSECURE_COOKIE=1`. Passwords and sessions then travel unencrypted.

## Desktop app

```bash
pnpm desktop
```

On first start, enter your server address (`http://localhost:5173` during development). Change it later in
the **Server** menu. The app stores no data besides that address.

- `pnpm desktop:dist` builds an installer into `release/` (AppImage, NSIS or DMG, for the OS you run it on).
- Dictation needs a browser speech service and does not work in Electron.
- On some Linux systems (Ubuntu 24.04+) Electron aborts with a `chrome-sandbox` error. Fix:
  `sudo chown root:root node_modules/electron/dist/chrome-sandbox && sudo chmod 4755 node_modules/electron/dist/chrome-sandbox`

Linux (x86_64), install or update without root:

```bash
curl -fsSL https://raw.githubusercontent.com/aiyu-ayaan/tasker/master/scripts/install-desktop.sh | sh
```

It takes the newest stable release, else beta, else alpha. `sh -s -- --help` lists the options.



A native client in Kotlin, in `android/`. There is no download yet: build it with `./gradlew :app:assembleDebug`.
What it needs is in [android/README.md](android/README.md), what works and what is missing in
[android/TODO.md](android/TODO.md).

## Commands

| Command | Purpose |
|---|---|
| `pnpm dev` | Server and client with reload |
| `pnpm check` | Type check |
| `pnpm test` | Tests; those of the live server need `cargo build` in `live/`, otherwise they are skipped |
| `pnpm loadtest` | 200 people in one page for a minute; needs `cargo build --release` in `live/` |
| `pnpm dev:live` / `dev:live:stop` | Live server for `pnpm dev`, in Docker |
| `pnpm build` | Build into `dist/` |
| `pnpm start` | Run the build (set `NODE_ENV=production`) |
| `pnpm desktop` / `pnpm desktop:dist` | Run / package the desktop app |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Docker Compose |
| `pnpm db:generate` / `db:migrate` | Create / apply migrations |

## Account and security

- Anyone who can reach the server can create an account. `TASKER_SIGNUP=0` closes sign-up; existing accounts
  keep working.
- Everyone sees only their own projects, including the administrator, who additionally sees the list of people
  and the image settings.
- Passwords are stored as Argon2id hashes, sessions as HttpOnly cookies (90 days with "Keep me signed in").
- Shared things follow the highest role that applies: view (read), edit (change, add and trash what is inside) or
  owner (share, trash the project, delete for good). Pages follow their project and the pages above them.
- People without an account can at most change the text of a page, never tasks, and only where the owner chose
  "Everyone, can edit". They do not see email addresses or anything around the shared page.
- An access token has the rights of the person who created it.
- Sign-in locks for 15 minutes after 10 failed attempts. One address can create 5 accounts per hour.
- Forgotten password: the administrator creates a link in the profile (it works once, for 24 hours). For the
  administrator's own password, set a new `TASKER_PASSWORD` and `TASKER_PASSWORD_RESET=1`, restart once, then
  remove the variable. Both end all sessions of that person.
- Without signing in, only `/api/health`, sign-in, sign-up, setting a password with a link and what is shared with
  everyone are reachable.
- **Updating from the version with one account:** your account becomes the administrator and keeps all its
  projects. Back up the database first; the older version cannot open it afterwards.

## Translating

All interface text is in [`src/shared/i18n/en.json`](src/shared/i18n/en.json). To add a language, copy it,
translate the values (keep `{0}`, `{1}`), and register it in `src/shared/i18n/index.ts`. There is no language
switch yet; the active locale is set in that file.

## Hosting without Docker

Any Node host works: `pnpm build`, then `pnpm start` with `NODE_ENV=production` and `DATABASE_PATH` on a
persistent disk. For writing together, also run the program from `live/` with the same `LIVE_SECRET`, and tell Tasker
where it is with `LIVE_URL` (default `http://127.0.0.1:3001`). Images go next to the database, or to S3-compatible storage via the `AWS_*` variables.

## License

[MIT](LICENSE). Original work © 2026 tomate_salat.
