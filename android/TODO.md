# Android: what is done and what is not

State of 23 December 2026, merged into `master` locally, not pushed. Work is paused here.

- **Done** means: built, and seen working on the emulator or covered by a test that passed.
- **Built, not tested** means: the code is there and compiles, but nobody has tried it on a device yet.

## Done

### Foundation

- [x] Gradle project with modules: `:app`, `:ui`, `:editor`, `:engine`, `:ydoc`, `:feature:onboarding`, `:feature:plan`, `:feature:pages`, `:feature:library`
- [x] Hilt, all interface text in `strings_*.xml`, light and dark theme
- [x] Debug build installs and runs
- [x] Engine: models, logic shared with the web app, HTTP, change events, undo (`ServerTest` passed against a server with live editing; without it, the one test that needs live editing is skipped)
- [x] Rust core that reads and writes pages as the browser does

### Seen working on the emulator

- [x] Landing page, choosing a server, signing in, staying signed in after a restart
- [x] Overview, plan as a list, timeline, skill tree, dependency graph
- [x] Task and milestone pages, burnup chart
- [x] Page editor: text, checklists and tables are shown, typing is saved
- [x] Live editing: phone and server changed the same page and both changes were kept
- [x] Design book: outline and pillars are shown
- [x] Drawer with projects, sub-projects and pages
- [x] Quick add, "Create and open"
- [x] Task menu opens
- [x] Search
- [x] Settings page opens, switching to dark works
- [x] Images (folders) and trash open
- [x] Bottom bar: four views and "More", shrinks when scrolling down
- [x] Top bar comes back when switching views after scrolling
- [x] Splash screen: the mark builds itself, waits for the server, fades into the app; light and dark

## Known bugs

- [ ] **Overview, selecting several tasks:** while selecting, a tap opens the task instead of adding it to the selection, and selected rows are not highlighted. The plan handles both (`TaskRow` in `Plan.kt`); the overview needs the same.
- [ ] **Bulk bar:** the text "1 selected" sits too high, not centred with the icons.
- [ ] **Settings:** the avatar field has an emoji as its label instead of a word.
- [ ] **Bottom bar and lists:** check that the + button never hides the end of a row that matters.

## Built, not tested

- [ ] Splash screen on a device before Android 12 (there `Splash.kt` builds the mark alone)
- [ ] Creating an account, resetting a password, session ended, offline sign, no connection
- [ ] Landing page motion and shared element transitions: only still pictures were looked at
- [ ] Bulk actions: status, priority, move, mark, labels, group, archive, trash
- [ ] Undo, from the top bar and from the notice
- [ ] Actions in the menus of tasks, milestones, groups, projects and pages
- [ ] Plan as cards, "Hide finished", "Archive finished"
- [ ] Releases: status, channels, changelog
- [ ] Filters by status, mark and label, managing marks
- [ ] New project, first project page, sub-projects
- [ ] Design book: reading, overview, questions and decisions, templates, glossary, catalogs, history, export as Markdown, a section's own page
- [ ] Editor: formatting bar, `/` menu, mentions, tables, pictures, several people's cursors
- [ ] Images: upload, folders, viewer
- [ ] Archive, restoring from the trash, deleting for good
- [ ] Sharing, shared projects and pages, view-only access, links that open the app
- [ ] Settings: profile, password, tokens, people, image limits, Codecks import
- [ ] Dictation, refining a task in Godot
- [ ] The app against a server without live editing (only the engine was tested that way)
- [ ] Tablet: page beside the list, fixed drawer, all views in the bar
- [ ] Small phones (360 dp), large font sizes, TalkBack, reduced motion

## Not done

- [ ] Release build (minified): started once and stopped before it finished. Check the rules for `YNative` (JNI) and serialization, then test the result on a device
- [ ] Signing and a way to deliver the app
- [ ] Unit test for `layers()` in `Board.kt`
- [ ] `:engine:test` with `ServerTest` against a running server, after the last changes to the store (`connect` and `enter` now run in the store's own scope). The run without a server passed
- [ ] Remove `navigation-compose` and `hilt-lifecycle-viewmodel-compose` if nothing uses them
- [ ] Mention the Android app in the `README.md` and `CLAUDE.md` of the repository
- [ ] Push `master`
- [ ] Flaky web test in `src/server/routes.test.ts` (change stream that ends by itself): a `ping` can arrive within the 150 ms

## Missing compared with the desktop

- [ ] Reordering by dragging. For now: "Move up" and "Move down" in the menus
- [ ] Editing drawings, see "Future scope" in `README.md`
- [ ] Editor: selecting across several lines
- [ ] Editor: glossary terms are not highlighted
- [ ] Editor: the `/` menu cannot create a subpage, a catalog or a drawing
- [ ] Design book: export as PDF, background image of a section
- [ ] Dependency graph: lines do not bend around cards

## Emulator "is not responding"

Most likely cause: the computer ran out of memory. Swap was full (4 GB of 4 GB) while three build processes held about 7 GB
and a second emulator another 4 GB. The second emulator is gone, builds now use one process that ends after ten idle
minutes (`gradle.properties`), and free memory rose from 7.7 to 17.8 GB.

- [ ] Watch whether the message comes back. If it does with enough free memory, try other graphics settings for the emulator
