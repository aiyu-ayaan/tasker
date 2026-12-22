# Tasker for Android

Native client for a Tasker server: Kotlin, Jetpack Compose with Material 3 Expressive, Hilt.

## Modules

| Module | Contents |
|---|---|
| `:app` | Screens, navigation, strings, Hilt setup |
| `:ui` | Theme, shapes, motion and shared components |
| `:editor` | Editor for pages and descriptions |
| `:engine` | Pure Kotlin: models, logic, HTTP, change events, live socket, Markdown |
| `:ydoc` | Packages the Rust core in `ydoc/rust` (Yjs through `yrs`) |

## Build

Needs JDK 17, the Android SDK with an NDK, Rust with the Android targets, and `cargo-ndk`.

    ./gradlew :app:assembleDebug
    ./gradlew :engine:test

If the repository sits on NTFS, set `tasker.buildRoot=/some/ext4/folder` in `local.properties`.

## Future scope

### Editing drawings

Drawings are view-only on Android. The app shows each one as a picture and says that it cannot be edited there.
On the web and on the desktop, drawings use Excalidraw, an editor made for browsers that has no native Android version,
and rebuilding it is not practical.

A possible way: open the web editor inside the app in a WebView, signed in with the app's session. Nobody has tried yet
how well that works on a phone (touch and stylus, the keyboard, small screens, saving when the app goes to the background).
