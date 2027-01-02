# Tasker

Self-hosted project manager for several people (tasks, milestones, releases, design book, notes in Markdown).
Fork of tomate_salat's Tasker (MIT). Goal: self-host with Docker; web, desktop and native Android clients.

## Planning and development docs

In Tasker (MCP server `tasker`), project **Tasker** (`p9ak4KSpBWhCd`, under All Projects). Read with `get_item` and change
there, not in `docs/`, `PHASE-2.md`, `DESIGNBUCH.md`, `BROWSER-TESTS.md` or `android/TODO.md` (old copies, not deleted yet).

| Page | ID |
|---|---|
| Status and now | `nkOsmrMkSAP_P` |
| Decisions | `nLK1KXrUdlaw7` |
| Development documents (all design docs below it) | `nmoQn_BOTaUqT` |
| Handover | `nicjQb9zNxf6v` |


pnpm only (hoisted linker, because the repo may sit on NTFS).

| Command | Does |
|---|---|
| `pnpm dev` | API on :3000, Vite on :5173, live server on :3001 (cargo); reads `.env` (`live/dev.mjs`) |
| `pnpm demo` | like `dev`, on `data/demo.db` with example data (`src/server/seedDemo.ts`) |
| `pnpm check` | TypeScript |
| `pnpm test` | node:test via tsx |
| `pnpm github-sim [encrypted]` | GitHub in memory and two single-user devices to try the sync, control page on :39200 (needs `pnpm build:client`) |
| `pnpm build` / `pnpm start` | production build and run |
| `pnpm desktop` | Electron client |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Compose |
| `pnpm dev:live` / `dev:live:stop` | live server for `pnpm dev` (Docker; needs `LIVE_SECRET` in `.env`) |
| `cargo test` in `live/` | Rust tests; `cargo build` there also enables `src/server/live.test.ts` |
| `pnpm android:server [abi…]` | packs Node and the server into `dist/android` for the Android app (needs the NDK); the APK takes it along if it is there |
| `pnpm licences` | writes `src/shared/licences/licences.json` anew; after changing a dependency (needs cargo, the Android SDK and `dist/android`) |
| `pnpm ai-services` | fetches the AI services, models and prices for `/admin` anew (`aiServices.json`); before each release |
| `pnpm loadtest [people] [seconds] [rough]` | many editors in one note; needs `cargo build --release` |

## Layout

| Path | Contents |
|---|---|
| `src/server/` | Hono. `index.ts` boot, `app.ts` sign-in and accounts, `access.ts` who may open what, `shares.ts` sharing, `routes.ts` data API, `repo.ts` SQLite logic, `events.ts` change bus, `mcp.ts` MCP tools, `images.ts`/`imageStore.ts` images (folder or S3), `files.ts` other uploads (same store), `ai.ts`/`aiLimits.ts`/`aiAdmin.ts` AI, `backup*.ts`/`notify.ts`/`restore.ts` backups (`docs/BACKUP.md`) |
| `src/client/` | React + zustand. `store.ts` state and actions, `api.ts` HTTP, `events.ts` SSE, `ui/` views, `design/` design book and editor, `notes/` note pages (same editor), `admin/` the page `/admin` (an entry of its own, web only) |
| `live/` | Rust live server: connections, open notes, `live.db`. `doc.rs` one task per note, `wire.rs` protocol (other end: `src/client/liveSocket.ts`) |
| `src/bridge/` | The MCP tools (`mcpServer.ts`, `mcpTools.ts`) as a local program for encrypted projects; built to `dist/client/tasker-mcp.cjs` |
| `src/shared/` | Types, zod schemas, pure logic used by both; `i18n/` strings |
| `db/` | Drizzle schema and migrations |
| `android/` | Native client (Kotlin, Compose). Modules and build in `android/README.md`, state of the work in Tasker |
| `agent-plugin/` | Plugin for coding agents (rules, hook, Claude Code mod); marketplace file in `.claude-plugin/` at the root. `sh agent-plugin/tests/session-start.sh`, `claude plugin test agent-plugin` |
| `electron/` | Client: asks for a server URL and loads it, or runs the server itself for one person (`local.cjs`, `dist/desktop/server.mjs` from `pnpm build:desktop`; `TASKER_LOCAL_KEY` signs in, `account.local` hides accounts, sharing and the admin panel) |

## Rules

- Emulator tests with Forma always start the device with a visible window (`start_device` with `mode: window`), never
  headless: the owner watches. Sub-agents get this in their prompt.
- Every project has an owner (`resource_owner`). `guard` in `src/server/access.ts` refuses requests that name
  things the person has no role for (`view`, `edit`, `owner`; `null` user = guest); a new data route must be added to `ROUTES` there or it answers 404. Whatever lists things
  takes a `Scope`; whatever publishes an event names its `Audience`, and `heard` decides who gets it.
- An unknown OAuth sign-in never makes an account by itself: `personOf` answers `null` and the sign-in page asks (`pending`).
- Backups hold the whole database, `projekte/` of the image store and the server keys. Anything stored elsewhere has to be added to
  `parts` in `backup.ts` and `applyRestore` in `restore.ts`. `restore.ts` runs before the database opens, so it must not import `db.ts`.
