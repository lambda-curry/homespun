// Scheduled work, kept in SQLite. The server looks for due schedules every few seconds, so a schedule made by the app
// or the CLI is picked up without a word between them.

import { randomUUID } from 'node:crypto'
import { uptime } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'
import { Cron } from 'croner'
import { and, asc, desc, eq, inArray, isNull, lt, lte, ne, notInArray } from 'drizzle-orm'
import { TASKS } from '#/tasks/index.ts'
import { db } from '../db/index.ts'
import { schedules, taskRuns } from '../db/schema.ts'
import { config, validTimezone } from '../env.ts'
import type { Task } from './define.ts'

export type Schedule = typeof schedules.$inferSelect
export type TaskRun = typeof taskRuns.$inferSelect

const TICK_MS = 5_000
const GRACE_MS = 15 * 60_000
const TIMEOUT_MS = 10 * 60_000
const RETRY_MS = 60_000
/** How long a run may go without a sign of life before another process takes it for dead. */
const LEASE_MS = 2 * 60_000
/** What a task that listens to its signal gets to end by itself. */
const WIND_DOWN_MS = 1_000
const KEEP_RUNS = 100
const KEEP_DONE_MS = 30 * 86_400_000
const MAX_OUTPUT = 8_000

let registry: readonly Task[] = TASKS
/** For tests. */
export const useTasks = (tasks: readonly Task[]): void => void (registry = tasks)
export const listTasks = (): readonly Task[] => registry

function taskNamed(name: string): Task {
  const task = registry.find((t) => t.name === name)
  if (task === undefined) throw new Error(`There is no task named "${name}".`)
  return task
}

export function nextRun(cron: string, timezone: string, after: Date): Date | null {
  // A date is also a valid Croner pattern; here it would be a repeat that never repeats.
  if (cron.includes(':')) throw new Error(`Not a cron pattern: ${cron}`)
  return new Cron(cron, { timezone, paused: true }).nextRun(after)
}

/** `2027-03-01T09:00` read on the clock of `timezone`. A time that says its own offset is taken as it is. */
export function parseOnce(at: string, timezone: string): Date {
  const own = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(at)
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(at)) throw new Error('Give the time as 2027-03-01T09:00.')
  const local = /T\d{2}:\d{2}$/.test(at) ? `${at}:00` : at
  const date = own ? new Date(at) : new Cron(local, { timezone, paused: true }).nextRun(new Date(0))
  if (date === null || Number.isNaN(date.getTime())) throw new Error(`Not a time: ${at}`)
  return date
}

const checkInput = (task: Task, input: unknown): unknown => (task.input === undefined ? undefined : task.input.parse(input ?? undefined))

export type NewSchedule = { id: string; task: string; timezone?: string; input?: unknown; retries?: number; graceMs?: number } & ({ cron: string } | { at: string | Date })

/** Makes or replaces a schedule. `at` runs once, `cron` repeats. */
export function schedule(given: NewSchedule, now = new Date()): Schedule {
  const task = taskNamed(given.task)
  const timezone = given.timezone ?? config().timezone
  if (!validTimezone(timezone)) throw new Error(`Not a timezone: ${timezone}`)
  if (!/^[\w:.-]{1,100}$/.test(given.id)) throw new Error('A schedule id is letters, digits and : . _ -')
  if (registry.some((t) => t.name === given.id && t.schedule !== undefined)) throw new Error(`"${given.id}" is a built-in schedule. Change it in its task's file.`)
  checkInput(task, given.input)

  const cron = 'cron' in given ? given.cron : null
  const runAt = 'at' in given ? (given.at instanceof Date ? given.at : parseOnce(given.at, timezone)) : null
  const nextRunAt = cron === null ? runAt : nextRun(cron, timezone, now)
  if (nextRunAt === null) throw new Error('That pattern never comes round.')
  if (nextRunAt <= now) throw new Error('That time has already passed.')
  const values = {
    task: task.name,
    source: 'user' as const,
    cron,
    runAt,
    timezone,
    input: given.input ?? null,
    enabled: true,
    retries: given.retries ?? task.retries ?? 0,
    graceMs: given.graceMs ?? task.graceMs ?? GRACE_MS,
    nextRunAt,
    attempt: 0,
    revision: randomUUID(),
  }
  return db().insert(schedules).values({ id: given.id, ...values }).onConflictDoUpdate({ target: schedules.id, set: values }).returning().get()
}

