# Accounts, sharing and live notes

Status: built. Sub-projects were added on request along the way. Where the result differs, the text below says so.

## Intent

Tasker is a single-user app. It should become one where anyone can sign up, keep private work, and share
notes and projects the way Notion or Word does. Up to 200 people must be able to edit one note at the same
time without losing text.

## Goals

- Open sign-up. Every account has its own private projects.
- Share a project or a single note, with an access level per file, including "Everyone" without login.
- Live editing of notes: merged edits, cursors with names, recovery after a lost connection.
- All live traffic over WebSockets, served by a thin Rust server.
- Docker Compose with configurable ports, and `docker-compose.dev.local.yml` that never starts with the system.

## Non-goals

- Email. There is no mail server, so there are no invitation or reset mails.
- Comments, page history, teams or groups, sign-in through Google or GitHub.
- Merged live typing in tasks and the design book. They update live but keep today's version check.
- More than one server machine.

## What would make this a failure

- Someone sees a title, image or task that was not shared with them.
- Existing data becomes visible to others, or is lost in the migration.
- Two editors end up with different text.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| 1 | **Rust for live traffic beside the Node API, SQLite** | Thin, keeps every feature. One machine only. |
| 2 | Same, with Postgres and Redis | Allows several machines. All synchronous SQLite code in the server must be rewritten. |
| 3 | Everything in Rust | One language on the server. A full rewrite of a working API. |

Approach 1 was recommended. The user left the database and Redis to the builder and raised no objection.
Redis is dropped: one Rust process holds a document and its editors in memory, so there is nothing to
distribute.

## Access

### Accounts

- Sign-up with email, name and password. `TASKER_SIGNUP=0` closes it.
- Sign-up is rate-limited per address, like login today.
- The first account is the administrator. The existing account becomes that, and owns all existing data.
- The administrator can create a one-time password reset link for another account.
- Theme, font and access tokens belong to the account. Velocity too (first planned: to the project
  owner), so everybody sees forecasts at their own pace. Image limits stay
  server-wide and only the administrator changes them.

### Levels

A project or a note has **general access** plus a list of people.

| General access | Who can open it |
|---|---|
| Restricted (default) | Only the owner and the people listed |
| Signed in | Any account on this server that has the link |
| Everyone | Anyone with the link, **without login** |

"Signed in" and "Everyone" each carry a role: can view, or can edit. Listed people get a role too.

| Role | May |
|---|---|
| View | Read |
| Edit | Read and change content |
| Owner | Also share, change access, move to trash, delete |

- A note inherits access from its project and its parent pages. The highest role that applies wins.
- Subpages follow their page. To keep a subpage private, move it out.
- People are added by the email of an existing account. An unknown email gives a clear message with the link to send.
- Changing or removing access takes effect at once, also for people who have the page open.

### Guests

Guests are people without login on an "Everyone" file.

- They appear as "Guest" with a number, and can type a name for the session.
- With "can edit" they edit notes. In projects they can only view tasks and the design book.
- They cannot upload images, create projects, share, delete, or list anything beyond the file they opened.
- Choosing "Everyone can edit" shows a one-line warning, because strangers can then change the text.
- Limits apply per address: connections, message size and edit rate. A note has a maximum size.
- Public pages tell search engines not to index them.

### What a shared page must not leak

- `$142` links to a task the reader may not open show only the number, never the title.
- Images and drawings are served only if they belong to a file the reader may open.
- Search, archive, trash and the start data contain only what the account may see.
- Every existing route goes through one access check. A route without a rule is refused, and a test enforces this.

## What the user sees

    Share "Product brief"                            [Copy link]

    Add people by email ____________  [Can edit v]  [Add]

    Anna Berg      anna@example.com        Can edit v
    You            demo@example.com        Owner

    General access
    [Everyone v]  No login needed          Can view v

- A Share button in the note's top line and in the project menu.
- The sidebar gets a "Shared with me" section.
- Up to five avatars at the top of a note, then "+195". Cursors carry names; only cursors in view are drawn.
- A guest gets the page alone, without the sidebar, and a "Sign in" button.
- Connection state: nothing while all is well, "Reconnecting, your edits are kept" otherwise.
- The look stays as it is now, including the font choice.

## Live server (Rust)

`live/`, using `axum`, `tokio`, `yrs` and `rusqlite`. It knows documents and connections, not Tasker's data.

- One WebSocket per browser tab, at `/live`. It carries note edits, cursors and the change events that use SSE today.
  Token clients such as the Godot add-on keep SSE.
- Browsers connect to `/live` on Node, which checks the session and passes the connection on with a note of who it is.
  Node also keeps one control connection to Rust, on which Rust asks who may open a note and hands documents over.
  Both are protected by `LIVE_SECRET`, which has no default. (First planned as internal HTTP routes.)
- Without `LIVE_SECRET`, outside Compose, there is no live server and notes keep the version check.
- Notes merge with the Yjs algorithm. The browser uses `yjs` and `y-prosemirror` in the existing editor.
- Edits of one note are collected for 50 ms and sent as one message, cursors for 100 ms. Without this, 200 editors
  would cause more than 100,000 messages per second.
- An edit is written to `live.db` before it is confirmed. A crash loses nothing that was confirmed.
- A client that cannot keep up is disconnected and catches up on reconnect, so it slows nobody down.
- View-only connections cannot write; the server drops their edits.

### Keeping notes as Markdown

- Two seconds after the last edit, and at least every ten seconds, Node receives the document, turns it into
  Markdown and stores it in the note. Search, export and backups keep working.
- The first time a note is opened live, Node builds its document from the stored Markdown, exactly once.
- Undo in the editor only undoes one's own edits.

## Docker

| Variable | Default | Meaning |
|---|---|---|
| `TASKER_PORT` | 3000 | The app. The only port users need. |
| `LIVE_PORT` | 3001 | The live server, bound to 127.0.0.1. |
| `LIVE_SECRET` | none | Shared by both servers. |
| `TASKER_SIGNUP` | 1 | 0 closes sign-up. |

- Node forwards `/live` to Rust, so one port and one TLS certificate are enough.
- `docker-compose.yml` runs both servers and keeps `restart: unless-stopped`.
- `docker-compose.dev.local.yml` runs the live server for `pnpm dev`, with `restart: "no"`. SQLite is a file and
  Redis is not used, so there is no database container.

## Order of work

1. **Accounts and ownership.** Users, owners, the access check on every route, migration of the existing data.
2. **Sharing.** Access levels, the Share dialog, guests, "Shared with me".
3. **Live.** The Rust server, live notes, change events over WebSockets, both Compose files.

Each step works on its own and is tested before the next one starts.

## Done when

- 200 clients edit one note for 60 seconds on one machine: all texts and the stored Markdown are identical, and
  95 percent of edits reach the others within 250 ms.
- The same holds when a third of the clients drop out and return, and when the live server is killed and restarted.
- For every route, a stranger, a guest, a viewer and an editor each get exactly what their role allows.
- A copy of an existing database migrates with every project, note and image still there, visible only to its owner.

## Decided by the builder

These were not discussed: the three roles, "highest role wins", guests limited to notes when editing, the reset link,
the save intervals, the port numbers, and forwarding `/live` through Node.
