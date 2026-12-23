# Android: what is done and what is not

State of 24 December 2026. The work is tracked in https://github.com/aiyu-ayaan/tasker/issues/1.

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
- [x] Add button: scrolled down it gets small, drops to the bar and is pulled in beside it, and goes back the same way
- [x] Selecting several tasks in the overview, changing their priority together, undoing it from the top bar
- [x] Top bar comes back when switching views after scrolling
- [x] Splash screen: the mark builds itself, waits for the server, fades into the app; light and dark

## Known bugs

- [ ] **Bottom bar and lists:** check that the + button never hides the end of a row that matters.

## Ask AI: limits, for later

Tracked in https://github.com/aiyu-ayaan/tasker/issues/25.

- [x] Ask AI for a selection or the page, Replace, Insert below, Discard, undo and redo, none in encrypted projects
- [ ] Turning the phone to landscape while an answer is open loses the answer, because the layout changes
- [ ] Not tried on a device: the viewer role, Stop, Translate, a result from a tone, AI in task descriptions, back button on the sheet

## Built, not tested

- [ ] Splash screen on a device before Android 12 (there `Splash.kt` builds the mark alone)
- [ ] Creating an account, resetting a password, session ended, offline sign, no connection
- [ ] Landing page motion and shared element transitions: only still pictures were looked at
- [ ] Bulk actions: status, move, mark, labels, group, archive, trash
- [ ] Undo from the notice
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
- [ ] Settings: profile, password, tokens, Codecks import
- [ ] Dictation, refining a task in Godot
- [ ] The app against a server without live editing (only the engine was tested that way)
- [ ] Tablet: page beside the list, fixed drawer, all views in the bar
- [ ] Small phones (360 dp), large font sizes, TalkBack, reduced motion

## Not done

- [x] Release build (minified, 7.9 MB): signs in, loads everything, opens a page and saves typing on the emulator. Not yet tried on a real phone
- [ ] Signing and a way to deliver the app

## Missing compared with the desktop

- [ ] Reordering by dragging. For now: "Move up" and "Move down" in the menus
- [x] Editing drawings: the web editor in a WebView, see "Editing drawings" in `README.md`
- [ ] Editing drawings: inserting a picture (the WebView has no file chooser), stylus, and a real phone are not tried
- [ ] Editor: selecting across several lines
- [ ] Editor: glossary terms are not highlighted
- [x] Editor: the `/` menu offers the same as the desktop, with toggles, callouts and links to pages
- [x] Editor: colours, equations, columns, synced pages, buttons, catalogs, people, files with video and audio, new drawings
- [ ] Editor: an equation inside a line shows its source; the rendered one appears below the line when the caret is in it
- [ ] Design book: export as PDF, background image of a section
- [ ] Dependency graph: lines do not bend around cards

## Emulator "is not responding"

Not explained yet. Measured on 23 December 2026 with 15 GB of memory free:

- In normal use the thread of the emulator window never got stuck, and Android itself recorded no app that hung.
- Closing a new emulator took 8 s, because it saves its state (about 4 GB for `android17`). Started with `-no-snapshot`
  it took 1 s, but starting then takes 16 s instead of 4. GNOME calls a window unresponsive after 5 s.
- Earlier the computer had run out of memory (swap full, two emulators, three build processes). Builds now use one
  process that ends after ten idle minutes (`gradle.properties`).

- [ ] Use `emulator -avd android17 -gpu host -no-snapshot` for a while and see whether the message comes back
