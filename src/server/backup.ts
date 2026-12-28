// A backup is one plain tar: backup.json, app.db, config.json and originals/. Thumbnails are left out; they remake
// themselves. A folder with the same things in it can be restored too, which is how a restore is undone.

import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { chmod, copyFile, cp, mkdir, open, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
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

type Expected = { name: string; file: string; bytes: number }
/** The media files a database expects, after checking the database itself. */
function inspectDb(file: string): Expected[] {
  const client = new Database(file, { readonly: true, fileMustExist: true })
  try {
    const verdict = client.pragma('integrity_check', { simple: true })
    if (verdict !== 'ok') throw new Error(`The database in this backup is damaged: ${String(verdict)}`)
    return client.prepare('select name, file, bytes from media').all() as Expected[]
  } finally {
    client.close()
  }
}

/**
 * What a tar holds and how long each file is, from its headers; the `tar` command prints lengths differently on each
 * system. Anything but plain files and folders is refused.
 */
async function tarSizes(file: string): Promise<Map<string, number>> {
  const sizes = new Map<string, number>()
  const handle = await open(file)
  try {
    const end = (await handle.stat()).size
    const head = Buffer.alloc(512)
    for (let at = 0; ; ) {
      if ((await handle.read(head, 0, 512, at)).bytesRead < 512) throw new Error('This backup is cut short.')
      if (head.every((byte) => byte === 0)) return sizes
      const text = (from: number, to: number) => head.toString('utf8', from, to).replace(/\0.*$/s, '')
      const name = [text(345, 500), text(0, 100)].filter((part) => part !== '').join('/')
      const type = text(156, 157)
      const bytes = Number.parseInt(text(124, 136), 8)
      const next = at + 512 + Math.ceil(bytes / 512) * 512
      if (Number.isNaN(bytes)) throw new Error('Not a backup of this app.')
      if (next > end) throw new Error('This backup is cut short.')
      if (type === 'x' || type === 'g') {
        // Extra facts about the next file, such as a long owner id. A new name or length for it has no place here.
        const { buffer } = await handle.read(Buffer.alloc(bytes), 0, bytes, at + 512)
        if (/ (?:path|linkpath|size|GNU\.sparse[^=]*)=/.test(buffer.toString('utf8'))) throw new Error('Not a backup of this app.')
      } else if (type === '0' || type === '' || type === '5') sizes.set(name, bytes)
      else throw new Error(`Not a backup of this app: ${name} is not a plain file.`)
      at = next
    }
  } finally {
    await handle.close()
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

/** Checks that a backup's database is sound and that every picture and video it lists is there, at its full length. */
export async function verifyBackup(file: string): Promise<BackupInfo> {
  const full = path.resolve(file)
  const info = await stat(full)
  const check = (dir: string, sizes: ReadonlyMap<string, number>): z.infer<typeof Manifest> => {
    const manifest = Manifest.parse(JSON.parse(readFileSync(path.join(dir, 'backup.json'), 'utf8')))
    const bad = inspectDb(path.join(dir, 'app.db')).filter((m) => sizes.get(`originals/${m.file}`) !== m.bytes)
    if (bad.length > 0) throw new Error(`${bad.length} pictures or videos are missing or damaged, such as "${bad[0]!.name}" (originals/${bad[0]!.file}).`)
    return manifest
  }
  if (info.isDirectory()) {
    const names = existsSync(path.join(full, 'originals')) ? await readdir(path.join(full, 'originals')) : []
    const sizes = await Promise.all(names.map(async (name) => [`originals/${name}`, (await stat(path.join(full, 'originals', name))).size] as const))
    return { ...check(full, new Map(sizes)), file: full, bytes: info.size }
  }
  return withTmp(async (dir) => {
    const sizes = await tarSizes(full)
    const strange = [...sizes.keys()].find((n) => !/^(?:backup\.json|app\.db|config\.json|originals\/(?:[\w-]+\.\w+)?)$/.test(n))
    if (strange !== undefined) throw new Error(`Not a backup of this app: it contains ${strange}.`)
    await tar(['-xf', full, '-C', dir, 'backup.json', 'app.db'])
    return { ...check(dir, sizes), file: full, bytes: info.size }
  })
}

async function startsAsSqlite(file: string): Promise<boolean> {
  const handle = await open(file)
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(16), 0, 16, 0)
    return bytesRead === 16 && buffer.toString('latin1') === 'SQLite format 3\0'
  } finally {
    await handle.close()
  }
}

/** Gets the database ready to be moved, and says how it is. Never runs migrations: it is about to be set aside. */
async function settleDb(): Promise<{ state: 'sound' | 'damaged' | 'none'; media: number }> {
  closeDb()
  if (!existsSync(PATHS.db)) return { state: 'none', media: 0 }
  try {
    // Only looked at, not opened: SQLite throws away the log beside a file it doesn't recognise, and that may hold data.
    if (!(await startsAsSqlite(PATHS.db))) return { state: 'damaged', media: 0 }
    // Leaving WAL mode needs the file to itself: it folds everything into one file, and fails if the app still has it open.
    const client = new Database(PATHS.db, { timeout: 500 })
    try {
      client.pragma('journal_mode = DELETE')
    } finally {
      client.close()
    }
    return { state: 'sound', media: inspectDb(PATHS.db).length }
  } catch (error) {
    if (/^SQLITE_(?:BUSY|LOCKED)/.test((error as { code?: string }).code ?? '')) throw new Error('The database is in use. Stop the app before restoring.')
    return { state: 'damaged', media: 0 }
  }
}

export type Restored = {
  info: BackupInfo
  /** The folder that now holds what was here before. */
  replaced: string
  /** How the data that was here is. Restoring the folder undoes the restore only if it was `sound`. */
  before: 'sound' | 'damaged' | 'none'
  /** Whether the settings came from the backup, because this computer had none. */
  tookSettings: boolean
}

/** Puts a backup in place of what is here, even if that is damaged. The app must be stopped. Nothing is deleted. */
export async function restoreBackup(file: string): Promise<Restored> {
  const info = await verifyBackup(file)
  const { state: before, media } = await settleDb()
  const migrations = before === 'sound' ? migrationCount(PATHS.db) : 0
  // Older code may already be running on newer data, after a rollback that kept it. Then such a backup is fine too.
  if (info.migrations > Math.max(knownMigrations(), migrations)) throw new Error('This backup was made by a newer version of the app. Deploy that version first, then restore.')
  const replaced = path.join(PATHS.backups, `before-restore-${stamp()}`)
  const last = { format: 1, createdAt: new Date().toISOString(), app: config().name, migrations, media }

  return withTmp(async (dir) => {
    if ((await stat(info.file)).isDirectory()) await cp(info.file, dir, { recursive: true })
    else await tar(['-xf', info.file, '-C', dir])
    await mkdir(path.join(dir, 'originals'), { recursive: true })
    await mkdir(path.dirname(PATHS.originals), { recursive: true })
    await mkdir(replaced, { recursive: true, mode: 0o700 })
    await writeFile(path.join(replaced, 'backup.json'), JSON.stringify(last, null, 2))

    const aside: [from: string, to: string][] = [
      [PATHS.originals, path.join(replaced, 'originals')],
      ...['', '-wal', '-shm', '-journal'].map((end): [string, string] => [`${PATHS.db}${end}`, path.join(replaced, `app.db${end}`)]),
    ]
    const moves: typeof aside = [
      ...aside.filter(([from]) => existsSync(from)),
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
    const tookSettings = !existsSync(PATHS.config) && existsSync(path.join(dir, 'config.json'))
    if (tookSettings) {
      await copyFile(path.join(dir, 'config.json'), PATHS.config)
      await chmod(PATHS.config, 0o600)
    }
    return { info, replaced, before, tookSettings }
  })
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

