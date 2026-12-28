// Deploying is: take one commit, build it in a folder of its own, try it on a copy of the data, then switch. Going back
// is the same switch to an earlier commit. The checkout itself never runs, so work in progress can't break the app.

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { copyFile, mkdir, open, readdir, readlink, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import Database from 'better-sqlite3'
import { migrationCount } from '#/server/db/index.ts'
import { config, HOME, PATHS, ROOT } from '#/server/env.ts'
import { release, type Release } from '#/server/status.ts'
import { CliError } from './command.ts'
import { APP, serviceState, sh, startService, stopService, uninstallService } from './service.ts'

export type DeployRecord = { sha: string; subject: string; at: string; kind: 'deploy' | 'rollback'; /** The data as it was just before. */ snapshot: string | null }
type Say = (line: string) => void

const RECORDS = path.join(HOME, 'deploys.json')
const KEEP_RELEASES = 3
const KEEP_SNAPSHOTS = 5

export function deployHistory(): DeployRecord[] {
  return existsSync(RECORDS) ? (JSON.parse(readFileSync(RECORDS, 'utf8')) as DeployRecord[]) : []
}
async function saveHistory(records: DeployRecord[]): Promise<void> {
  await writeFile(`${RECORDS}.tmp`, JSON.stringify(records.slice(-20), null, 2))
  await rename(`${RECORDS}.tmp`, RECORDS)
}

/** Deploys, rollbacks and restores move the same things, so only one goes at a time. */
export async function withLock<T>(work: () => Promise<T>): Promise<T> {
  await mkdir(HOME, { recursive: true, mode: 0o700 })
  const file = path.join(HOME, 'ops.lock')
  const take = async () => {
    const handle = await open(file, 'wx')
    await handle.writeFile(String(process.pid))
    await handle.close()
  }
  try {
    await take()
  } catch {
    const pid = Number(readFileSync(file, 'utf8'))
    let alive = true
    try {
      process.kill(pid, 0)
    } catch (error) {
      alive = (error as NodeJS.ErrnoException).code === 'EPERM'
    }
    if (alive) throw new CliError(`Another deploy, rollback or restore is running (process ${pid}).`)
    await rm(file, { force: true })
    await take()
  }
  try {
    return await work()
  } finally {
    await rm(file, { force: true })
  }
}

/** Builds and tests must never see live data, wherever this was started. */
function cleanEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (key.startsWith('HOMESPUN_') || key === 'NODE_ENV' || key === 'PORT') delete env[key]
  return { ...env, ...extra }
}

const git = async (...args: string[]): Promise<string> => {
  const { code, stdout, stderr } = await sh('git', args, { cwd: ROOT })
  if (code !== 0) throw new CliError(`git ${args[0]}: ${stderr.trim()}`)
  return stdout.trim()
}

const releaseDir = (sha: string) => path.join(PATHS.releases, sha.slice(0, 12))

/** The commit, built in its own folder. One already built is used as it is. */
async function buildRelease(sha: string, say: Say): Promise<string> {
  const dir = releaseDir(sha)
  if (release(dir)?.sha === sha) return dir
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  const archive = `${dir}.tar`
  try {
    await git('archive', '--format=tar', '-o', archive, sha)
    const steps: [string, string, string[]][] = [
      ['Copying', 'tar', ['-xf', archive]],
      ['Installing', 'npm', ['ci', '--no-audit', '--no-fund']],
      ['Checking', 'npm', ['run', 'check']],
      ['Testing', 'npm', ['test']],
      ['Building', 'npm', ['run', 'build']],
    ]
    for (const [label, file, args] of steps) {
      say(label)
      const { code, stdout, stderr } = await sh(file, args, { cwd: dir, env: cleanEnv() })
      if (code !== 0) throw new CliError(`${label} failed. The running app was not touched.\n\n${`${stdout}\n${stderr}`.trim().slice(-4000)}`)
    }
    const info: Release = { sha, subject: await git('log', '-1', '--format=%s', sha), builtAt: new Date().toISOString() }
    await writeFile(path.join(dir, '.release.json'), JSON.stringify(info))
    return dir
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    throw error
  } finally {
    await rm(archive, { force: true })
  }
}

type Health = { app?: string; release?: string | null }
export async function askHealth(port: number): Promise<Health | null> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(3000) })
    return response.ok ? ((await response.json()) as Health) : null
  } catch {
    return null
  }
}

