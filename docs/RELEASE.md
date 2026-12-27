# Releases

A marker at the start of a commit subject on `master` asks for a release.

| Marker | Example |
| --- | --- |
| `!alpha` | nothing released → `0.0.1-alpha.1`, then `-alpha.2` |
| `!beta` | `0.0.1-alpha.3` → `0.0.1-beta.1` |
| `!stable` | `0.0.1-beta.2` → `0.0.1` |
| `!fix`, `!feat`, `!major` | next patch, minor, major |
| `!patch` | rebuild the released version |

A scope limits what is built: `!alpha(android)`, `!fix(docker,desktop)`.

1. The marker opens a release PR (version, build number, `CHANGELOG.md`, download links in the README).
2. Merging that PR releases: images `ghcr.io/aiyu-ayaan/tasker` and `tasker-live`, AppImage, Windows installer,
   signed APK, tag and GitHub Release. To retry a failed one, run the workflow by hand with mode `release`.

## Setup

- Settings → Actions → General → allow GitHub Actions to create pull requests (or add a `RELEASE_TOKEN` secret).
- Secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
- After the first release, check that both packages are public on GitHub.