export const listSchedules = (): Schedule[] => db().select().from(schedules).orderBy(asc(schedules.id)).all()
export const getSchedule = (id: string): Schedule | undefined => db().select().from(schedules).where(eq(schedules.id, id)).get()

export function unschedule(id: string): boolean {
  if (getSchedule(id)?.source === 'code') throw new Error('A built-in schedule can be paused, or taken out of its task file.')
  return db().delete(schedules).where(eq(schedules.id, id)).run().changes > 0
}

export function setEnabled(id: string, enabled: boolean, now = new Date()): Schedule {
  const row = getSchedule(id)
  if (row === undefined) throw new Error(`There is no schedule "${id}".`)
  // A repeat starts again from now; it does not make up for the time it was paused.
  const nextRunAt = enabled && row.cron !== null ? nextRun(row.cron, row.timezone, now) : row.nextRunAt
  return db().update(schedules).set({ enabled, nextRunAt, attempt: 0 }).where(eq(schedules.id, id)).returning().get()!
}

export function history(options: { id?: string; limit?: number } = {}): TaskRun[] {
  return db()
    .select()
    .from(taskRuns)
    .where(options.id === undefined ? undefined : eq(taskRuns.scheduleId, options.id))
    .orderBy(desc(taskRuns.id))
    .limit(options.limit ?? 20)
    .all()
}

/** Brings the schedules written in task files into the database, keeping what the owner paused. */
export function syncCodeSchedules(now = new Date()): void {
  const wanted = registry.filter((t) => t.schedule !== undefined)
  db().transaction((tx) => {
    const names = wanted.map((t) => t.name)
    tx.delete(schedules).where(and(eq(schedules.source, 'code'), names.length > 0 ? notInArray(schedules.id, names) : undefined)).run()
    for (const task of wanted) {
      const { cron, timezone = config().timezone } = task.schedule!
      checkInput(task, undefined)
      const same = tx.select().from(schedules).where(eq(schedules.id, task.name)).get()
      const unchanged = same?.source === 'code' && same.cron === cron && same.timezone === timezone
      const values = {
        task: task.name,
        source: 'code' as const,
        cron,
        runAt: null,
        timezone,
        input: null,
        retries: task.retries ?? 0,
        graceMs: task.graceMs ?? GRACE_MS,
        ...(unchanged ? { revision: same.revision } : { nextRunAt: nextRun(cron, timezone, now), attempt: 0, revision: randomUUID() }),
      }
      tx.insert(schedules).values({ id: task.name, ...values }).onConflictDoUpdate({ target: schedules.id, set: values }).run()
    }
  })
}

/** Runs this process is in the middle of. */
const active = new Map<number, AbortController>()

