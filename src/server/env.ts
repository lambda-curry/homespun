// Where this copy of the app keeps its data, and the few settings that differ between owners.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'

/** The checkout or release this code was started from. `bin/homespun` and `server.mjs` set it. */
export const ROOT = path.resolve(process.env.HOMESPUN_ROOT ?? process.cwd())

function homeDir(): string {
  const given = process.env.HOMESPUN_HOME
  if (given === undefined || given === '') throw new Error('HOMESPUN_HOME is not set. Start the app with `npm run dev`, `server.mjs` or `bin/homespun`.')
  return path.resolve(ROOT, given)
}

export const HOME = homeDir()

export const PATHS = {
  config: path.join(HOME, 'config.json'),
  db: path.join(HOME, 'app.db'),
  originals: path.join(HOME, 'media', 'originals'),
  derived: path.join(HOME, 'media', 'derived'),
  backups: path.join(HOME, 'backups'),
  releases: path.join(HOME, 'releases'),
  current: path.join(HOME, 'current'),
  logs: path.join(HOME, 'logs'),
  tmp: path.join(HOME, 'tmp'),
}

export const validTimezone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

export const Config = z.strictObject({
  /** Shown in the app, on the home screen and in notifications. */
  name: z.string().trim().min(1).max(40).default('Homespun'),
  /** The app's own domain; previews are its subdomains. Null until networking is set up. */
  domain: z
    .string()
    .toLowerCase()
    .regex(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/, 'A bare domain such as home.example.com')
    .nullable()
    .default(null),
  port: z.number().int().min(1024).max(65_535).default(4170),
  /** Schedules without a timezone of their own use this one. */
  timezone: z
    .string()
    .refine(validTimezone, 'An IANA timezone such as America/New_York')
    .default(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
  /** Push services ask for a way to reach the sender: `mailto:` or `https:`. */
  pushContact: z
    .string()
    .regex(/^(?:mailto:.+@.+|https:\/\/.+)$/)
    .nullable()
    .default(null),
})
export type Config = z.infer<typeof Config>

export function readConfig(): Config {
  let raw: unknown = {}
  try {
    raw = JSON.parse(readFileSync(PATHS.config, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`Can't read ${PATHS.config}: ${(error as Error).message}`)
  }
  return Config.parse(raw)
}

export function writeConfig(next: Config): void {
  mkdirSync(HOME, { recursive: true, mode: 0o700 })
  writeFileSync(`${PATHS.config}.tmp`, `${JSON.stringify(Config.parse(next), null, 2)}\n`, { mode: 0o600 })
  renameSync(`${PATHS.config}.tmp`, PATHS.config)
}

/** Read once: a running server keeps the settings it started with. */
let cached: Config | undefined
export const config = (): Config => (cached ??= readConfig())

export const origin = (): string => {
  const { domain, port } = config()
  return domain === null ? `http://localhost:${port}` : `https://${domain}`
}
