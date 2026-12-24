# The mark

A solid T with one task tucked under its arm. The symbol is drawn in a square of 256.

| File | Use |
|---|---|
| `symbol.svg`, `symbol-on-dark.svg` | The mark in colour |
| `symbol-black.svg`, `symbol-white.svg` | One colour only |
| `logo.svg`, `logo-on-dark.svg` | Mark and name (Schibsted Grotesk Bold, as outlines) |
| `app-icon.svg` | Source of `src/client/public/icon-*.png`; the mark stays inside the maskable safe zone |
| `desktop-icon.svg` | Source of `electron/icon.png`: rounded, because Linux and Windows show an icon as it is |

| | On light | On dark | App icon |
|---|---|---|---|
| T | `#1f6350` | `#74c2a8` | `#ffffff` on `#1f6350` |
| Task | `#c9951c` | `#e6ae58` | `#e6ae58` |

Leave at least the width of the stem free around it, and do not show it smaller than 16 px.

The same shape is drawn in `src/client/public/favicon.svg`, `.mark` in `src/client/app.css`, the splash screens
(`src/client/index.html`, `electron/splash.html`, `ic_splash.xml`), `electron/titlebar.html`, `ic_mark.xml` and `Mark.kt`. Change them together.
