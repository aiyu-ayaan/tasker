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
- It goes one way, from Tasker to GitHub. If somebody changes Tasker's files on GitHub, Tasker stops and asks before it writes over them. Other files in
  the repository are left alone.
- Not sent: the trash, who the project is shared with, accounts and settings.
- A repository that already has something else in it is refused.

### When it is sent

You choose, and can change it at any time:

| Choice | What happens |
|---|---|
| Every hour, 6 hours or day | Everything that changed since goes at once. Every hour is the default |
| After 10, 25 or 100 changes | Writing in one page for an hour is one change. What is left goes once a day |
| Only when I press Sync now | Nothing goes by itself |

If nothing has changed, GitHub is not asked at all. The server does this by itself from the moment it starts, also when nobody has
Tasker open. The Android app reminds it in the background about every half hour.

### So that GitHub does not take you for a spammer

GitHub can lock accounts that write too much. Tasker keeps these limits for each person, over all their projects, whatever
anybody presses:

- By itself a project is sent at most every 15 minutes, with the button at most every 2 minutes.
- One thing at a time, with a pause of one and a half seconds, and at most 300 an hour. GitHub allows 500. A project with very many
  pictures therefore needs some hours the first time and goes on where it stopped.
- At most 5 new repositories an hour.
- If GitHub asks for a break, nothing at all is sent for as long as it says, and at least 15 minutes. This also holds after a restart.
- If something goes wrong, Tasker waits 15 minutes, then 30, then an hour, up to a day. If only you can put it right, for example
  because the repository was deleted, it stops and says so.

### Several devices, several servers

Computers and phones do not send anything to GitHub themselves. They save to your Tasker server, and only the server sends. So all of
them show the same state, and pressing **Sync now** on two of them makes one commit. What a phone has changed without a connection
goes along after the phone has reached the server again.

Two Tasker servers can keep the same repository, for example after a restore. Tasker remembers the commit it made last. If there is
another one that changed Tasker's files, it sends nothing and asks: bring that copy back as a new project first, or replace it with
this one. Commits that only touch your own files are no reason to stop.

### From readable to encrypted

**Encrypt this copy** in **Keep on GitHub** replaces a readable copy with an encrypted one in the same repository:

1. You get the key and confirm that you have saved it. Until then nothing changes.
2. Tasker collects the encrypted copy in a branch beside the readable one, `tasker-encrypting`. With many files this can take some hours.
3. It checks that everything arrived and that the key opens the data. A picture or file that the server no longer has is taken from the readable copy.
4. In one step the encrypted copy takes the place of the readable one, and the history goes. Files that Tasker did not make stay as they are.

If anything goes wrong before the last step, the readable copy is still there, and Tasker goes on later. It refuses if the repository
holds another project, or if other branches, tags or pull requests would still show the readable copy.

**Good to know:** GitHub may keep the old commits for a while, and shows them to somebody who may see the repository and has their exact
address. Copies that others made stay with them. If nobody must be able to read the old copy, set the project up in a new repository and
delete the old one on GitHub yourself.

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

Tasker shows the reason in **Keep on GitHub**. What may pass by itself it tries again, less and less often.

| Message | What to do |
|---|---|
| GitHub no longer accepts the connection | Connect again. The app was removed at GitHub, or its secret was renewed |
| The repository is public now | It was private when it was set up. Make it private again, or stop and set it up anew |
| There is no such repository | It was deleted or renamed. Stop and start again with the new name |
| GitHub asks for a break | Nothing. It goes on by itself where it stopped |
| The project is too large | One part is larger than 95 MB, which GitHub does not take |

A single picture or file above 95 MB is left out of the copy.
