# Tasker for Android

Native client for a Tasker server: Kotlin, Jetpack Compose with Material 3 Expressive, Hilt.
What is done and what is open: [TODO.md](TODO.md).

## Modules

| Module | Contents |
|---|---|
| `:app` | Shell: bars, drawer, quick add, bulk actions, dialogs, Hilt setup |
| `:feature:onboarding` | Landing page, server, signing in |
| `:feature:plan` | Plan, tasks, milestones, releases, timeline, graph, skill tree |
| `:feature:pages` | Overview, pages, design book |
| `:feature:library` | Images, archive, trash, search, sharing, settings |
| `:ui` | Theme, shapes, motion, all strings and shared components |
| `:editor` | Editor for pages and descriptions |
| `:engine` | Pure Kotlin: models, logic, HTTP, change events, live socket, Markdown |
| `:ydoc` | Packages the Rust core in `ydoc/rust` (Yjs through `yrs`) |

## Build

Needs JDK 17, the Android SDK with an NDK, Rust with the Android targets, and `cargo-ndk`.

    ./gradlew :app:assembleDebug
    ./gradlew :engine:test

If the repository sits on NTFS, set `tasker.buildRoot=/some/ext4/folder` in `local.properties`.

## Editing drawings

Drawings use Excalidraw, an editor made for browsers that has no native Android version. The app shows each one as a
picture; "Edit" opens the task on the web app of the server in a WebView, signed in with the session of the app
(`DrawingEditor.kt`). Nothing from another origin loads in it, it has no access to files, and the page cannot call the
app. The server must therefore serve the web app at the address the app uses: with `pnpm dev` that is port 5173, not 3000.
