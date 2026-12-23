# Updates and About in every client (approved 2026-12-24)

## Intent
Every client says which version it is, who makes it and where the source is. Installed clients
(desktop, Android) find and install new releases themselves, as Domus and RideLink do.

## Design
- About (web, desktop, Android): version and build, source, licence, developer card (bundled photo,
  GitHub, aiyu.co.in), credit to tomate_salat for the original Tasker.
- Updates (desktop, Android): "check automatically" (on by default), channel alpha/beta/stable
  (default: that of the installed build), "Check now", release notes, progress. At start a new version
  is offered once; "Later" is remembered for it. Installing is always confirmed.
- Updates (web): a browser cannot update a Docker server. It says a newer version exists and shows the command.
- Layout: web settings become list then page on narrow screens; Android gets grouped sections,
  two columns on wide screens. Settings and About only.

## Approaches
1. Own small updater on the GitHub releases API (chosen): no new dependency, same as Domus and RideLink.
2. electron-updater: needs latest.yml files in releases, does nothing for Android or web.
3. Only a link to the releases page: smallest, but no auto update.

## Not included
Layout changes to other screens. Silent install. iOS or macOS updates.
