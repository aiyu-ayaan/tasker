# Backups

Tasker puts everything on the server into one encrypted zip file, by itself on a schedule, and sends it to as many
places as you like. The same file brings the whole server back, also on another machine.

Everything is set up in the browser under **`/admin`, Backups**. Only the key comes from the server's environment.

- [Set it up](#set-it-up)
- [What is in a backup](#what-is-in-a-backup)
- [Places](#places)
- [Schedule](#schedule)
- [Messages](#messages)
- [Restore](#restore)
- [Move to another server](#move-to-another-server)
- [When something goes wrong](#when-something-goes-wrong)

Somebody who only wants a copy of a project of their own finds it in [Projects on GitHub](GITHUB.md).

## Set it up

1. Make a key and put it into `.env` beside `docker-compose.yml`. It needs at least 16 characters.

   ```bash
   echo "BACKUP_KEY=$(openssl rand -hex 32)" >> .env
   docker compose up -d
   ```

2. **Keep the key in a second place**, such as a password manager. Without it nobody can open a backup, not even you.
   Changing it later is possible, but older backups still need the old one.
3. Open `/admin`, Backups. Add a place and press **Test**: Tasker writes a small file there, looks for it and deletes it.
4. Press **Back up now**.
5. Turn on the schedule, and add a channel so that you hear when a backup fails.

## What is in a backup

| In the zip | What it is |
| --- | --- |
| `tasker.db` | The database: projects, tasks, pages, the design book, people with their password hashes, sharing, access tokens, all settings, sign-in providers, AI services, and the set-up of the backups themselves |
| `files/` | Pictures and files, from the folder or the bucket they are kept in |
| `server.key` | The keys that open what is sealed in the database: encrypted projects, API keys, passwords of the places. `SERVER_KEY` is in it too if you have set one |
| `manifest.json` | Version, time, and the SHA-256 of each part |

It is an ordinary zip file with AES-256. 7-Zip and similar programs open it with `BACKUP_KEY` as the password. The
contents are encrypted; the names and sizes of the files inside are not.

**Not in it**

- Sessions and open password links. After restoring, everybody signs in again, and a device that was signed out does
  not come back.
- What was typed in the last seconds into an open page. The live server hands text over at the latest after 10 seconds.
- `.env` itself, except `SERVER_KEY`. `LIVE_SECRET` can be a new one; note `AWS_*` and the ports yourself.

## Places

A backup goes to every place that is on. Each has its own number of backups to keep. Older ones are deleted only after
the new one has arrived with its full size. Give each server a folder of its own: two servers in one folder would
delete each other's backups.

| Kind | What to enter |
| --- | --- |
| **Folder on the server** | A path, or nothing for `backups` beside the database (`/data/backups` in Docker) |
| **S3 or compatible** | Endpoint, bucket, access key, and if needed region and a folder. The key needs to read, write, list and delete. Up to 5 GB per backup |
| **WebDAV** | The address of the folder, user and password. Nextcloud: `https://cloud.example.com/remote.php/dav/files/NAME/Tasker` with an app password |
| **Google Drive** | Nothing; see below |

A folder in Docker is inside the volume `tasker-data`. To have it on a disk of the host, add it to
`docker-compose.override.yml` and enter `/backups` as the folder. The container writes as user 1000:

```yaml
services:
  tasker:
    volumes:
      - /mnt/disk/tasker-backups:/backups
```

A folder on the same disk does not help when the disk breaks. Use at least one place somewhere else.

**Google Drive** uses the Google app that also signs people in:

1. Open `/admin` in a browser, not in the desktop app, and choose **Add a place**, Google Drive. If Google is not set up
   yet, the form shows every step with links and the redirect address to copy.
2. In the Google Cloud console, turn on the **Google Drive API**.
3. Create an OAuth client of the type "Web application" with that redirect address, and copy its client ID and secret into
   the form. Google accepts only a domain with https, or localhost.
4. Press **Save and connect** and agree at Google.

While the app is in testing, Google ends the connection after 7 days. Publish it to keep it. If Google was set up for
signing in before, only steps 2 and 4 are left. The form says so when the address you use will not do.

Backups go to the folder "Tasker backups". Tasker sees only files it has made itself.

## Schedule

Turn it on, choose every day, every week, every month or several times a day, set the time and press **Save**. The card
shows when the next backup runs.

For anything else there is **Custom (advanced)**: a cron expression with five parts, minute, hour, day of the month,
month, weekday.

| Expression | When |
| --- | --- |
| `0 3 * * *` | Every day at 3:00 |
| `0 */6 * * *` | Every 6 hours |
| `30 2 * * 1-5` | Monday to Friday at 2:30 |
| `0 3 1 * *` | On the first of the month at 3:00 |

The time zone is that of the browser in which the schedule was saved. If the server was off at the time, it makes one
backup when it is back. Only one backup runs at a time.

## Messages

Each channel hears of every backup, or only of those that fail. **Test** sends a message right away.

| Kind | What to enter |
| --- | --- |
| **Telegram** | The token of a bot from @BotFather and the chat ID. Write to the bot once first |
| **ntfy** | The address with the topic, for example `https://ntfy.sh/a-name-nobody-guesses`, and a token if it is protected |
| **Gotify** | The address of the server and the token of an application |
| **Discord**, **Slack** | The address of a webhook |
| **Webhook** | Any address. It gets a POST with JSON: `event` (`backup`, `restore`, `test`), `ok`, `title`, `text`, `at` |

## Restore

Restoring **replaces everything**: projects, people, passwords, settings. Only the owner of the server can do it, with
their password.

1. In `/admin`, Backups, press **Restore** at a backup, or **Restore from a file** for one you have downloaded.
2. Tasker opens the file with `BACKUP_KEY` and checks every part. If anything is wrong, it stops and nothing has changed.
3. It makes a backup of the present state in the `backups` folder. Its name ends in `-before-restore`, and it is never
   deleted by itself.
4. The server stops. Docker starts it again, and that start puts the backup in place. Without Docker or another
   program that restarts it, start it yourself.
5. Everybody signs in again.

What was there before also stays beside the database in `tasker.db.before-restore`, until the next restore. Delete it
when all is well; it needs as much space as the data and is not encrypted.

An older backup works on a newer Tasker. A backup from a newer Tasker is refused: update the server first.

**When the server no longer starts**, do it on the command line:

```bash
docker compose stop tasker
docker compose run --rm tasker node dist/server/restore.js /data/backups/tasker-2026-12-24T03-00-00Z.zip
docker compose up -d
```

The first command checks the file and lays it ready; nothing changes until the server starts. For a file on the host,
add `-v "$PWD:/in"` after `--rm` and use `/in/<file>.zip`. Without Docker: `BACKUP_KEY=… DATABASE_PATH=… node dist/server/restore.js <file>`.

## Move to another server

1. On the old server, press **Back up now** and download the file.
2. Set the new server up as in the [README](../README.md#run-your-server), with the **same `BACKUP_KEY`**.
3. Create a first account there. It disappears with the next step.
4. Under `/admin`, Backups, choose **Restore from a file**.
5. Sign in with the account from the old server. If the address changed, enter the new redirect addresses at Google,
   GitHub or Microsoft, and save the provider once under Sign-in.
6. Turn off the schedule on the old server, or both write to the same places.

## When something goes wrong

Every run in "The last runs" has a **Log**: each step with its time, and for a failed step the technical cause, such as
`ECONNREFUSED` or the HTTP status. Passwords are not in it; names of places and paths can be, so read it before you pass
it on. The same lines are in the log of the server: `docker compose logs tasker`.

| Message | What to do |
| --- | --- |
| "Back up now" is disabled | The list above it says what is missing: `BACKUP_KEY`, or a place that is on. The test of a place works without the key, backups do not |
| "Backups cannot run yet", "BACKUP_KEY is not set" | `BACKUP_KEY` is missing. Set it in `.env` and run `docker compose up -d`; `docker compose restart` does not read `.env` again |
| "BACKUP_KEY on the server is too short" | It needs at least 16 characters |
| "made with another BACKUP_KEY" | Put the key of that time into `.env` for restoring |
| "damaged or not one of Tasker" | The file is incomplete or was changed. Download it again, or take another |
| "comes from a newer version" | Update Tasker, then restore |
| "did not arrive there complete" | The place is full or cuts large files off. A proxy in front of WebDAV often limits the size of uploads |
| "cannot be opened any more" | The key of the server changed. Enter the password of the place or channel again |
| A large file is refused at "Restore from a file" | The proxy in front of Tasker limits uploads. Copy the file to the server and use the command line |

A backup that nobody has ever restored is a hope. Try it once on a second machine.