/** Healthy means: it says it is this very release, its database answers, and the first page renders. */
async function waitHealthy(port: number, sha: string, gone: () => boolean = () => false): Promise<boolean> {
  for (const end = Date.now() + 30_000; Date.now() < end && !gone(); await pause(300)) {
    if ((await askHealth(port))?.release !== sha) continue
    const page = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(10_000) }).catch(() => null)
    return page?.ok === true
  }
  return false
}

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer().once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })

/** A copy that is there at all is whole. */
async function copyDb(to: string): Promise<void> {
  const partial = `${to}.partial`
  try {
    const client = new Database(PATHS.db, { readonly: true, fileMustExist: true })
    try {
      await client.backup(partial)
    } finally {
      client.close()
    }
    const copy = new Database(partial)
    try {
      // One plain file, which can be read later without leaving others beside it.
      copy.pragma('journal_mode = DELETE')
      const verdict = copy.pragma('quick_check', { simple: true })
      if (verdict !== 'ok') throw new CliError(`The database is damaged: ${String(verdict)}. Restore a backup first.`)
    } finally {
      copy.close()
    }
    await rename(partial, to)
  } finally {
    await rm(partial, { force: true })
  }
}

/** Starts the new version beside the live one, on a copy of the data, so migrations are tried before they count. */
async function trial(dir: string, sha: string): Promise<void> {
  const home = path.join(PATHS.tmp, `trial-${randomUUID()}`)
  await mkdir(home, { recursive: true, mode: 0o700 })
  const port = await freePort()
  let output = ''
  try {
    if (existsSync(PATHS.db)) await copyDb(path.join(home, 'app.db'))
    if (existsSync(PATHS.config)) await copyFile(PATHS.config, path.join(home, 'config.json'))
    const child = spawn(process.execPath, [path.join(dir, 'server.mjs')], { env: cleanEnv({ HOMESPUN_HOME: home, HOMESPUN_TRIAL: '1', PORT: String(port) }), stdio: ['ignore', 'pipe', 'pipe'] })
    const exited = new Promise((resolve) => child.once('exit', resolve))
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (output += String(data)))
    const healthy = await waitHealthy(port, sha, () => child.exitCode !== null)
    child.kill('SIGTERM')
    await Promise.race([exited, pause(5000).then(() => child.kill('SIGKILL'))])
    if (!healthy) throw new CliError(`The new version did not start on a copy of the data. The running app was not touched.\n\n${output.trim().slice(-4000)}`)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

async function pointAt(dir: string): Promise<void> {
  const next = `${PATHS.current}.next`
  await rm(next, { force: true })
  await symlink(dir, next)
  await rename(next, PATHS.current)
}

/** Only while the app is stopped. The new file is complete before the old one is touched; `touching` is called between. */
async function replaceDb(from: string, touching: () => void = () => {}): Promise<void> {
  const next = `${PATHS.db}.next`
  try {
    await copyFile(from, next)
    touching()
    for (const end of ['-wal', '-shm']) await rm(`${PATHS.db}${end}`, { force: true })
    await rename(next, PATHS.db)
  } finally {
    await rm(next, { force: true })
  }
}

/** Stop, snapshot, switch, start, check. If the check fails, everything goes back to how it was. */
async function switchTo(dir: string, target: Release, kind: DeployRecord['kind'], say: Say, dataFrom: string | null = null): Promise<DeployRecord> {
  const { port } = config()
  const before = existsSync(PATHS.current) ? path.resolve(HOME, await readlink(PATHS.current)) : null
  const wasRunning = (await serviceState(APP)) === 'running'
  if (!wasRunning && !(await isFree(port))) throw new CliError(`Something else is already using port ${port}. Choose another: homespun config port <n>`)

  say('Switching')
  await stopService(APP)
  let snapshot: string | null = null
  let replacedData = false
  const logStart = existsSync(APP.log) ? readFileSync(APP.log).length : 0
  try {
    if (existsSync(PATHS.db)) {
      await mkdir(PATHS.backups, { recursive: true, mode: 0o700 })
      const file = path.join(PATHS.backups, `before-${target.sha.slice(0, 7)}-${Date.now()}.db`)
      await copyDb(file)
      snapshot = file
      if (dataFrom !== null) await replaceDb(dataFrom, () => (replacedData = true))
    }
    await pointAt(dir)
    await startService(APP)
    if (!(await waitHealthy(port, target.sha))) throw new CliError('The new version did not pass its health check.')
  } catch (error) {
    const log = existsSync(APP.log) ? readFileSync(APP.log).subarray(logStart).toString().trim().slice(-3000) : ''
    say('Going back')
    await stopService(APP)
    // Nobody could use the version that failed, so its changes to the data go with it.
    if (snapshot !== null && (replacedData || migrationCount(PATHS.db) !== migrationCount(snapshot))) await replaceDb(snapshot)
    let outcome = 'There was no earlier version to go back to, so the app is stopped.'
    if (before === null) {
      await rm(PATHS.current, { force: true })
      await uninstallService(APP)
    } else {
      await pointAt(before)
      const old = release(before)
      await startService(APP)
      outcome = old !== null && (await waitHealthy(port, old.sha)) ? 'The version before it is running again, with its data as it was.' : 'The version before it did not start either. See homespun service logs.'
    }
    throw new CliError(`${(error instanceof Error ? error.message : String(error)).replace(/([^.])$/, '$1.')} ${outcome}${log === '' ? '' : `\n\n${log}`}`)
  }

  const record: DeployRecord = { sha: target.sha, subject: target.subject, at: new Date().toISOString(), kind, snapshot }
  await saveHistory([...deployHistory(), record])
  await tidy()
  return record
}

const isFree = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const server = createServer().once('error', () => resolve(false))
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)))
  })

