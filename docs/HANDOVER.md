# Handover

State on 2026-12-23, late evening.

## Where the work is

Everything is on `master`, the only branch. All tests passed on it, the Android ones included. `origin/master` is at
`111f0f5`; the commits after that are local.

## Encryption (issue #19)

Design and file format: [encrypted-projects-design.md](superpowers/specs/2026-12-23-encrypted-projects-design.md).

| Part | State |
|---|---|
| Web and desktop: reading, writing, writing together, moving, archive, trash, history | Done, automatic tests |
| Turning it on and off, also for the sub-projects | Done; turning on tried by hand, off not |
| Keys held by the server, sealed with `SERVER_KEY` or `server.key` | Done, automatic tests |
| Pictures and files | Done, tried in a browser |
| Readable copy to download, message on plain `http://` | Done, never tried by hand |
| Bridge for agents (`src/bridge`, served as `/tasker-mcp.cjs`, commands under Settings, agents) | Done, tested as its own process |
| Android | Done, automatic tests of the engine; no screen tried yet, see below |
| Hand test | Web in part, on the version before the server held the keys. Open: sharing, writing together, moving, turning off, a large project, desktop, Android |

### Android

Done: texts, writing together, moves, subtasks,
archive search, pictures, files, drawings as SVG.

Tested: `SealedTest` (values made by the web client), and `SealedServerTest`, which runs two signed-in clients and a
guest against both servers. Afterwards the web client reads what Android wrote, and the database is searched for
readable text. `:app:assembleDebug` succeeds.

Not tested: any screen on a device, sealed audio and video, the drawing editor in a WebView, drawings as SVG.

## Next steps

1. Try encryption by hand on web, desktop and Android. Use a copy of the data, not the real project.
2. Push the local commits. Close #19 only after the hand test.

All checks:

    pnpm check
    (cd live && cargo build && cargo test)
    pnpm test
    pnpm exec tsx src/server/androidSealed.ts
    (cd android && ./gradlew :engine:test :app:assembleDebug)

Run tests with `DATABASE_PATH` set to a file in an empty temporary folder. `android/local.properties` is not in git.

## Known limits of encryption

- Whoever runs the server can read everything. If `SERVER_KEY` or `server.key` is lost, nobody can.
- A sub-project added to an encrypted project later is readable until it is encrypted itself.
- Anything encrypted with a recovery key, before the server held the keys, does not open any more.
- Documents of pages purged long ago may remain in `live.db`.
- Pictures moved on Android keep their old key until a web client opens the project.
- Drawings on Android are shown on white, also in the dark theme.
- The app cache on Android holds opened pictures and files.
- What an agent reads through the bridge goes to its provider.

## Reviewed

The sidebar style `f7b3d36`, web code blocks `13a9f11`, and the Android commits `f1d4b3a`, `c5aec76`, `f9ca0a0`,
`c51ccb1`, `2b4fef8`, `b144a86`, `ca681a0`, `02a4f56` were read on 2026-12-23. Two problems came out of it, both fixed:
a long line of dashes with text behind it froze the Android overview (`2a8dd12`), and the language menu of a code block
opened by keyboard in a read-only text (`bed3577`). The first has no automatic test: only Android's own Regex is slow
there, not that of the JVM on which the unit tests run.

## Administration and AI (#16, #23)

Design: [admin-ai-backup-design.md](superpowers/specs/2026-12-23-admin-ai-backup-design.md). Built: the server owner,
`/admin` (web only) with People, Sign-in, AI and Images, and "Ask AI" on web, desktop and Android.

- Server: `ai.ts` asks the providers in order, `aiLimits.ts` counts prompts, `aiAdmin.ts` is what `/admin` calls. What
  can be asked for stands in `src/shared/ai.ts`.
- `aiPrompt.ts` is the system prompt: how to write (after Wikipedia's "Signs of AI writing"), what each action does, and
  how many words, worked out from the text. The kind and title of the page go along. `aiClean.ts` takes out what weaker
  models leave all the same: introductions, long dashes, curly quotes, marks of chat windows. It leaves alone what the
  person's own text uses.
- Unlike the design, a 400, 413 or 422 goes on to the next provider too: Google and xAI answer a wrong key with 400.
- Web: `AskAi.tsx` is the panel, `editor/aiText.ts` brings the answer into the text. Android: `AskAi.kt` and `AiText.kt`.
- The services to choose from are in `src/client/admin/aiServices.json`, made from models.dev by
  `node scripts/ai-services.mjs`. Run it again for new services and prices. It leaves out subscriptions that may only be
  used in coding agents, and services with a sign-in other than a key.
- `aiModels.ts` asks the service itself for its models. A price it does not give comes from the list above; "Free" shows
  only where the price is zero. The free plans of Google and Groq depend on the account and are only mentioned.
- `aiUsage.ts` adds up tokens by person, day and model (table `ai_tokens`). Texts are never kept.
- AI is not offered in encrypted projects.

### Limits, for later

- Android: turning the phone to landscape while an answer is open loses it, because the layout changes.
- "Make longer" barely grows a text that is already tight, because it may not invent facts.
- The writing rules are instructions: a weaker model may follow them less well. Only Gemini Flash Lite was tried.
  `aiClean.ts` catches only introductions, dashes, quotes and chat marks. AI detectors may still flag a text.
- An open page shows the old number of prompts left after an administrator changes a limit, until it is reloaded.
- The free plans of Google and Groq depend on the account, so their models are not marked "Free".
- The list of services is a file; new services and prices need `node scripts/ai-services.mjs`.
- Not tried by hand: on Android the viewer role, Stop, Translate and AI in task descriptions; on the web a person's own
  number, editing the default group and the usage periods of 7, 30 and 365 days.

Backups (#24) have no code yet.
