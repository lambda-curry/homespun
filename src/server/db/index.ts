import { chmodSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { HOME, PATHS, ROOT } from '../env.ts'
import * as schema from './schema.ts'

type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database }

let open: Db | undefined

/**
 * The one connection of this process, brought up to date when it opens. That is safe for live data because
 * `bin/homespun` always hands live data to the live release's own code.
 */
export function db(): Db {
  if (open !== undefined) return open
  mkdirSync(HOME, { recursive: true, mode: 0o700 })
  const client = new Database(PATHS.db)
  try {
    client.pragma('busy_timeout = 5000')
    client.pragma('journal_mode = WAL')
    client.pragma('synchronous = NORMAL')
    client.pragma('foreign_keys = ON')
    const next = drizzle(client, { schema })
    migrate(next, { migrationsFolder: path.join(ROOT, 'drizzle') })
    chmodSync(PATHS.db, 0o600)
    return (open = next)
  } catch (error) {
    client.close()
    throw error
  }
}

export function closeDb(): void {
  open?.$client.close()
  open = undefined
}

/** How many migrations a database file has had. Reads only; 0 for a new or missing file. */
export function migrationCount(file: string): number {
  let client: Database.Database | undefined
  try {
    client = new Database(file, { readonly: true, fileMustExist: true })
    return client.prepare('select count(*) from __drizzle_migrations').pluck().get() as number
  } catch {
    return 0
  } finally {
    client?.close()
  }
}