async function tidy(): Promise<void> {
  const keep = new Set<string>()
  for (const { sha } of deployHistory().reverse()) if (keep.size < KEEP_RELEASES) keep.add(path.basename(releaseDir(sha)))
  for (const name of await readdir(PATHS.releases)) if (!keep.has(name)) await rm(path.join(PATHS.releases, name), { recursive: true, force: true })
  if (!existsSync(PATHS.backups)) return
  const age = (name: string) => Number(/-(\d+)\.db$/.exec(name)?.[1])
  const snapshots = (await readdir(PATHS.backups)).filter((n) => /^before-[0-9a-f]{7}-\d+\.db$/.test(n)).sort((a, b) => age(b) - age(a))
  for (const name of snapshots.slice(KEEP_SNAPSHOTS)) await rm(path.join(PATHS.backups, name), { force: true })
}

export async function deploy(say: Say): Promise<DeployRecord> {
  return withLock(async () => {
    const dirty = await git('status', '--porcelain')
    if (dirty !== '') throw new CliError(`Commit your changes first; a deploy is always one commit.\n\n${dirty}`)
    const sha = await git('rev-parse', 'HEAD')
    const live = existsSync(PATHS.current) ? release(PATHS.current) : null
    if (live?.sha === sha && (await askHealth(config().port))?.release === sha) throw new CliError(`${sha.slice(0, 7)} is already running.`)
    const dir = await buildRelease(sha, say)
    say('Trying it on a copy of the data')
    await trial(dir, sha)
    return switchTo(dir, release(dir)!, 'deploy', say)
  })
}

export type RollbackData = 'keep' | 'restore' | undefined

export async function rollback(to: string | undefined, data: RollbackData, say: Say): Promise<DeployRecord> {
  return withLock(async () => {
    const records = deployHistory()
    const live = existsSync(PATHS.current) ? release(PATHS.current) : null
    // The version that was live before this one first became so; going back twice goes back two.
    const first = records.findIndex((r) => r.sha === live?.sha)
    const target = to === undefined ? records.slice(0, Math.max(first, 0)).at(-1) : records.findLast((r) => r.sha.startsWith(to))
    if (target === undefined || target.sha === live?.sha) throw new CliError('There is no earlier version to go back to. See homespun status.')

    const dir = await buildRelease(target.sha, say)
    const knows = (JSON.parse(readFileSync(path.join(dir, 'drizzle/meta/_journal.json'), 'utf8')) as { entries: unknown[] }).entries.length
    const has = migrationCount(PATHS.db)
    // The first deploy after the target was live kept the data as the target last left it.
    const after = records[records.findLastIndex((r) => r.sha === target.sha) + 1]
    if (has > knows && data === undefined) {
      throw new CliError(
        `The data has changed shape since ${target.sha.slice(0, 7)}. Choose:\n  --keep-data     keep everything; fine when the newer version only added tables or columns\n  --restore-data  put the data back as it was on ${after?.at ?? 'the day it was replaced'}; anything added since is lost from the app, and kept in a snapshot`,
      )
    }
    let from: string | null = null
    if (data === 'restore') {
      from = after?.snapshot ?? null
      if (from === null || !existsSync(from)) throw new CliError('The snapshot of that data is gone. Use --keep-data, or restore a backup.')
    }
    return switchTo(dir, release(dir)!, 'rollback', say, from)
  })
}
