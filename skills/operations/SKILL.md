---
name: operations
description: Run a live Homespun app. Covers status, deploys, going back, backups on and off the computer, restores, updates, logs and finding out what is wrong. Use when shipping a change or when the owner says something is broken.
---

# Operations

`bin/homespun status` first, always. It says what is live, whether it answers, what is not deployed yet, when the last backup was, and whether tasks failed.

## Deploy

Commit, then `bin/homespun deploy`. It builds that commit in a folder of its own, checks and tests it, starts it on a copy of the data, and only then switches, with a second or two of downtime. If the new version isn't healthy, the old one is put back with its data as it was. Push to the private repository too.

The live app never runs from the checkout, so half-finished work can't break it.

Each deploy keeps a snapshot of the database from just before (the last five). They are for going back, not backups: they have no pictures and are on the same disk.

## Go back

`bin/homespun rollback` returns to the version before; `--to <commit>` to an earlier one. If the data changed shape in between, it stops and asks:

- `--keep-data`: the older code on today's data. Right when the newer version only added things, which is our rule.
- `--restore-data`: also puts the database back as it was then. **What the owner added since disappears from the app.** Ask them first. Pictures added since stay on disk but aren't shown, and ones deleted since are gone.

The bad commit is still in Git: revert or fix it before the next deploy. If the checkout itself is broken, the live copy of the command still works: `~/.homespun/<instance>/current/bin/homespun rollback`.

## Back up

`bin/homespun backup` puts the database, pictures, videos and settings in one checked file, while the app runs. Take one before anything risky. `backup list` shows them, `backup verify <file>` checks one end to end. Nothing deletes old backups; look at `status` and the disk now and then, and ask before removing any.

**A backup on the same computer doesn't survive that computer.** Get a copy elsewhere, and agree with the owner how often. Choose one:

| Way | Good when | Notes |
| --- | --- | --- |
| Time Machine or an external disk | They already have one | Covers `~/.homespun`. Copying a database while it is in use can spoil the copy, so restore from a `backup` file inside it. |
| Another of their computers | There is one that is often on | `rsync` or `tailscale file cp`, after `backup`. |
| [restic](https://restic.net) or [rclone](https://rclone.org) to Backblaze B2, S3 or similar | It should happen without a thought | Cheap and off site. Encrypt it (restic always does), and keep the password somewhere other than this computer. |
| [Litestream](https://litestream.io) | Losing even an hour matters | Copies the database as it changes. Pictures need restic or rclone as well. |
| A cloud drive folder | It is all they have | The file isn't encrypted, so the provider could read it. Encrypt it first. |

For a routine, write a small task in `src/tasks/` that calls `createBackup` and then runs the copy; have it notify the owner when it fails. Once, prove that a backup works by restoring it into a folder of its own, which leaves the live app alone: `HOMESPUN_HOME=~/try-restore bin/homespun restore <file> --yes`.

If the owner would rather not keep a computer on, the app is plain Node with one data folder: a small rented server on the same tailnet runs it unchanged. Serverless hosts don't fit, because it needs its own disk and a process that stays up.

A backup file holds everything private, including the keys for notifications.

## Restore

Ask the owner, then `bin/homespun restore <file> --yes`. It checks the file, stops the app, swaps the data, and starts it again. What was there is moved to `backups/before-restore-…`; restoring that folder undoes it. It works on a damaged database too, which is then kept in that folder.

## When something is wrong

| Sign | Look at |
| --- | --- |
| The phone says it can't reach the app | Is Tailscale on, on the phone and here? `status`, then `network check` |
| `status` says NOT ANSWERING | `service logs`, then `service restart`, then `rollback` |
| Certificate errors | `~/.homespun/<instance>/logs/caddy.log`; most often the DNS token |
| A reminder didn't come | `tasks history <id>` says ran, failed or skipped, and why; `push list` shows enrolled devices |
| Notifications stopped on one device | Settings in the app, off and on again. iPhones drop them if the app is taken off the home screen |
| `There is no live version` but there was | `deploy`, or `rollback --to <commit>`. The data is untouched; `restore` and `backup list` work without a live version |
| `backup` says a picture is missing or damaged | No new backup is made until it is put right. It names the file: `tar -xf <older backup> -C ~/.homespun/<instance>/media originals/<file>` puts it back. If no backup has it, ask the owner, then `media remove <id>` (the file's name without its ending) |
| Videos have no poster | Is `ffmpeg` installed? `service restart` after installing it |
| `Something else is already using port` | `lsof -i :4170`; choose another with `config port`, and update Caddy with `network start` |

Logs are `~/.homespun/<instance>/logs/`. Before opening the live database yourself, use the CLI. If you must look: `sqlite3 -readonly`.

## Keep it current

Every month or two: `npm outdated`, update, read what changed for major versions, `npm run check && npm test && npm run build && npm run smoke`, look at the main pages, deploy. Update the computer, Tailscale and Caddy too. After a new major version of Node, `service restart` and check `status`.

To take in improvements from the starter: `git fetch starter`, read `git log`, and pick what helps with `git cherry-pick`. The two grow apart, and that is fine.
