import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

const createdAt = integer('created_at', { mode: 'timestamp_ms' })
  .notNull()
  .$defaultFn(() => new Date())

/** Small values the app keeps for itself, such as its push keys. */
export const settings = sqliteTable('settings', {
  key: text().primaryKey(),
  value: text({ mode: 'json' }).$type<unknown>().notNull(),
})

export const media = sqliteTable('media', {
  id: text().primaryKey(),
  /** The original's file name inside media/originals. */
  file: text().notNull(),
  name: text().notNull(),
  kind: text({ enum: ['image', 'video'] }).notNull(),
  mime: text().notNull(),
  bytes: integer().notNull(),
  width: integer(),
  height: integer(),
  durationMs: integer('duration_ms'),
  createdAt,
})

export const pushSubscriptions = sqliteTable('push_subscriptions', {
  id: text().primaryKey(),
  endpoint: text().notNull().unique(),
  p256dh: text().notNull(),
  auth: text().notNull(),
  label: text().notNull(),
  createdAt,
  lastSentAt: integer('last_sent_at', { mode: 'timestamp_ms' }),
})

export const schedules = sqliteTable(
  'schedules',
  {
    id: text().primaryKey(),
    task: text().notNull(),
    /** Code schedules come from the task's own file; user schedules are made while the app runs. */
    source: text({ enum: ['code', 'user'] }).notNull(),
    /** Exactly one of `cron` (repeats) and `runAt` (once). */
    cron: text(),
    runAt: integer('run_at', { mode: 'timestamp_ms' }),
    timezone: text().notNull(),
    input: text({ mode: 'json' }).$type<unknown>(),
    enabled: integer({ mode: 'boolean' }).notNull().default(true),
    retries: integer().notNull().default(0),
    graceMs: integer('grace_ms').notNull(),
    /** Null once a one-time schedule is done. */
    nextRunAt: integer('next_run_at', { mode: 'timestamp_ms' }),
    /** Above zero while `nextRunAt` is a retry. */
    attempt: integer().notNull().default(0),
    /** New each time the schedule is replaced, so that a run started by the old one can't touch the new one. */
    revision: text().notNull(),
    createdAt,
  },
  (t) => [index('schedules_due').on(t.enabled, t.nextRunAt)],
)

export const taskRuns = sqliteTable(
  'task_runs',
  {
    id: integer().primaryKey({ autoIncrement: true }),
    scheduleId: text('schedule_id').notNull(),
    /** The schedule's revision when it started this; null for a run by hand. */
    revision: text(),
    task: text().notNull(),
    trigger: text({ enum: ['schedule', 'manual'] }).notNull(),
    status: text({ enum: ['running', 'ok', 'failed', 'interrupted', 'skipped-overlap', 'skipped-stale'] }).notNull(),
    attempt: integer().notNull().default(0),
    scheduledFor: integer('scheduled_for', { mode: 'timestamp_ms' }),
    startedAt: integer('started_at', { mode: 'timestamp_ms' }).notNull(),
    finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
    /** Moved forward while the run goes on. Past this, nobody is running it any more. */
    deadline: integer({ mode: 'timestamp_ms' }).notNull(),
    pid: integer(),
    output: text(),
  },
  (t) => [
    index('task_runs_history').on(t.scheduleId, t.id),
    // The overlap guard: the database itself refuses a second running row for one schedule.
    uniqueIndex('task_runs_one_running')
      .on(t.scheduleId)
      .where(sql`${t.status} = 'running'`),
  ],
)