function isAlive(run: TaskRun, now: Date): boolean {
  if (run.pid === process.pid) return active.has(run.id)
  if (run.deadline < now || run.pid === null) return false
  if (run.startedAt.getTime() < Date.now() - uptime() * 1000) return false
  try {
    process.kill(run.pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function finish(run: TaskRun, status: 'ok' | 'failed' | 'interrupted', output: string, now: Date): void {
  db().transaction(
    (tx) => {
      const done = tx
        .update(taskRuns)
        .set({ status, output: output === '' ? null : output.slice(-MAX_OUTPUT), finishedAt: now })
        .where(and(eq(taskRuns.id, run.id), eq(taskRuns.status, 'running')))
        .run().changes
      if (done === 0) return
      if (status !== 'ok' && run.trigger === 'schedule') {
        const row = tx.select().from(schedules).where(eq(schedules.id, run.scheduleId)).get()
        const again = new Date(now.getTime() + RETRY_MS * 2 ** run.attempt)
        // A schedule replaced meanwhile is left alone. The next regular run is soon enough if it comes first.
        const wanted = row !== undefined && row.enabled && row.revision === run.revision && run.attempt < row.retries
        if (wanted && (row.nextRunAt === null || again < row.nextRunAt)) {
          tx.update(schedules).set({ nextRunAt: again, attempt: run.attempt + 1 }).where(eq(schedules.id, row.id)).run()
        }
      }
      prune(run.scheduleId, tx)
    },
    { behavior: 'immediate' },
  )
}

type Tx = Pick<ReturnType<typeof db>, 'select' | 'delete'>
function prune(scheduleId: string, tx: Tx): void {
  const oldest = tx.select({ id: taskRuns.id }).from(taskRuns).where(eq(taskRuns.scheduleId, scheduleId)).orderBy(desc(taskRuns.id)).limit(1).offset(KEEP_RUNS).get()
  // Never one that is still going: its row is what keeps a second from starting.
  if (oldest !== undefined) tx.delete(taskRuns).where(and(eq(taskRuns.scheduleId, scheduleId), lte(taskRuns.id, oldest.id), ne(taskRuns.status, 'running'))).run()
}

/** Closes runs whose process died, so they don't hold their schedule shut. */
function reapDead(now: Date): void {
  for (const run of db().select().from(taskRuns).where(eq(taskRuns.status, 'running')).all()) {
    if (!isAlive(run, now)) finish(run, 'interrupted', 'The process stopped before this finished.', now)
  }
}

const isOverlap = (error: unknown): boolean => {
  const code = (error as { code?: string; cause?: { code?: string } } | null)?.code ?? (error as { cause?: { code?: string } } | null)?.cause?.code
  return code === 'SQLITE_CONSTRAINT_UNIQUE'
}

const startRow = (task: Task, now: Date) => ({ task: task.name, status: 'running' as const, startedAt: now, deadline: new Date(now.getTime() + LEASE_MS), pid: process.pid })

/**
 * Runs a task and resolves with its record. Out of time, a task is told to stop through its signal. JavaScript can't
 * force it, so one that doesn't listen stays `running`, with a note, and holds its schedule shut until it really ends.
 */
async function execute(task: Task, run: TaskRun, input: unknown): Promise<TaskRun> {
  const controller = new AbortController()
  const { signal } = controller
  active.set(run.id, controller)
  const lines: string[] = []
  const timeoutMs = task.timeoutMs ?? TIMEOUT_MS
  const own = and(eq(taskRuns.id, run.id), eq(taskRuns.status, 'running'))
  const limit = setTimeout(() => controller.abort(new Error(`Took longer than ${Math.round(timeoutMs / 1000)} seconds.`)), timeoutMs)
  const lease = setInterval(() => db().update(taskRuns).set({ deadline: new Date(Date.now() + LEASE_MS) }).where(own).run(), LEASE_MS / 4).unref()

  const end = (error?: unknown) => {
    clearTimeout(limit)
    clearInterval(lease)
    // Gone already if the app is stopping.
    if (!active.delete(run.id)) return
    if (error === undefined) return finish(run, 'ok', lines.join('\n'), new Date())
    const message = error instanceof Error ? error.message : String(error)
    console.error(`task ${run.scheduleId}: ${message}`)
    finish(run, 'failed', [...lines, message].join('\n'), new Date())
  }
  const work = (async () => task.run({ input: checkInput(task, input), signal, log: (line) => void lines.push(line) }))().then(
    () => end(signal.aborted ? signal.reason : undefined),
    (error: unknown) => end(signal.aborted ? signal.reason : (error ?? 'It failed without saying why.')),
  )
  const cut = new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve())).then(async () => {
    clearTimeout(limit)
    if (active.has(run.id)) await Promise.race([work, pause(WIND_DOWN_MS)])
    if (!active.has(run.id)) return clearInterval(lease)
    const note = `${(signal.reason as Error).message} It was told to stop but is still going, so it won't be started again until it ends or the app restarts.`
    db().update(taskRuns).set({ output: [...lines, note].join('\n').slice(-MAX_OUTPUT) }).where(own).run()
  })
  await Promise.race([work, cut])
  return db().select().from(taskRuns).where(eq(taskRuns.id, run.id)).get() ?? run
}

/** Starts everything due at `now` and says what was started, for tests to wait on. */
export function tick(now = new Date()): Promise<TaskRun>[] {
  reapDead(now)
  const started: Promise<TaskRun>[] = []
  const due = db().select().from(schedules).where(and(eq(schedules.enabled, true), lte(schedules.nextRunAt, now))).all()
  for (const row of due) {
    const task = registry.find((t) => t.name === row.task)
    const run = db().transaction(
      (tx) => {
        const fresh = tx.select().from(schedules).where(eq(schedules.id, row.id)).get()
        if (fresh?.nextRunAt?.getTime() !== row.nextRunAt!.getTime() || !fresh.enabled) return undefined
        const next = row.cron === null ? null : nextRun(row.cron, row.timezone, now)
        tx.update(schedules).set({ nextRunAt: next, attempt: 0 }).where(eq(schedules.id, row.id)).run()

        const common = { scheduleId: row.id, revision: row.revision, trigger: 'schedule' as const, scheduledFor: row.nextRunAt, attempt: row.attempt }
        const note = (status: 'skipped-stale' | 'skipped-overlap' | 'failed', output: string) => {
          tx.insert(taskRuns).values({ ...common, task: row.task, status, output, startedAt: now, finishedAt: now, deadline: now }).run()
          prune(row.id, tx)
        }
        if (task === undefined) return void note('failed', `There is no task named "${row.task}" any more.`)
        if (now.getTime() - row.nextRunAt!.getTime() > row.graceMs) return void note('skipped-stale', 'Too late to be useful, so it was not run.')
        try {
          return tx.insert(taskRuns).values({ ...common, ...startRow(task, now) }).returning().get()
        } catch (error) {
          if (!isOverlap(error)) throw error
          return void note('skipped-overlap', 'The run before this one was still going.')
        }
      },
      { behavior: 'immediate' },
    )
    if (run !== undefined && task !== undefined) started.push(execute(task, run, row.input))
  }
  return started
}

/** Runs a schedule or a bare task now. Its schedule and retries are left as they were. */
export function runNow(id: string, input?: unknown): Promise<TaskRun> {
  const now = new Date()
  const row = getSchedule(id)
  const task = taskNamed(row?.task ?? id)
  const given = input ?? row?.input
  checkInput(task, given)
  reapDead(now)
  try {
    const run = db().insert(taskRuns).values({ scheduleId: id, trigger: 'manual', ...startRow(task, now) }).returning().get()
    return execute(task, run, given)
  } catch (error) {
    if (isOverlap(error)) throw new Error(`"${id}" is already running.`)
    throw error
  }
}

function forgetDone(now: Date): void {
  const old = db()
    .select({ id: schedules.id })
    .from(schedules)
    .where(and(isNull(schedules.cron), isNull(schedules.nextRunAt), lt(schedules.runAt, new Date(now.getTime() - KEEP_DONE_MS))))
    .all()
    .map((s) => s.id)
  if (old.length === 0) return
  db().delete(taskRuns).where(inArray(taskRuns.scheduleId, old)).run()
  db().delete(schedules).where(inArray(schedules.id, old)).run()
}

/** Only the server calls this, once. Returns the way to stop. */
export function startScheduler(): () => void {
  syncCodeSchedules()
  forgetDone(new Date())
  const look = () => {
    try {
      tick()
    } catch (error) {
      console.error('tasks:', error)
    }
  }
  look()
  const timer = setInterval(look, TICK_MS)
  const daily = setInterval(() => forgetDone(new Date()), 86_400_000)
  return () => {
    clearInterval(timer)
    clearInterval(daily)
    stopRuns('The app stopped before this finished.')
  }
}

/** Closes the runs of this process, which must end right after: that is what stops a task that doesn't listen. */
export function stopRuns(why: string): void {
  for (const [id, controller] of [...active]) {
    active.delete(id)
    controller.abort(new Error(why))
    const run = db().select().from(taskRuns).where(eq(taskRuns.id, id)).get()
    if (run !== undefined) finish(run, 'interrupted', [run.output, why].filter(Boolean).join('\n'), new Date())
  }
}
