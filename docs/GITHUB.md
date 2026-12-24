# Projects on GitHub

Everybody can keep a project of theirs in a repository on GitHub. Tasker sends every change there by itself, and the
project can be restored from it, on the same server or on another one. This is separate from the
[backups of the whole server](BACKUP.md), which are the administrator's.

- [Switch it on (administrator)](#switch-it-on-administrator)
- [What GitHub is asked for](#what-github-is-asked-for)
- [Keep a project on GitHub](#keep-a-project-on-github)
- [Private, public, encrypted](#private-public-encrypted)
- [Restore from GitHub](#restore-from-github)
- [What is in the repository](#what-is-in-the-repository)
- [When something goes wrong](#when-something-goes-wrong)

## Switch it on (administrator)

Open `/admin`, **GitHub sync**.

1. Set up signing in with GitHub, if that is not done yet. Create an app at
   <https://github.com/settings/applications/new>. The page shows the callback address to paste there; it is
   `https://<your address>/api/oauth/github/callback`. Paste the client ID and the client secret back into Tasker.
2. Turn on **Let people keep projects on GitHub**.

Until both are done, nobody sees anything of it. An app that already exists for signing in works as it is: same app,
same address, nothing to change at GitHub. If you turn the switch off later, nothing more is sent. What people set up is
kept and goes on when you turn it on again.

## What GitHub is asked for

| When | Permission | Why |
|---|---|---|
| Signing in | `read:user`, `user:email` | Name, address and picture |
| Connecting GitHub for copies | `repo` | Create repositories and write to them, private ones included |

`repo` is broad: it covers **all** repositories of the person. An OAuth app on GitHub has no smaller permission that
works with private ones. Tasker only touches the repositories that somebody chooses in it. Each person agrees for
themselves, only when they connect, and may use another GitHub account than the one they sign in with.

The access is stored encrypted with the key of the server (`SERVER_KEY` or `server.key`). It ends when the person chooses
**Disconnect** in Tasker, which deletes it there, or removes the app at <https://github.com/settings/applications>.

If an organisation owns repositories and restricts apps, it has to allow this one. Tasker creates new repositories in the
person's own account only.

## Keep a project on GitHub

In the menu of a project choose **Keep on GitHub**. Only the owner of the project can. Connect GitHub, choose a name, who
can see it and whether the copy is encrypted, then **Start**.

- Sub-projects go along.
- A change is sent about a minute after the last one, and at the latest after ten minutes of steady work.
- It goes one way, from Tasker to GitHub. What somebody changes in Tasker's files on GitHub is written over. Other files in
  the repository are left alone.
- Not sent: the trash, who the project is shared with, accounts and settings.
- A repository that already has something else in it is refused.

**Stop** ends it. The repository stays on GitHub as it is.

## Private, public, encrypted

| | Not encrypted | Encrypted |
|---|---|---|
| **Private** | You and people you invite on GitHub can read it | Only with the key |
| **Public** | Anybody on the internet can read everything in the project | Anybody can see that there is a copy, how large it is and when it changes. Reading it needs the key |

The key has 32 letters and digits. **Save it outside of Tasker.** The server keeps it as well, encrypted, so that you can look
at it again as long as the project is kept there. If the server is gone, only your own copy of the key opens the files. Nobody
can recover it, neither GitHub nor the administrator.

A project that is encrypted in Tasker can only be kept encrypted. If a project becomes encrypted later while its copy is
readable, nothing more is sent. The old copy and its history stay readable on GitHub until you delete the repository. The same
is true for everything that was ever sent to a public one.

Whoever runs the Tasker server can read what is on it, so also what is sent. See the README on encrypted projects.

## Restore from GitHub

Where you create a project, choose **Restore from GitHub**, then the repository. If the copy is encrypted, Tasker asks for the key.

- It always becomes a **new** project. Nothing that exists is changed.
- Tasks and milestones get new numbers. `$142` in texts is changed to match.
- A project that was encrypted in Tasker becomes encrypted again, with a new key that the server keeps.
- With **Keep this copy up to date from now on**, the new project goes on in the same repository, with the same key.

Everything that comes from a repository is checked first. If something does not fit, no project is made.

## What is in the repository

Not encrypted:

| Path | Contents |
|---|---|
| `.tasker/data.json` | Everything, for restoring |
| `pages/` | Notes as Markdown |
| `tasks/` | Milestones and tasks as a list |
| `design/` | The design book |
| `files/` | Pictures and files |

Encrypted, there are only `.tasker/data` and `files/`, both AES-256-GCM, with names that say nothing. The name of the project is
not shown either; only the name of the repository, which you choose, is.

## When something goes wrong

Tasker shows the reason in **Keep on GitHub** and tries again by itself, at first after five minutes, later less often.

| Message | What to do |
|---|---|
| GitHub no longer accepts the connection | Connect again. The app was removed at GitHub, or its secret was renewed |
| The repository is public now | It was private when it was set up. Make it private again, or stop and set it up anew |
| There is no such repository | It was deleted or renamed. Stop and start again with the new name |
| GitHub asks for a break | Many pictures or files at once. It goes on by itself where it stopped |
| The project is too large | One part is larger than 95 MB, which GitHub does not take |

A single picture or file above 95 MB is left out of the copy.
