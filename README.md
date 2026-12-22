# Tasker

A self-hosted project management tool for one person: tasks, milestones, releases and notes, kept in sync
across your devices.

![Plan view with a release, a milestone and its tasks](docs/screenshots/plan.png)

Tasker is built for **one person**: one account, no roles, no assignments. It is a fork of
[tomate_salat's](https://github.com/tomate-salat) Tasker, translated to English, with Docker self-hosting and
a desktop client.

## Features

- **Projects, milestones and tasks**, nested as deep as you like, with status, priority, labels and marks.
- **Views:** plan (releases and milestones), skill tree and timeline with forecast.
- **Design book:** a structured document next to the tasks, with pillars, glossary, open questions,
  decisions and catalogs. Export as PDF or Markdown.
- **Dependencies** between tasks and milestones, with a graph.
- **Notes:** pages with an icon, nested as deep as you like, in the sidebar of every view. Written in Markdown
  with a `/` menu, checklists, images and links to tasks (`$142`).
- **Projects for tasks, notes or both:** chosen when creating a project, changeable in its menu.
- **Task descriptions** in Markdown with checklists, images, gallery and Excalidraw drawings.
- **Search** (`/` or Ctrl+K) and a trash instead of instant deletion.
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

The two variables create the account on the first start and are ignored afterwards.

## Self-host with Docker

```bash
cp .env.example .env      # set TASKER_EMAIL and TASKER_PASSWORD
pnpm docker:up            # or: docker compose up -d --build
```

Open `http://<host>:3000` (change the port with `TASKER_PORT`). Data lives in the `tasker-data` volume;
back up that volume.

To reach it from anywhere, put it behind a reverse proxy with TLS (Caddy, nginx, Cloudflare Tunnel).
Do not buffer `/api/events`, or live sync stalls. Use HTTP/2 or newer: over HTTP/1.1 a browser allows only six
connections per server, and every open tab holds one.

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

## Commands

| Command | Purpose |
|---|---|
| `pnpm dev` | Server and client with reload |
| `pnpm check` | Type check |
| `pnpm test` | Tests |
| `pnpm build` | Build into `dist/` |
| `pnpm start` | Run the build (set `NODE_ENV=production`) |
| `pnpm desktop` / `pnpm desktop:dist` | Run / package the desktop app |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Docker Compose |
| `pnpm db:generate` / `db:migrate` | Create / apply migrations |

## Account and security

- One account. Password stored as an Argon2id hash, session as an HttpOnly cookie
  (90 days with "Keep me signed in").
- Sign-in locks for 15 minutes after 10 failed attempts.
- Forgotten password: set a new `TASKER_PASSWORD` and `TASKER_PASSWORD_RESET=1`, restart once, then remove the
  variable. All sessions end.
- Only `/api/health` is public.

## Translating

All interface text is in [`src/shared/i18n/en.json`](src/shared/i18n/en.json). To add a language, copy it,
translate the values (keep `{0}`, `{1}`), and register it in `src/shared/i18n/index.ts`. There is no language
switch yet; the active locale is set in that file.

## Hosting without Docker

Any Node host works: `pnpm build`, then `pnpm start` with `NODE_ENV=production` and `DATABASE_PATH` on a
persistent disk. Images go next to the database, or to S3-compatible storage via the `AWS_*` variables.

## License

[MIT](LICENSE). Original work © 2026 tomate_salat.
