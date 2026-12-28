# Homespun: agent guide

One person's private app, on their own always-on computer. You build it; they use it. The owner is usually not technical, so read [working-with-the-owner](skills/working-with-the-owner/SKILL.md) before your first message to them.

One Node process, SQLite through Drizzle, TanStack Start, Tailwind and shadcn. No login: Tailscale decides who can reach it.

## Skills

Read the one that fits before you start.

| When | Read |
| --- | --- |
| Talking with the owner, choosing what to build | [working-with-the-owner](skills/working-with-the-owner/SKILL.md) |
| A new computer, a new app, the private domain | [setup](skills/setup/SKILL.md) |
| Pages, data, commands, tasks, notifications, media, search | [extending](skills/extending/SKILL.md) |
| How anything looks, previews, the component gallery | [design](skills/design/SKILL.md) |
| Deploy, go back, back up, restore, something is broken | [operations](skills/operations/SKILL.md) |

## Commands

```sh
npm ci
npm run dev                 # http://localhost:5470, data in .dev
npm run check && npm test   # types, then the risky paths
npm run build && npm run smoke
bin/homespun --help         # the app's own CLI; --json for you, --dev for .dev data
```

## Where things go

- `src/routes/_app/` pages, `src/nav.ts` the menu, `src/previews/` one file per preview
- `src/server/` the app's logic and data. Never reaches the browser; the build fails if it would.
- `src/functions/` thin server functions a page calls. `src/cli/app.ts` thin commands over the same logic.
- `src/tasks/` scheduled work, one file each, listed in `index.ts`
- `src/lib/hosts.ts` decides what each hostname shows

## Rules

1. **Live data belongs to the live release.** `bin/homespun` hands live commands to the deployed code by itself. Never open `~/.homespun/*/app.db` for writing, and never point a dev server at it.
2. **Private stays private.** The server listens on `127.0.0.1` only. Never `tailscale funnel`, never a public address. No personal data, names, domains or tokens in Git; they live in the data folder.
3. **Migrations only add.** `npm run db:generate -- --name what-changed`, read the SQL, commit it. Drop or rename a column in a later deploy, once nothing uses it, so going back stays easy.
4. **One truth per rule.** A page and a command that do the same thing call the same function in `src/server/`.
5. **Ask before anything the owner can't undo:** deleting their data, a restore, changes to DNS or Tailscale, or sending anything to other people.
6. **Look at what you made**, at phone and computer width, light and dark, before you say it is done.
7. Add a package when it replaces real work, not before.

Finished means: checks and tests pass, it is committed, it is deployed if the owner is waiting for it, and you said plainly what you did not check.
