import { home } from './home.ts'
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import { z } from 'zod'
import { db } from '../src/server/db/index.ts'
import { schedules, taskRuns } from '../src/server/db/schema.ts'
import { defineTask } from '../src/server/tasks/define.ts'
import { getSchedule, history, nextRun, parseOnce, runNow, schedule, setEnabled, startScheduler, syncCodeSchedules, tick, useTasks } from '../src/server/tasks/scheduler.ts'

assert.ok(home)
let ran: unknown[] = []
let release: () => void = () => {}
const quick = defineTask({ name: 'quick', description: '', input: z.object({ n: z.number() }).optional(), run: ({ input }) => void ran.push(input) })
const slow = defineTask({ name: 'slow', description: '', run: () => new Promise<void>((done) => (release = done)) })
const broken = defineTask({
  name: 'broken',
  description: '',
  run: () => {
    ran.push('try')
    throw new Error('no luck')
  },
})
const polite = defineTask({ name: 'polite', description: '', timeoutMs: 30, run: ({ signal }) => new Promise<void>((_, fail) => signal.addEventListener('abort', () => fail(signal.reason))) })
const deaf = defineTask({ ...slow, name: 'deaf', timeoutMs: 30 })
const lateFailure = defineTask({ name: 'late-failure', description: '', run: () => new Promise<void>((_, fail) => (release = () => fail(new Error('no luck')))) })
const all = [quick, slow, broken, polite, deaf, lateFailure]
useTasks(all)

const T0 = new Date('2027-03-01T12:00:00Z')
const after = (minutes: number) => new Date(T0.getTime() + minutes * 60_000)
const statuses = (id: string) => history({ id, limit: 200 }).map((r) => r.status)

beforeEach(() => {
  ran = []
  db().delete(schedules).run()
  db().delete(taskRuns).run()
})

test('times are read on the clock of their own timezone, across daylight saving', () => {
  assert.equal(parseOnce('2027-01-15T09:00', 'America/New_York').toISOString(), '2027-01-15T14:00:00.000Z')
  assert.equal(parseOnce('2027-07-15T09:00', 'America/New_York').toISOString(), '2027-07-15T13:00:00.000Z')
  assert.equal(parseOnce('2027-07-15T09:00Z', 'America/New_York').toISOString(), '2027-07-15T09:00:00.000Z')
  assert.throws(() => parseOnce('tomorrow', 'America/New_York'))
  // The night of 14 March 2027 is an hour short in New York; eight in the morning stays eight in the morning.
  assert.equal(nextRun('0 8 * * *', 'America/New_York', new Date('2027-03-13T14:00:00Z'))!.toISOString(), '2027-03-14T12:00:00.000Z')
})

test('a one-time schedule runs once, with its input', async () => {
  schedule({ id: 'once', task: 'quick', at: after(10), input: { n: 1 } }, T0)
  await Promise.all(tick(after(9)))
  assert.deepEqual(ran, [])
  await Promise.all(tick(after(10)))
  await Promise.all(tick(after(11)))
  assert.deepEqual(ran, [{ n: 1 }])
  assert.equal(getSchedule('once')!.nextRunAt, null)
})

test('bad schedules are refused before they are kept', () => {
  assert.throws(() => schedule({ id: 'a', task: 'quick', at: after(-1) }, T0), /passed/)
  assert.throws(() => schedule({ id: 'a', task: 'quick', cron: 'nope' }, T0))
  assert.throws(() => schedule({ id: 'a', task: 'quick', cron: '0 8 * * *', timezone: 'Mars/Base' }, T0), /timezone/)
  assert.throws(() => schedule({ id: 'a', task: 'quick', cron: '0 8 * * *', input: { n: 'x' } }, T0))
  assert.equal(getSchedule('a'), undefined)
})

test('a run that is still going makes the next one skip, and a manual one refuse', async () => {
  schedule({ id: 'often', task: 'slow', cron: '* * * * *' }, T0)
  const [first] = tick(after(1))
  assert.equal(tick(after(2)).length, 0)
  assert.throws(() => runNow('often'), /already running/)
  assert.deepEqual(statuses('often'), ['skipped-overlap', 'running'])
  release()
  await first
  assert.deepEqual(statuses('often'), ['skipped-overlap', 'ok'])
})

