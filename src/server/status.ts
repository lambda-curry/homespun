import { readFileSync } from 'node:fs'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import { db } from './db/index.ts'
import { ROOT } from './env.ts'

export type Release = { sha: string; subject: string; builtAt: string }

/** Written by `homespun deploy`. Null in a plain checkout. */
export function release(root = ROOT): Release | null {
  try {
    return JSON.parse(readFileSync(path.join(root, '.release.json'), 'utf8')) as Release
  } catch {
    return null
  }
}

const startedAt = new Date().toISOString()
const running = release()

/** Asked by deploys and by `homespun status`: it answers only if the database does. */
export function health(): { ok: true; app: 'homespun'; release: string | null; startedAt: string } {
  db().get(sql`select 1`)
  return { ok: true, app: 'homespun', release: running?.sha ?? null, startedAt }
}