- AI shows nowhere until an administrator has set it up (`ai` in the start data is `null`), and never in encrypted projects.
- Usage data and feedback (Dwell) show nowhere until an administrator has set them up (`dwell` in the start data is `null`). Count only the
  events of `DwellEvents` in `src/shared/dwell.ts`, never content or ids, through `track` (`src/client/dwell.ts`) and `count` (`Tasker.kt`).
  `dwellSteps` holds the same rules in both clients.
- `/s/<id>` shows one shared project or page alone (`FILE` in `src/client/file.ts`). What the client hides for viewers
  is convenience; the server refuses it.
- User-facing text goes in `src/shared/i18n/en.json`, read with `tx('file.key', arg0)`. Never hard-code it.
- Sync: every write publishes a `ChangeEvent` on the `EventBus`; clients receive it over SSE (`/api/events`).
  Writes carry `version`; a stale one is rejected. New writes must publish too.
- With `LIVE_SECRET` set, note text belongs to the live server: browsers connect to `/live`, `src/server/live.ts` signs them
  in and passes them on, `noteDoc.ts` merges the Yjs document with `note.desc`. Storing it does not raise `version`. Change
  events then come over the same socket. Without the secret, SSE and the version check do it all; keep both ways working.
- The same goes for the descriptions of tasks (sections too), milestones and releases (`textOf` in `repo.ts`). A project's id opens a
  room without a text: the cursor there says which view and item somebody has open (`src/client/where.ts`, `Where.kt`).
- What a token may do is decided per project (`agent_grant`, `src/server/agents.ts`; caps in `src/shared/agents.ts`, the same rules in
  `Agents.kt`). A new data route needs a line in `NEEDS` there or token clients are refused; a new MCP tool needs one in `agents.test.ts`.
  A project that is not open to a token must answer like one that does not exist.
- Token clients (MCP, add-ons, but not the Android app, which signs in with a session like a browser) reach only the routes in `TOKEN_ROUTES` (`src/server/app.ts`).
- Notes (kind `note`) always belong to a project and nest through `parentId`. Token clients do not see them.
- The store keeps the open page (`note`) apart from the selected task (`selected`). In the overview (view id `notes`) the page
  is the main part and a task opens beside it; in `PANE_VIEWS` the page opens in the right pane and a task lies on top.
- Everything special in the `/` menu (toggles, callouts, `[TOC]`, links to pages, synced blocks, columns, colours, equations,
  buttons, persons, files) is plain Markdown that both clients show in a special way:
  `src/shared/pageBlocks.ts` and `PageBlocks.kt` hold the same rules. No own node types: an older client would delete them from a live page.
- A page with an empty title is shown under its first heading (setting `headingTitles`). The name is derived on the
  client (`named` in `src/shared/notes.ts`, `Notes.kt`), never stored: show it, but edit and save `note.title` as it is.
- A note is a page or a canvas (`note.type`, chosen when it is made). What lies on a canvas are items of their own (`src/shared/canvas.ts`),
  sent one by one; `desc` is only the text in them, made by the device that changes them (`canvasText`; `mergeRows.ts` after a merge). Ink, tools and palm
  rules are the same in `src/shared/ink.ts` with `src/client/canvas/` and in the package `engine/canvas` of the Android app: change both.
  Its room on the live server has no text (`textless`): the cursor there carries the place and the stroke being drawn (`others.ts`,
  `Others.kt`), at most `MAX_CURSOR` bytes in `live/src/main.rs`. Drawings (Excalidraw, the view `drawings`) are something else.
- What a page does for its reader (`note.job`: links, to-do, meeting, journal; `plain` = asked and refused) is noticed and carried out by
  `src/shared/pageJobs.ts` with `src/client/notes/PageJobs.tsx`, and by `PageJobs.kt` with `JobBar.kt`: change both. The text stays plain
  Markdown and is only changed by functions from Markdown to Markdown; done entries last is a matter of display, never of the text.
- Which page belongs to which task is not stored: it is read from the `$142` in the text (`notesByRef`, `refsIn`).
- Projects nest through `parentId`. All of a tree has one owner, access is inherited downwards (`projectPath`), and only
  the owner places a project. A project shows the content of its sub-projects too (`scopeProjectIds`), each marked
  with its project; new things go to the open one, and marks, releases and the design book stay per project.
- `project.mode` (`both`, `tasks`, `notes`) decides which tabs show; `shownParts` in `src/shared/projectMode.ts`
  also shows a half that has content, so nothing gets hidden.
  `project.noteTypes` (`both`, `page`, `canvas`) decides the same way which kinds of pages are offered (`takesNote`; `ProjectMode.kt`).
- What is behind a link that has a line to itself is drawn below it (`loneLinks`, `dressLinks`, `cardBelow`, `LinkCard.kt`), never stored, and never in
  encrypted projects or for guests, because the server fetches it (`preview.ts`, public addresses only).
- Updates: `src/shared/updates.mjs` picks the release for the page and Electron (`electron/updates.cjs`); `AppUpdate.kt`
  in the Android engine holds the same rules. Change both.
- The splash screens (`src/client/public/splash.css` for web and desktop, `ic_splash.xml` and `Splash.kt` for Android) build
  the mark once, then go on until there is something to show (`hideSplash`, `TaskerState.starting`). No fixed waits. The mark
  is drawn in several places: `docs/brand/README.md` lists them.
- Stored German identifiers (column values, settings keys, URL paths like `/api/bilder`, CSS classes) are data
  or contracts. Do not rename them without a migration.
- Code comments and test names are still German.
- The repo has a `.codegraph/` index: use `codegraph_explore` before grep.
