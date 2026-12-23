# Updates and About Implementation Plan

> **For agentic workers:** execute inline (superpowers:executing-plans). One commit per task.

**Goal:** About page and updater in all clients. **Spec:** `docs/superpowers/specs/2026-12-24-updates-about-design.md`
**Architecture:** one release picker in `src/shared/updates.mjs` (page and Electron main), a Kotlin copy in `android/engine`.

## Global Constraints
- No new dependency. User-facing text in `en.json` / Android string resources.
- Downloads only from `https://github.com/aiyu-ayaan/tasker/releases/download/`.
- Asset suffixes: `.AppImage`, `-Setup.exe`, `.apk`. No commit subject starts with `!`.

## Review Focus
- GitHub unreachable or rate limited: a message, never a blocked start.
- Release without this platform's asset: passed over.
- Failed or cut download: the old install stays.
- Server page asks the desktop to install: main picks the URL itself.
- Version of an unknown shape: no offer.

## Tasks
- [ ] 1. `src/shared/updates.mjs` + `.d.mts` + test: `pick(releases, installed, channel, suffix)`, `channelOf(version)`.
- [ ] 2. Web About: developer card, licence, credit.
- [ ] 3. Electron: `window.desktop.updates` (info, check, install, skip, set, onProgress).
- [ ] 4. Web Updates section and offer at start.
- [ ] 5. Web settings on narrow screens.
- [ ] 6. Android: picker in engine with test.
- [ ] 7. Android: grouped settings and About.
- [ ] 8. Android: download, install, offer at start.
- [ ] 9. Docs.
