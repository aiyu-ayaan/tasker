# Tasker

Self-hosted, single-user project manager (tasks, milestones, releases, design book, notes in Markdown).
Fork of tomate_salat's Tasker (MIT). Goal: self-host with Docker; web and desktop clients now, native Android later.

## Commands

pnpm only (hoisted linker, because the repo may sit on NTFS).

| Command | Does |
|---|---|
| `pnpm dev` | API on :3000, Vite on :5173; reads `.env` |
| `pnpm check` | TypeScript |
| `pnpm test` | node:test via tsx |
| `pnpm build` / `pnpm start` | production build and run |
| `pnpm desktop` | Electron client |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Compose |

## Layout

| Path | Contents |
|---|---|
| `src/server/` | Hono. `index.ts` boot and auth, `routes.ts` data API, `repo.ts` SQLite logic, `events.ts` change bus, `mcp.ts` MCP tools, `images.ts`/`imageStore.ts` images (folder or S3) |
| `src/client/` | React + zustand. `store.ts` state and actions, `api.ts` HTTP, `events.ts` SSE, `ui/` views, `design/` design book and editor, `notes/` note pages (same editor) |
| `src/shared/` | Types, zod schemas, pure logic used by both; `i18n/` strings |
| `db/` | Drizzle schema and migrations |
| `electron/` | Thin client: asks for a server URL and loads it. No data, no bundled server |

## Rules

- User-facing text goes in `src/shared/i18n/en.json`, read with `tx('file.key', arg0)`. Never hard-code it.
- Sync: every write publishes a `ChangeEvent` on the `EventBus`; clients receive it over SSE (`/api/events`).
  Writes carry `version`; a stale one is rejected. New writes must publish too.
- Token clients (MCP, add-ons, a future Android app) reach only the routes in `TOKEN_ROUTES` (`src/server/index.ts`).
- Notes (kind `note`) always belong to a project and nest through `parentId`. Token clients do not see them.
- `project.mode` (`both`, `tasks`, `notes`) decides which tabs show; `shownParts` in `src/shared/projectMode.ts`
  also shows a half that has content, so nothing gets hidden.
- Stored German identifiers (column values, settings keys, URL paths like `/api/bilder`, CSS classes) are data
  or contracts. Do not rename them without a migration.
- Code comments and test names are still German.
- The repo has a `.codegraph/` index: use `codegraph_explore` before grep.
