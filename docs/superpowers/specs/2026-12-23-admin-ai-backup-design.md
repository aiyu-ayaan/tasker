# Owner, admin panel, AI and backups

One person writes this, another reviews it: every part below is its own series of small commits.

## Owner and administrators (issue #16)

- Exactly one account is the owner of the server: the first one. `user.owner` marks it, a partial unique index makes a
  second one impossible. The migration gives it to the administrator who has been there longest.
- The owner is always an administrator. Only the owner makes others administrators or takes that away. Administrators
  can neither remove nor reset the owner, nor each other.
- The owner can hand the server to another account, confirmed with their password.
- The admin panel is an app of its own at `/admin` (own Vite entry, same design tokens and components), signed in with
  the same account and session. Others get a clear refusal. The server settings and people that today sit in the
  settings window move there; the settings keep a link.
- Every route of the panel goes through one `adminOnly` check on the server. Tokens never reach them.

## AI (own issue)

- An ordered list of providers, kept on this server: kind, name, address, model, key, on or off. Kinds: Vercel AI
  Gateway, OpenAI-compatible (covers OpenAI, OpenRouter, Ollama and others), Anthropic, Google. The calls go through
  Vercel's AI SDK, which runs here; an account at Vercel is needed only for their hosted gateway.
- Fallback: a request goes to the first provider that is on. On a network error, a timeout, 401, 403, 408, 429 or 5xx
  it goes to the next. A refusal (400) as well: some services answer a wrong key like that. Once the first words have reached the
  person there is no switching. The panel shows the last error of each provider and has a "Test" button.
- Keys are sealed with `SERVER_KEY` from the environment and never sent back to a browser, only whether there is one.
- Groups: made by administrators, each with a number of prompts per day or "unlimited". One is the default group; it
  cannot be deleted, and everybody new starts in it. A person is in exactly one group; the panel moves them. Deleting a
  group moves its people to the default group.
- What counts for a person, strongest first: unlimited for the person, unlimited for the group, the person's own
  number, the number of the group. So a personal permission for unlimited wins over a group with 30.
- Counting: one row per person and day (UTC), counted up in the same transaction that checks the limit, before the
  request leaves, so that parallel requests cannot pass it. If every provider fails, the count is given back.
- Use in the app, on web, desktop and Android, in pages and descriptions:
  - Text is selected: "Ask AI" in the formatting bar. Improve writing, rewrite, fix spelling and grammar, shorter,
    longer, change tone, translate, summarize, explain, find the tasks in it. For a code block: explain, find mistakes.
  - Nothing is selected: "Ask AI" in the `/` menu. Continue writing, summarize the page, outline, or a question of one's
    own. A free instruction works for a selection as well.
  - The answer appears word by word in a panel beside the text, and the page stays as it is until the person decides:
    replace the selection, insert below, copy, try again, discard. What is taken over is ordinary Markdown, one step to
    undo, and reaches the others like anything typed.
  - Somebody may change the text while the answer is written. The selection is kept as positions that move along; if it
    is gone, only "insert below" and "copy" are left.
  - The panel says how many prompts are left today. "Try again" counts as a prompt.
  - AI is off until an administrator sets it up: it needs the switch in the admin panel and at least one provider that is
    on. Until then no client shows any trace of it (no button, no `/` entry, no setting), and the server refuses the
    route. Turning it on or off reaches open clients at once. Somebody who may only read does not see it either.
  - The instructions for each action stand on the server; the client names the action and sends the text.
- The text of an encrypted project is not sent to a provider.

## Backups (own issue)

- Contents: a consistent copy of `tasker.db` (SQLite's backup API, not a file copy), of `live.db`, and all pictures and
  files, with a manifest: format, app version, time, SHA-256 of each part.
- Encrypted as a stream with a key derived from `BACKUP_KEY` in the environment. Without it no backup runs, and the
  panel says so. Restoring needs the same key; the panel warns that without it a backup is worthless.
- Targets, several at once: a local folder, S3 and everything compatible, Google Drive (OAuth, only files this app
  made), WebDAV (Nextcloud and others). One small interface: put, list, get, delete. Their secrets are sealed with
  `SERVER_KEY`.
- Schedule as a cron expression with presets (daily, weekly), and how many to keep per target. One run at a time; a run
  missed while the server was off is made up once. Old ones are deleted only after a new one has arrived and been
  checked.
- "Back up now", a list of all backups with size and state, download, and the errors of the last runs.
- Restoring: from a target or an uploaded file, owner only, confirmed with the password. The archive is decrypted and
  checked completely before anything changes. Then writing stops, a safety backup of the present state is made, the
  files are swapped, and the server restarts. A failure at any step leaves the old state in place. The same works from
  the command line for a server that no longer starts.

## Smaller things (own issues)

- **Code blocks:** a copy button, colours for the languages in common use, loaded only when a page has a code block, and
  the language guessed if none is given. The person can pick a language or type one of their own; that is what stands in
  the Markdown after the fence. The guess is only shown, never written into the text.
- **Name of a page:** a page without a name of its own takes that of its first heading and follows it. A name typed by
  hand is never overwritten. A setting turns this off; it is on by default.
- **Sub-projects:** a project shows the content of its sub-projects as well: overview, pictures, counts and the task
  views, each marked with its project. This replaces the rule that a project shows only its own. New things still go to
  the project that is open.
- **Page tree:** one step of indentation per level, guide lines under the thing they belong to, "New page" at the depth
  of the pages it makes, carets in one column that nothing cuts off, hover and selection only on one row at a time.
- **Pictures:** every picture used in a page shows in the pictures of its project at once, in every open tab. One click
  opens a folder or a picture.
- **Android:** going back from a picture returns to the same folder and the same place in the page. Tables can be edited
  as on the web: rows, columns, header, alignment, deleting.
