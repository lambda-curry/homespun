import type { ZodType } from 'zod'

export type TaskContext<Input> = {
  input: Input
  /** Aborted when the task runs out of time or the app stops. Pass it to `fetch` and check it in long loops. */
  signal: AbortSignal
  /** Kept with the run and shown by `homespun tasks history`. */
  log: (line: string) => void
}

export type Task<Input = unknown> = {
  /** Lowercase words joined by dashes. Its built-in schedule has the same name. */
  name: string
  description: string
  /** What a schedule may pass in. Leave out for a task that takes nothing. */
  input?: ZodType<Input>
  /** Repeats from the moment this is deployed. Leave out for a task only scheduled by hand or by the app. */
  schedule?: { cron: string; timezone?: string }
  /** Extra tries after a failure. Off unless asked for: only a task that is safe to repeat should set it. */
  retries?: number
  /** Default 10 minutes. */
  timeoutMs?: number
  /** A run this late is skipped, not run at an odd hour. Default 15 minutes. */
  graceMs?: number
  run: (context: TaskContext<Input>) => Promise<void> | void
}

export function defineTask<Input = undefined>(task: Task<Input>): Task {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(task.name)) throw new Error(`Bad task name: ${task.name}`)
  return task as unknown as Task
}
