// The built app's entry. `server.mjs` serves it and starts the background work once.

import handler from '@tanstack/react-start/server-entry'
import { closeDb, db } from './server/db/index.ts'
import { config } from './server/env.ts'
import { gate, GATE_PATH } from './server/gate.ts'
import { startScheduler } from './server/tasks/scheduler.ts'

export default {
  fetch: (request: Request): Promise<Response> | Response => (new URL(request.url).pathname === GATE_PATH ? gate(request) : handler.fetch(request)),
}

export const port = (): number => config().port

export function startBackground(): () => void {
  db()
  // A deploy tries the new version on a copy of the data first. That copy must not send anyone a reminder.
  const stop = process.env.HOMESPUN_TRIAL === '1' ? () => {} : startScheduler()
  return () => {
    stop()
    closeDb()
  }
}
