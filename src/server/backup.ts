// A backup is one plain tar: backup.json, app.db, config.json and originals/. Thumbnails are left out; they remake
// themselves. A folder with the same things in it can be restored too, which is how a restore is undone.

import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { chmod, copyFile, cp, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import Database from 'better-sqlite3'
import { z } from 'zod'
import { closeDb, db, migrationCount } from './db/index.ts'
import { config, PATHS, ROOT } from './env.ts'

const Manifest = z.object({ format: z.literal(1), createdAt: z.string(), app: z.string(), migrations: z.number(), media: z.number() })
export type BackupInfo = z.infer<typeof Manifest> & { file: string; bytes: number }

// COPYFILE_DISABLE keeps macOS from adding its own `._` files.
const tar = async (args: string[]): Promise<string> =>
  (await promisify(execFile)('tar', args, { maxBuffer: 512 * 1024 * 1024, env: { ...process.env, COPYFILE_DISABLE: '1' } })).stdout

const stamp = (date = new Date()): string => date.toISOString().replace(/[:.]/g, '-').slice(0, 23)

async function withTmp<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = path.join(PATHS.tmp, randomUUID())
  await mkdir(dir, { recursive: true, mode: 0o700 })
  try {
    return await work(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** The media files a database expects, after checking the database itself. */
function inspectDb(file: string): string[] {
  const client = new Database(file, { readonly: true, fileMustExist: true })
  try {
    const verdict = client.pragma('integrity_check', { simple: true })
    if (verdict !== 'ok') throw new Error(`The database in this backup is damaged: ${String(verdict)}`)
    return client.prepare('select file from media').pluck().all() as string[]
  } finally {
    client.close()
  }
}

const knownMigrations = (): number => (JSON.parse(readFileSync(path.join(ROOT, 'drizzle/meta/_journal.json'), 'utf8')) as { entries: unknown[] }).entries.length

/** Safe while the app runs. The file holds private data and the push keys; keep it somewhere private. */
export async function createBackup(out?: string): Promise<BackupInfo> {
  const file = path.resolve(out ?? path.join(PATHS.backups, `backup-${stamp()}.tar`))
  if (existsSync(file)) throw new Error(`${file} already exists.`)
  await mkdir(path.dirname(file), { recursive: true })
  await mkdir(PATHS.originals, { recursive: true })
  return withTmp(async (dir) => {
    // The database first: a picture added after this is only an extra file in the backup, never a missing one.
    await db().$client.backup(path.join(dir, 'app.db'))
    const expected = inspectDb(path.join(dir, 'app.db'))
    const manifest: z.infer<typeof Manifest> = {
      format: 1,
      createdAt: new Date().toISOString(),
      app: config().name,
      migrations: migrationCount(path.join(dir, 'app.db')),
      media: expected.length,
    }
    await writeFile(path.join(dir, 'backup.json'), JSON.stringify(manifest, null, 2))
    await writeFile(path.join(dir, 'config.json'), JSON.stringify(config(), null, 2))
    const partial = `${file}.partial`
    try {
      await tar(['-cf', partial, '-C', dir, 'backup.json', 'app.db', 'config.json', '-C', path.dirname(PATHS.originals), 'originals'])
      await chmod(partial, 0o600)
      await verifyBackup(partial)
      await rename(partial, file)
    } finally {
      await rm(partial, { force: true })
    }
    return { ...manifest, file, bytes: (await stat(file)).size }
  })
}

/** Reads a backup end to end: its database is sound and every picture and video it lists is there. */
export async function verifyBackup(file: string): Promise<BackupInfo> {
  const full = path.resolve(file)
  const info = await stat(full)
  const check = (dir: string, names: ReadonlySet<string>): z.infer<typeof Manifest> => {
    const manifest = Manifest.parse(JSON.parse(readFileSync(path.join(dir, 'backup.json'), 'utf8')))
    const missing = inspectDb(path.join(dir, 'app.db')).filter((f) => !names.has(f))
    if (missing.length > 0) throw new Error(`${missing.length} media files are missing from this backup, such as ${missing[0]}.`)
    return manifest
  }
  if (info.isDirectory()) return { ...check(full, new Set(await readdir(path.join(full, 'originals')))), file: full, bytes: info.size }
  return withTmp(async (dir) => {
    const names = (await tar(['-tf', full])).split('\n').filter((n) => n !== '')
    const strange = names.find((n) => !/^(?:backup\.json|app\.db|config\.json|originals\/(?:[\w-]+\.\w+)?)$/.test(n))
    if (strange !== undefined) throw new Error(`Not a backup of this app: it contains ${strange}.`)
    await tar(['-xf', full, '-C', dir, 'backup.json', 'app.db'])
    return { ...check(dir, new Set(names.map((n) => n.slice('originals/'.length)))), file: full, bytes: info.size }
  })
}

/**
 * Puts a backup in place of what is here. The app must be stopped. What was here is moved, not deleted, to the folder
 * this returns; restoring that folder undoes it.
 */
export async function restoreBackup(file: string): Promise<{ info: BackupInfo; replaced: string }> {
  const info = await verifyBackup(file)
  // Older code may already be running on newer data, after a rollback that kept it. Then such a backup is fine too.
  if (info.migrations > Math.max(knownMigrations(), migrationCount(PATHS.db))) throw new Error('This backup was made by a newer version of the app. Deploy that version first, then restore.')
  const replaced = path.join(PATHS.backups, `before-restore-${stamp()}`)
  const last = { format: 1, createdAt: new Date().toISOString(), app: config().name, migrations: migrationCount(PATHS.db), media: inspectOrZero(PATHS.db) }
  // Leaving WAL mode needs the file to itself: it folds everything into one file, and fails if the app still has it open.
  const { $client } = db()
  $client.pragma('busy_timeout = 500')
  try {
    $client.pragma('journal_mode = DELETE')
  } catch {
    throw new Error('The database is in use. Stop the app before restoring.')
  } finally {
    closeDb()
  }

  return withTmp(async (dir) => {
    if ((await stat(info.file)).isDirectory()) await cp(info.file, dir, { recursive: true })
    else await tar(['-xf', info.file, '-C', dir])
    await mkdir(replaced, { recursive: true, mode: 0o700 })
    await mkdir(PATHS.originals, { recursive: true })
    await writeFile(path.join(replaced, 'backup.json'), JSON.stringify(last, null, 2))

    const moves: [from: string, to: string][] = [
      [PATHS.originals, path.join(replaced, 'originals')],
      [PATHS.db, path.join(replaced, 'app.db')],
      [path.join(dir, 'originals'), PATHS.originals],
      [path.join(dir, 'app.db'), PATHS.db],
    ]
    const done: typeof moves = []
    try {
      for (const move of moves) {
        await rename(...move)
        done.push(move)
      }
    } catch (error) {
      for (const [from, to] of done.reverse()) await rename(to, from)
      throw error
    }
    await chmod(PATHS.db, 0o600)
    await rm(PATHS.derived, { recursive: true, force: true })
    // This computer's own settings stay; a new computer takes them from the backup.
    if (!existsSync(PATHS.config) && existsSync(path.join(dir, 'config.json'))) await copyFile(path.join(dir, 'config.json'), PATHS.config)
    return { info, replaced }
  })
}

const inspectOrZero = (file: string): number => {
  try {
    return inspectDb(file).length
  } catch {
    return 0
  }
}

export async function listBackups(): Promise<{ file: string; bytes: number; at: string }[]> {
  if (!existsSync(PATHS.backups)) return []
  const names = (await readdir(PATHS.backups)).filter((n) => n.endsWith('.tar') || /^before-.*(?<!-wal|-shm)$/.test(n))
  const all = await Promise.all(
    names.map(async (name) => {
      const file = path.join(PATHS.backups, name)
      const info = await stat(file)
      return { file, bytes: info.size, at: info.mtime.toISOString() }
    }),
  )
  return all.sort((a, b) => b.at.localeCompare(a.at))
}

