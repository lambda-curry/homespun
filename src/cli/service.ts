// Keeps the app running: launchd on a Mac, systemd on Linux.

import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, platform, userInfo } from 'node:os'
import path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { HOME, PATHS } from '#/server/env.ts'
import { CliError } from './command.ts'

const MAC = platform() === 'darwin'
const DOMAIN = `gui/${userInfo().uid}`

/** One program kept running. The app is one; the Caddy in front of it may be another. */
export type Service = { name: string; program: string[]; log: string }

const INSTANCE = `homespun-${process.env.HOMESPUN_INSTANCE ?? 'app'}`
export const APP: Service = { name: INSTANCE, program: ['node', path.join(PATHS.current, 'server.mjs')], log: path.join(PATHS.logs, 'app.log') }
export const caddyService = (binary: string): Service => ({
  name: `${INSTANCE}-caddy`,
  program: [binary, 'run', '--config', path.join(HOME, 'Caddyfile'), '--adapter', 'caddyfile'],
  log: path.join(PATHS.logs, 'caddy.log'),
})

export const unitFile = ({ name }: Service): string =>
  MAC ? path.join(homedir(), 'Library/LaunchAgents', `${name}.plist`) : path.join(homedir(), '.config/systemd/user', `${name}.service`)

export type Ran = { code: number; stdout: string; stderr: string }
export const sh = (file: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): Promise<Ran> =>
  new Promise((resolve) => {
    execFile(file, args, { maxBuffer: 64 * 1024 * 1024, ...options }, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 127
      resolve({ code, stdout: String(stdout), stderr: String(stderr) || (error !== null && code === 127 ? error.message : '') })
    })
  })

const must = async (file: string, args: string[]): Promise<void> => {
  const { code, stderr, stdout } = await sh(file, args)
  if (code !== 0) throw new CliError(`${file} ${args.join(' ')} failed: ${(stderr || stdout).trim()}`)
}

const xml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** The plain `node` on PATH, not the versioned file behind it, so an upgrade of Node doesn't strand the service. */
async function nodePath(): Promise<string> {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const file = path.join(dir, 'node')
    if (path.isAbsolute(dir) && existsSync(file) && (await sh(file, ['--version'])).stdout.trim() === process.version) return file
  }
  return process.execPath
}

const quote = (s: string) => `"${s.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('%', '%%')}"`

/**
 * A service is named after the app, not its data folder. Work on another folder, such as a restore tried out beside the
 * live app, must not stop the live one or point it at that folder.
 */
function isOthers(service: Service): boolean {
  const file = unitFile(service)
  return existsSync(file) && !readFileSync(file, 'utf8').includes(MAC ? `<string>${xml(HOME)}</string>` : quote(`HOMESPUN_HOME=${HOME}`))
}

export async function unitText({ name, program, log }: Service): Promise<string> {
  const node = await nodePath()
  const command = program.map((part, i) => (i === 0 && part === 'node' ? node : part))
  const search = [...new Set([path.dirname(node), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(':')
  if (MAC) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(name)}</string>
  <key>ProgramArguments</key><array>${command.map((part) => `<string>${xml(part)}</string>`).join('')}</array>
  <key>EnvironmentVariables</key><dict>
    <key>HOMESPUN_HOME</key><string>${xml(HOME)}</string>
    <key>PATH</key><string>${xml(search)}</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>Umask</key><integer>63</integer>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`
  }
  return `[Unit]
Description=${name}
StartLimitIntervalSec=0

[Service]
ExecStart=${command.map(quote).join(' ')}
Environment=${quote(`HOMESPUN_HOME=${HOME}`)} ${quote(`PATH=${search}`)}
StandardOutput=append:${log.replaceAll('%', '%%')}
StandardError=append:${log.replaceAll('%', '%%')}
Restart=always
RestartSec=5
TimeoutStopSec=15
UMask=0077
NoNewPrivileges=yes

[Install]
WantedBy=default.target
`
}

/** Also true for a program that keeps failing and is between restarts, since it will be back. */
const loaded = async ({ name }: Service): Promise<boolean> =>
  MAC ? (await sh('launchctl', ['print', `${DOMAIN}/${name}`])).code === 0 : /^(?:active|activating|reloading|deactivating)$/.test((await sh('systemctl', ['--user', 'is-active', name])).stdout.trim())
export const serviceState = async (service: Service): Promise<'running' | 'stopped' | 'not-installed'> =>
  isOthers(service) ? 'not-installed' : (await loaded(service)) ? 'running' : existsSync(unitFile(service)) ? 'stopped' : 'not-installed'

/** Writes the unit and starts it, now and whenever the computer does. */
export async function startService(service: Service): Promise<void> {
  const { name, log } = service
  const file = unitFile(service)
  if (isOthers(service)) throw new CliError(`The service ${name} belongs to another data folder; see ${file}.`)
  await mkdir(path.dirname(log), { recursive: true })
  if (await stat(log).then((s) => s.size > 10_000_000, () => false)) await rename(log, `${log}.old`)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, await unitText(service))
  if (MAC) {
    if (await loaded(service)) return
    await must('launchctl', ['enable', `${DOMAIN}/${name}`])
    await must('launchctl', ['bootstrap', DOMAIN, file])
  } else {
    await must('systemctl', ['--user', 'daemon-reload'])
    await must('systemctl', ['--user', 'enable', '--now', name])
  }
}

/** Returns once the program has really gone, because what follows may replace its database. */
export async function stopService(service: Service): Promise<void> {
  const { name } = service
  if (isOthers(service)) return
  if (!MAC) {
    // `stop` waits, and also ends a unit that is between restarts.
    if (existsSync(unitFile(service))) await must('systemctl', ['--user', 'stop', name])
    return
  }
  if (!(await loaded(service))) return
  await must('launchctl', ['bootout', `${DOMAIN}/${name}`])
  for (let i = 0; i < 100; i++) {
    if (!(await loaded(service))) return
    await pause(200)
  }
  throw new CliError(`${name} did not stop.`)
}

export async function uninstallService(service: Service): Promise<void> {
  if (isOthers(service)) return
  await stopService(service)
  if (!MAC) await sh('systemctl', ['--user', 'disable', service.name])
  await rm(unitFile(service), { force: true })
  if (!MAC) await sh('systemctl', ['--user', 'daemon-reload'])
}
