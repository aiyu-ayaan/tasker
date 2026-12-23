# Handover

State on 2026-12-23. Work stopped here on request; nothing is running and nothing has been pushed.

## Where the work is

Everything is on `master`, the only branch. All tests passed on it, the Android ones included. `origin/master` is still
at `635d465`: nothing has been pushed.

## Encryption (issue #19)

Design and file format: [encrypted-projects-design.md](superpowers/specs/2026-12-23-encrypted-projects-design.md).

| Part | State |
|---|---|
| Web and desktop: reading, writing, writing together, moving, archive, trash, history | Done, automatic tests |
| Turning it on and off, recovery key, links that carry the key | Done, screens never tried by hand |
| Pictures and files | Done, service worker never tried in a browser |
| Readable copy to download, message on plain `http://` | Done, never tried by hand |
| Bridge for agents (`src/bridge`, served as `/tasker-mcp.cjs`, commands under Settings, agents) | Done, tested as its own process |
| Android | Done, automatic tests of the engine; no screen tried yet, see below |
| Hand test on web, desktop and Android | Not started |

### Android

Done: recovery key in the settings, a dialog when something is locked, texts, writing together, moves, subtasks,
archive search, pictures, files, drawings as SVG, links with the key.

Tested: `SealedTest` (values made by the web client), and `SealedServerTest`, which runs two signed-in clients and two
guests against both servers. Afterwards the web client reads what Android wrote, and the database is searched for
readable text. `:app:assembleDebug` succeeds.

Not tested: any screen on a device, sealed audio and video, the drawing editor in a WebView, drawings as SVG.

## Next steps

1. Try encryption by hand on web, desktop and Android. Use a copy of the data, not the real project.
2. Push, then tick the Android box on #19. Close the issue only after the hand test.
3. Useful small test: `sealName` with the key and value from `SealedTest.kt` in `src/shared/sealed.test.ts`, so that a
   change on the web side is noticed there too.

All checks:

    pnpm check
    (cd live && cargo build && cargo test)
    pnpm test
    pnpm exec tsx src/server/androidSealed.ts
    (cd android && ./gradlew :engine:test :app:assembleDebug)

Run tests with `DATABASE_PATH` set to a file in an empty temporary folder. `android/local.properties` is not in git.

## Known limits of encryption

- A lost recovery key cannot be reset.
- The account key stays on the device after signing out.
- Documents of pages purged long ago may remain in `live.db`.
- Pictures moved on Android keep their old key until a web client opens the project.
- Drawings on Android are shown on white, also in the dark theme.
- The app cache on Android holds opened pictures and files.
- What an agent reads through the bridge goes to its provider.

## Not reviewed

These commits, now in `master`, passed the tests, but were not read by a second person or model:
the sidebar style `f7b3d36`, web code blocks `13a9f11`, and the Android commits `f1d4b3a`, `c5aec76`, `f9ca0a0`,
`c51ccb1`, `2b4fef8`, `b144a86`, `ca681a0`, `02a4f56`.

## On hold

Server owner, administrators and `/admin` (#16), AI (#23) and backups (#24) were stopped before any code was written.
Design: [admin-ai-backup-design.md](superpowers/specs/2026-12-23-admin-ai-backup-design.md).
