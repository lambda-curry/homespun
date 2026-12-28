---
name: extending
description: Add features to a Homespun app. Covers data and migrations, shared logic, pages, CLI commands, scheduled tasks and reminders, notifications, pictures and video, and search. Use for any change beyond how things look.
---

# Extending

One feature is usually: a table, a file of functions in `src/server/`, a page, and a couple of commands. The functions hold the rules; the page and the commands only call them.

## The path of a feature

**Table** in `src/server/db/schema.ts`, then `npm run db:generate -- --name notes`. Read the SQL and commit it with the code. It runs by itself when the app next starts.

**Logic** in `src/server/notes.ts`:

```ts
export function addNote(input: { title: string; body: string }): Note {
  const note = db().insert(notes).values({ id: randomUUID(), ...input }).returning().get()
  indexForSearch({ kind: 'note', ref: note.id, title: note.title, body: note.body, path: `/notes/${note.id}` })
  return note
}
```

SQLite here is synchronous; wrap writes that belong together in `db().transaction(() => …)`.

**Server functions** in `src/functions/notes.ts`. Reads are `GET`, changes are `POST`, and every input is checked:

```ts
export const createNote = createServerFn({ method: 'POST' })
  .validator(z.object({ title: z.string().trim().min(1).max(200), body: z.string().max(20_000) }))
  .handler(({ data }) => addNote(data))
```

**Page** in `src/routes/_app/notes.tsx`, reading in its `loader`; after a change, `await router.invalidate()`. Don't fetch in effects. Add it to `src/nav.ts` if it is a main place. For anything about routing or loading, read the skills in `node_modules/@tanstack/*/skills/`.

**Commands** in `src/cli/app.ts`, so you and other agents can work with the data without the browser:

```ts
command({
  name: 'notes add',
  usage: '--title t [--body b]',
  about: 'Write a note',
  options: { title: { type: 'string' }, body: { type: 'string' } },
  run: ({ options }) => {
    if (options.title === undefined) throw new CliError('Give a --title.')
    const data = addNote({ title: options.title, body: options.body ?? '' })
    return { data, text: data.id }
  },
})
```

`--json`, `--help`, `--dev` and exit codes come by themselves. Return everything useful in `data`. Until it is deployed, a new command works with `--dev` only, because live data is always handled by the live code. Files the CLI imports are run by Node directly, so they can't contain JSX or use `import.meta.glob`; imports end in `.ts`.

**Test** what would hurt if it broke: money, dates, deletion, anything clever. `tests/home.ts` gives a test its own data. Skip markup.

## Scheduled tasks

A file in `src/tasks/`, added to the list in `index.ts`:

```ts
export default defineTask({
  name: 'weekly-plan',
  description: 'Remind the owner to plan meals',
  schedule: { cron: '0 17 * * 0' },          // Sundays at 17:00, in the app's timezone
  run: async ({ signal, log }) => { … },
})
```

Schedules made while the app runs, such as a reminder from a page:

```ts
schedule({ id: `reminder:${note.id}`, task: 'notify', at: '2027-03-01T09:00', input: { title: note.title, path: `/notes/${note.id}` } })
```

`at` runs once, `cron` repeats, the same `id` replaces, `unschedule(id)` removes. `timezone` is per schedule. From the terminal: `tasks list | run | schedule | pause | resume | remove | history`.

What to count on:

- **Never twice at once.** If a run is still going when the next is due, the next is skipped and noted. That holds for a run that is out of time but won't stop.
- **Never at an odd hour.** A run more than 15 minutes late, because the computer was off, is skipped and noted. Set `graceMs` if late is better than never.
- **No retries unless you ask.** `retries: 2` tries again after 1 and 2 minutes. Only for a task that is safe to repeat, since it may have half finished.
- **A time limit** of 10 minutes; change it with `timeoutMs`. Pass `signal` to `fetch` and child processes, and check it in loops. A task that ignores it can't be forced to stop, and **holds its schedule shut** until it ends or the app restarts; `status` counts it as a problem.
- The last 100 runs of each schedule are kept.
- Development runs nothing by itself: `bin/homespun --dev tasks run weekly-plan`.

This is a timer, not a job queue. If work must never be lost, keep it in a table and have a task go through what is left.

## Notifications

`notify({ title, body, path, tag })` from `src/server/push.ts` reaches every device the owner turned on in Settings. `path` is the page a tap opens; `tag` replaces an earlier notice about the same thing. Say the useful part in the title. Send few: people turn off what nags.

They need the real domain over HTTPS, and on iPhone and iPad the app on the home screen. The text passes through Apple's, Google's or Mozilla's service encrypted. To try it: `bin/homespun push send --title Hello --path /settings`, or by hand from a built copy, because `npm run dev` has no service worker.

## Pictures and video

Upload from a page with `useUpload` in `src/components/media.tsx`, or `bin/homespun media add <file>`. Keep the returned `id` in your own table. Show it with `<MediaImage item alt sizes>` and `<MediaVideo item>`.

- Originals are never changed, and are in backups. `/media/<id>?w=480` is a small WebP, made on first need, of a picture or a video's poster; `/media/<id>` is the original, with ranges so video can be scrubbed.
- An original can hold the place a photo was taken. The small versions don't. Send those when something leaves the house.
- Video is not converted. An iPhone's HEVC `.mov` plays on Apple devices and maybe not elsewhere; if that matters, convert on arrival with `ffmpeg`.
- Deleting your record doesn't delete its media: call `removeMedia(id)`.
- For other files, such as PDFs, extend `sniff` in `src/server/media.ts`. Never serve HTML or SVG that someone uploaded without its sandbox header.

## Search

`indexForSearch({ kind, ref, title, body, path })` wherever a record is saved, `removeFromSearch(kind, ref)` wherever it is deleted, `search('tomato so', { kind, limit })` to find. All words must match, the last may be unfinished, accents and endings don't matter. If you add indexing to a table that already has rows, index those once with a small command.