test('missed runs do not pile up: one late record, then the next regular time', async () => {
  schedule({ id: 'hourly', task: 'quick', cron: '0 * * * *', timezone: 'UTC' }, T0)
  await Promise.all(tick(after(60 * 30 + 20)))
  assert.deepEqual(ran, [])
  assert.deepEqual(statuses('hourly'), ['skipped-stale'])
  assert.deepEqual(getSchedule('hourly')!.nextRunAt, after(60 * 31))
  await Promise.all(tick(after(60 * 31 + 5)))
  assert.equal(ran.length, 1)
})

test('failures are only tried again when asked, and then no more than asked', async () => {
  schedule({ id: 'plain', task: 'broken', at: after(1) }, T0)
  await Promise.all(tick(after(1)))
  assert.equal(getSchedule('plain')!.nextRunAt, null)

  schedule({ id: 'again', task: 'broken', at: after(1), retries: 2 }, T0)
  await Promise.all(tick(after(1)))
  for (let i = 0; i < 4; i++) {
    const due = getSchedule('again')!.nextRunAt
    if (due !== null) await Promise.all(tick(due))
  }
  assert.deepEqual(history({ id: 'again' }).map((r) => r.attempt), [2, 1, 0])
  assert.equal(getSchedule('again')!.nextRunAt, null)
})

test('out of time, a task that listens has failed; one that does not holds its schedule until it ends', async () => {
  schedule({ id: 'polite-one', task: 'polite', cron: '* * * * *' }, T0)
  await Promise.all(tick(after(1)))
  assert.deepEqual(statuses('polite-one'), ['failed'])

  schedule({ id: 'deaf-one', task: 'deaf', cron: '* * * * *' }, T0)
  const [said] = await Promise.all(tick(after(1)))
  assert.deepEqual([said!.status, /still going/.test(said!.output!)], ['running', true])
  assert.equal((await Promise.all(tick(after(2))))[0]!.scheduleId, 'polite-one')
  assert.deepEqual(statuses('deaf-one'), ['skipped-overlap', 'running'])
  release()
  await pause(5)
  assert.deepEqual(statuses('deaf-one').at(-1), 'failed')
})

test('a long run keeps its schedule shut however many are skipped meanwhile', async () => {
  schedule({ id: 'busy', task: 'slow', cron: '* * * * *' }, T0)
  const [first] = tick(after(1))
  for (let i = 2; i < 108; i++) assert.equal(tick(after(i)).length, 0)
  release()
  await first
  assert.ok(statuses('busy').length <= 101)
  assert.equal(tick(after(110)).length, 1)
  release()
})

test('a failure does not touch the schedule that replaced its own', async () => {
  schedule({ id: 'swap', task: 'late-failure', at: after(1), retries: 2 }, T0)
  const [old] = tick(after(1))
  const next = schedule({ id: 'swap', task: 'quick', cron: '0 8 * * *', retries: 2 }, T0).nextRunAt
  release()
  assert.equal((await old)!.status, 'failed')
  assert.deepEqual([getSchedule('swap')!.nextRunAt, getSchedule('swap')!.attempt], [next, 0])
})

test('a run whose process died does not hold its schedule shut', async () => {
  schedule({ id: 'orphan', task: 'quick', cron: '* * * * *' }, T0)
  db().insert(taskRuns).values({ scheduleId: 'orphan', task: 'quick', trigger: 'schedule', status: 'running', startedAt: T0, deadline: after(60 * 24 * 3650), pid: 999_999 }).run()
  await Promise.all(tick(after(1)))
  assert.deepEqual(statuses('orphan'), ['ok', 'interrupted'])
})

test('a paused schedule stays quiet through a restart, and starts again from now', () => {
  useTasks([{ ...quick, schedule: { cron: '0 8 * * *', timezone: 'UTC' } }, ...all.slice(1)])
  syncCodeSchedules(T0)
  setEnabled('quick', false)
  syncCodeSchedules(after(60 * 48))
  assert.equal(getSchedule('quick')!.enabled, false)
  assert.equal(tick(after(60 * 72)).length, 0)
  assert.equal(setEnabled('quick', true, after(60 * 72)).nextRunAt!.toISOString(), '2027-03-05T08:00:00.000Z')
  assert.throws(() => schedule({ id: 'quick', task: 'quick', cron: '* * * * *' }, T0), /built-in/)
  useTasks(all)
  syncCodeSchedules(T0)
  assert.equal(getSchedule('quick'), undefined)
})

test('history is kept short', async () => {
  for (let i = 0; i < 105; i++) await runNow('quick')
  assert.equal(history({ id: 'quick', limit: 500 }).length, 100)
})

test('stopping the app closes what was running', () => {
  const stop = startScheduler()
  void runNow('slow')
  stop()
  assert.deepEqual(statuses('slow'), ['interrupted'])
})
