# Accounts and Ownership Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Several people can sign up on one Tasker server, and each sees only their own projects.

**Architecture:** A `user` table replaces the account rows in `setting`. A `resource_owner` table says who owns a
project; it outlives the project row, so trash and images of a deleted project keep their owner. One guard in front
of all data routes looks up every id in the path, the query and the body, and refuses the request if one of them
belongs to somebody else. Lists filter by a `Scope`.

**Tech Stack:** Hono, better-sqlite3, Drizzle migrations, React, zustand.

**Spec:** `docs/superpowers/specs/2026-12-22-multi-user-live-notes-design.md`, step 1 of "Order of work".

## Global Constraints

- pnpm only. No new dependencies in this step.
- Interface text goes in `src/shared/i18n/en.json`, read with `tx()`.
- Stored German identifiers keep their names.
- `TASKER_SIGNUP=0` closes sign-up; the default is open.
- The existing account becomes the administrator and owns all existing data.
- Token clients keep reaching only `TOKEN_ROUTES`.
- Never test against `./data/tasker.db`.

## Review Focus

- A body that names somebody else's id in a nested field (`deps`, `target.parentId`, bulk items): refused, nothing written.
- Undo of "delete permanently" with altered rows: refused, because the rows are signed.
- A project in the trash: only its owner sees, restores or purges it.
- Two people importing a Codecks export with the same project name: both succeed.
- Signing out and in as somebody else in the same tab: nothing of the first account stays on screen.

---

### Task 1: Users, sessions and tokens

**Files:** `db/schema.ts`, `db/migrations/0035_accounts.sql`, `src/server/auth.ts`, `src/server/tokens.ts`,
`src/server/settings.ts`, `src/server/ids.ts`; test `src/server/auth.test.ts`

**Interfaces, produces:**
- `type User = { id: string; email: string; name: string; avatar: string; admin: boolean }`
- `createUser(ctx, { email, name, password }): Promise<User>`; throws `EmailTaken`; the first one is the administrator
- `checkPassword(ctx, email, password, client): Promise<User | null>`, `sessionUser(ctx, token): User | null`
- `createResetLink(ctx, userId): string` (24 hours, one use), `resetPassword(ctx, token, password): Promise<boolean>`
- `tokenUser(ctx, header): User | null`; `listTokens`, `createToken`, `revokeToken` take the user id
- `getSettings(ctx, userId)`, `putSettings(ctx, userId, patch)`; theme, font and velocity per user, image limits shared

- [x] Tests: first account is administrator, second is not; same email in other case is refused; a session and a
      token lead to their user; a reset link works once and ends the user's sessions; migration of a filled
      database keeps email, password, sessions, tokens and settings
- [x] Implement, run, commit

### Task 2: The access guard

**Files:** create `src/server/access.ts`, `src/server/testing.ts`; modify `events.ts`, `addons.ts`, `routes.ts`,
`repo.ts`, `burnup.ts`, `drawings.ts`, `images.ts`, `codecks.ts`, `enddates.ts`, `mcp.ts`; test `access.test.ts`

**Interfaces, produces:**
- `type Scope = 'all' | readonly string[]`; required on `loadBootstrap`, `loadArchive`, `loadTrash`, `loadLogs`,
  `listImages`, `listFolders`, `loadDrawingMeta`
- `claim(ctx, id, userId)`, `claimUnowned(ctx, userId)`, `ownedBy(ctx, userId): string[]`, `canOpen(ctx, userId, id): boolean`
- `guard(ctx)`: Hono middleware; sets `touched: string[]`, the owned resources the request names
- `ROUTES: Record<string, 'ids' | 'own'>`; a route that is missing there answers 404
- `EventBus.publish(event, origin, audience)` with `type Audience = { projects: string[] } | { user: string }`

- [x] Tests: every registered route is in `ROUTES`; a stranger gets 404 on every route with ids and nothing changes;
      lists of a stranger are empty; events reach only the owner; every line of Review Focus above
- [x] Implement, run, commit in parts: scopes, guard, events, signed undo

### Task 3: Sign-up and administration over HTTP

**Files:** create `src/server/app.ts` (moved out of `index.ts`, which keeps only the start-up); test `app.test.ts`

**Interfaces, produces:** `GET /api/signup` → `{ open }`, `POST /api/signup`, `POST /api/reset`,
`GET /api/users` and `POST /api/users/:id/reset` (administrator)

- [x] Tests: sign-up, sign-in and `/api/me`; closed sign-up answers 403; more than 5 sign-ups per hour from one
      address answer 429; a non-administrator gets 403 on users, status and image limits; a token sees only its owner's data
- [x] Implement, run, commit

### Task 4: Client

**Files:** `src/client/api.ts`, `Login.tsx`, `App.tsx`, `ui/dialogs.tsx`, `en.json`, `styles.css`

- [x] Sign-in card switches to "Create account" and to "Set a new password" (`#reset=<token>`)
- [x] Profile: people list with "Copy reset link", and image limits, only for the administrator
- [x] Signing out reloads the page
- [x] Check in Chrome with two accounts against a temporary database, commit

### Task 5: Documentation and start-up on a copy of the real database

- [x] README, CLAUDE.md, `.env.example`, `docker-compose.yml` (`TASKER_SIGNUP`)
- [x] Start the built server on a copy of the backup: every project, task and note is still there
- [x] Commit
