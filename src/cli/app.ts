// Commands over the app's own data. Each one calls the same function a page would; add a feature's commands here.

import { config } from '#/server/env.ts'
import { addMediaFile, listMedia, removeMedia } from '#/server/media.ts'
import { listDevices, notify } from '#/server/push.ts'
import { search } from '#/server/search.ts'
import * as tasks from '#/server/tasks/scheduler.ts'
import { CliError, command, json, size, table, wholeNumber } from './command.ts'

const when = (date: Date | null, timezone = config().timezone): string | null =>
  date === null ? null : new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: timezone }).format(date)

const showRun = (run: tasks.TaskRun) => [run.id, run.scheduleId, run.status, when(run.startedAt), run.attempt === 0 ? run.trigger : `retry ${run.attempt}`, run.output?.replaceAll('\n', ' / ') ?? '']

export const appCommands = [
  command({
    name: 'search',
    usage: '<words> [--kind k] [--limit n]',
    about: 'Find anything the app has indexed',
    options: { kind: { type: 'string' }, limit: { type: 'string' } },
    min: 1,
    max: 50,
    run: ({ args, options }) => {
      const data = search(args.join(' '), { kind: options.kind, limit: wholeNumber(options.limit, 'limit') })
      return { data, text: table(data.map((h) => [h.kind, h.title, h.path, h.snippet]), 'Nothing found.') }
    },
  }),

  command({
    name: 'media list',
    usage: '[--limit n]',
    about: 'Pictures and videos, newest first',
    options: { limit: { type: 'string' } },
    run: ({ options }) => {
      const data = listMedia(wholeNumber(options.limit, 'limit'))
      return { data, text: table(data.map((m) => [m.id, m.kind, size(m.bytes), m.width === null ? null : `${m.width}x${m.height}`, m.name])) }
    },
  }),
  command({
    name: 'media add',
    usage: '<file…>',
    about: 'Copy pictures or videos into the app',
    min: 1,
    max: 1000,
    run: async ({ args }) => {
      const data = []
      for (const file of args) data.push(await addMediaFile(file))
      return { data, text: data.map((m) => `${m.id}  ${m.name}`).join('\n') }
    },
  }),
  command({
    name: 'media remove',
    usage: '<id>',
    about: 'Delete one picture or video for good',
    min: 1,
    run: async ({ args }) => {
      if (!(await removeMedia(args[0]!))) throw new CliError('There is no such picture or video.')
      return { data: { removed: args[0] }, text: 'Deleted.' }
    },
  }),

  command({
    name: 'push list',
    about: 'Devices that get notifications',
    run: () => {
      const data = listDevices().map(({ id, label, createdAt, lastSentAt }) => ({ id, label, createdAt, lastSentAt }))
      return { data, text: table(data.map((d) => [d.id, d.label, `last sent ${when(d.lastSentAt) ?? 'never'}`]), 'No devices. Turn notifications on in the app, under Settings.') }
    },
  }),
  command({
    name: 'push send',
    usage: '--title t [--body b] [--path /page] [--tag g]',
    about: "Notify all the owner's devices",
    options: { title: { type: 'string' }, body: { type: 'string' }, path: { type: 'string' }, tag: { type: 'string' } },
    run: async ({ options: { title, ...rest } }) => {
      if (title === undefined) throw new CliError('Give a --title.')
      const data = await notify({ title, ...rest })
      return { data, text: `Sent to ${data.sent}, failed ${data.failed}, no longer enrolled ${data.removed}.` }
    },
  }),

  command({
    name: 'tasks list',
    about: 'Tasks, and what is scheduled',
    run: () => {
      const data = { tasks: tasks.listTasks().map(({ name, description, schedule }) => ({ name, description, builtIn: schedule ?? null })), schedules: tasks.listSchedules() }
      const rows = data.schedules.map((s) => [s.id, s.task, s.cron ?? 'once', !s.enabled ? 'paused' : s.nextRunAt === null ? 'done' : `next ${when(s.nextRunAt, s.timezone)} ${s.timezone}`])
      return { data, text: `Tasks\n${table(data.tasks.map((t) => [`  ${t.name}`, t.description]))}\n\nSchedules\n${table(rows.map(([id, ...rest]) => [`  ${id}`, ...rest]), '  None.')}` }
    },
  }),
  command({
    name: 'tasks run',
    usage: '<schedule or task> [--input json]',
    about: 'Run one now and wait for it',
    options: { input: { type: 'string' } },
    min: 1,
    run: async ({ args, options }) => {
      let run = await tasks.runNow(args[0]!, json(options.input, 'input'))
      if (run.status === 'running') {
        tasks.stopRuns('Stopped with the command that ran it.')
        run = tasks.history({ id: run.scheduleId, limit: 1 })[0]!
      }
      if (run.status !== 'ok') throw new CliError(`${run.status}: ${run.output ?? ''}`, run)
      return { data: run, text: run.output ?? 'Done.' }
    },
  }),
  command({
    name: 'tasks schedule',
    usage: '<task> --id i (--cron "0 8 * * 1" | --at 2027-03-01T09:00) [--timezone z] [--input json] [--retries n]',
    about: 'Schedule a task, repeating or once; the same --id replaces',
    options: { id: { type: 'string' }, cron: { type: 'string' }, at: { type: 'string' }, timezone: { type: 'string' }, input: { type: 'string' }, retries: { type: 'string' } },
    min: 1,
    run: ({ args, options: { id, cron, at, timezone, input, retries } }) => {
      if (id === undefined || (cron === undefined) === (at === undefined)) throw new CliError('Give an --id, and either --cron or --at.')
      const common = { id, task: args[0]!, timezone, input: json(input, 'input'), retries: wholeNumber(retries, 'retries') }
      const data = tasks.schedule(cron === undefined ? { ...common, at: at! } : { ...common, cron })
      return { data, text: `Next: ${when(data.nextRunAt, data.timezone)} ${data.timezone}` }
    },
  }),
  ...([true, false] as const).map((on) =>
    command({
      name: on ? 'tasks resume' : 'tasks pause',
      usage: '<schedule>',
      about: on ? 'Start a paused schedule again, from now' : 'Stop a schedule without removing it',
      min: 1,
      run: ({ args }) => {
        const data = tasks.setEnabled(args[0]!, on)
        return { data, text: on ? `Next: ${when(data.nextRunAt, data.timezone)}` : 'Paused.' }
      },
    }),
  ),
  command({
    name: 'tasks remove',
    usage: '<schedule>',
    about: 'Remove a schedule',
    min: 1,
    run: ({ args }) => {
      if (!tasks.unschedule(args[0]!)) throw new CliError(`There is no schedule "${args[0]}".`)
      return { data: { removed: args[0] }, text: 'Removed.' }
    },
  }),
  command({
    name: 'tasks history',
    usage: '[schedule] [--limit n]',
    about: 'What ran, what was skipped and what went wrong',
    options: { limit: { type: 'string' } },
    max: 1,
    run: ({ args, options }) => {
      const data = tasks.history({ id: args[0], limit: wholeNumber(options.limit, 'limit') })
      return { data, text: table(data.map(showRun)) }
    },
  }),
]
