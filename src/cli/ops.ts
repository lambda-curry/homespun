// Commands that look after the app itself.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { createBackup, listBackups, restoreBackup, verifyBackup } from '#/server/backup.ts'
import { Config, config, HOME, origin, PATHS, readConfig, ROOT, writeConfig } from '#/server/env.ts'
import { mayEnter } from '#/server/gate.ts'
import { release } from '#/server/status.ts'
import { CliError, command, size, table } from './command.ts'
import { askHealth, deploy, deployHistory, rollback, withLock } from './deploy.ts'
import { caddyfile, caddyPort, checkNetwork, grants, placeCaddyfile, serveCommand, serving, TAKEN } from './network.ts'
import { APP, caddyService, serviceState, sh, startService, stopService, uninstallService } from './service.ts'

const DEV = process.env.HOMESPUN_DEV === '1'
const say = (line: string) => void process.stderr.write(`${line}…\n`)
const short = (sha: string) => sha.slice(0, 7)

const configText = (c: Config) => table(Object.entries(c).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : v]))

/** Counted straight from the file: `status` may run from a checkout, whose code must not open live data. */
function recentTrouble(): number {
  try {
    const client = new Database(PATHS.db, { readonly: true, fileMustExist: true })
    try {
      return client.prepare("select count(*) from task_runs where (status in ('failed', 'interrupted') or (status = 'running' and output is not null)) and started_at > ?").pluck().get(Date.now() - 7 * 86_400_000) as number
    } finally {
      client.close()
    }
  } catch {
    return 0
  }
}

async function status() {
  const settings = config()
  const live = existsSync(PATHS.current) ? release(PATHS.current) : null
  const answering = await askHealth(settings.port)
  const git = async (...args: string[]) => {
    const { code, stdout } = await sh('git', args, { cwd: ROOT })
    return code === 0 ? stdout.trim() : null
  }
  const ahead = live === null ? null : await git('rev-list', '--count', `${live.sha}..HEAD`)
  const [backup] = (await listBackups()).filter((b) => b.file.endsWith('.tar'))
  const has = async (tool: string) => (await sh(tool, ['-version'])).code === 0
  return {
    home: HOME,
    config: settings,
    service: await serviceState(APP),
    healthy: live !== null && answering?.release === live.sha,
    live,
    checkout: { sha: await git('rev-parse', 'HEAD'), uncommitted: ((await git('status', '--porcelain')) ?? '') !== '', undeployedCommits: ahead === null ? null : Number(ahead) },
    deploys: deployHistory().slice(-5).reverse(),
    lastBackup: backup ?? null,
    taskProblemsThisWeek: recentTrouble(),
    tools: { node: process.version, ffmpeg: (await has('ffmpeg')) && (await has('ffprobe')) },
  }
}

const showStatus = (s: Awaited<ReturnType<typeof status>>): string =>
  table([
    ['App', `${s.config.name}${s.config.domain === null ? '' : `, ${origin()}`}`],
    ['Service', `${s.service}${s.live === null ? '' : s.healthy ? ', healthy' : ', NOT ANSWERING'}`],
    ['Live version', s.live === null ? 'nothing deployed yet' : `${short(s.live.sha)} ${s.live.subject}`],
    ['Checkout', `${s.checkout.sha === null ? 'not a Git repository' : short(s.checkout.sha)}${s.checkout.uncommitted ? ', uncommitted changes' : ''}${s.checkout.undeployedCommits ? `, ${s.checkout.undeployedCommits} commits not deployed` : ''}`],
    ['Last backup', s.lastBackup === null ? 'NONE' : `${s.lastBackup.at.slice(0, 16)}  ${size(s.lastBackup.bytes)}`],
    ['Task problems', `${s.taskProblemsThisWeek} in the last week`],
    ['Video tools', s.tools.ffmpeg ? 'ffmpeg found' : 'no ffmpeg; videos have no posters'],
    ['Data', s.home],
  ])

const SETTINGS = Object.keys(Config.shape) as (keyof Config)[]

function changeConfig(key: string, value: string): Config {
  if (!SETTINGS.includes(key as keyof Config)) throw new CliError(`Settings are: ${SETTINGS.join(', ')}`)
  const given = value === 'none' ? null : key === 'port' || key === 'httpsPort' ? Number(value) : key === 'allow' ? value.split(',') : value
  const next = Config.parse({ ...readConfig(), [key]: given })
  writeConfig(next)
  return next
}

export const opsCommands = [
  command({
    name: 'status',
    about: 'What is running, what is not deployed, and what needs attention',
    run: async () => {
      const data = await status()
      return { data, text: showStatus(data) }
    },
  }),
  command({
    name: 'init',
    usage: '--name n [--domain d] [--timezone z] [--port p] [--contact mailto:…]',
    about: 'Make the data folder and settings for a new app',
    options: { name: { type: 'string' }, domain: { type: 'string' }, timezone: { type: 'string' }, port: { type: 'string' }, contact: { type: 'string' } },
    run: ({ options: { name, domain, timezone, port, contact } }) => {
      if (existsSync(PATHS.config)) throw new CliError(`${PATHS.config} exists already. Change it with homespun config.`)
      if (name === undefined) throw new CliError('Give a --name.')
      const data = Config.parse({ name, domain, timezone, port: port === undefined ? undefined : Number(port), pushContact: contact })
      writeConfig(data)
      return { data: { home: HOME, config: data }, text: `${configText(data)}\n\nData folder: ${HOME}` }
    },
  }),
  command({
    name: 'config',
    usage: '[setting] [value | none]',
    about: 'Show or change a setting; restart the service after a change',
    max: 2,
    run: ({ args: [key, value] }) => {
      if (key !== undefined && value !== undefined) {
        const data = changeConfig(key, value)
        return { data, text: `${configText(data)}\n\n${key === 'allow' ? 'Changes to the list count from the next request. When it is first made or taken away, run homespun network again: Caddy and Tailscale need other settings.' : 'Restart to use it: homespun service restart'}` }
      }
      const data = config()
      if (key !== undefined && !SETTINGS.includes(key as keyof Config)) throw new CliError(`Settings are: ${SETTINGS.join(', ')}`)
      return key === undefined ? { data, text: configText(data) } : { data: data[key as keyof Config], text: String(data[key as keyof Config] ?? 'none') }
    },
  }),

  command({
    name: 'deploy',
    about: 'Build the current commit, try it on a copy of the data, then switch to it',
    run: async () => {
      if (DEV) throw new CliError('A deploy is for the live app, so it has no --dev.')
      const data = await deploy(say)
      return { data, text: `Live: ${short(data.sha)} ${data.subject}` }
    },
  }),
  command({
    name: 'rollback',
    usage: '[--to commit] [--keep-data | --restore-data]',
    about: 'Go back to the version before, or to an earlier commit',
    options: { to: { type: 'string' }, 'keep-data': { type: 'boolean' }, 'restore-data': { type: 'boolean' } },
    run: async ({ options }) => {
      if (DEV) throw new CliError('A rollback is for the live app, so it has no --dev.')
      if (options['keep-data'] && options['restore-data']) throw new CliError('Choose one of --keep-data and --restore-data.')
      const data = await rollback(options.to, options['keep-data'] ? 'keep' : options['restore-data'] ? 'restore' : undefined, say)
      return { data, text: `Live: ${short(data.sha)} ${data.subject}\nThe newer commits are still in Git. Fix or revert them before the next deploy.` }
    },
  }),
  command({
    name: 'service',
    usage: '[start | stop | restart | uninstall | logs]',
    about: 'Start or stop the app, or read its log',
    max: 1,
    run: async ({ args: [verb] }) => {
      if (DEV) throw new CliError('The service is the live app, so it has no --dev.')
      if (verb === 'logs') {
        const text = existsSync(APP.log) ? readFileSync(APP.log, 'utf8').trimEnd().split('\n').slice(-100).join('\n') : 'No log yet.'
        return { data: { file: APP.log, text }, text }
      }
      if (verb !== undefined && !['start', 'stop', 'restart', 'uninstall'].includes(verb)) throw new CliError('Use start, stop, restart, uninstall or logs.')
      if ((verb === 'start' || verb === 'restart') && !existsSync(PATHS.current)) throw new CliError('Nothing has been deployed yet. Run homespun deploy.')
      if (verb === 'stop' || verb === 'restart') await stopService(APP)
      if (verb === 'uninstall') await uninstallService(APP)
      if (verb === 'start' || verb === 'restart') await startService(APP)
      const data = { state: await serviceState(APP) }
      return { data, text: data.state }
    },
  }),

  command({
    name: 'network',
    usage: '[--dns cloudflare]',
    about: 'The Caddy settings, DNS record and Tailscale rules for the private domain',
    options: { dns: { type: 'string' } },
    run: async ({ options }) => {
      const { domain } = config()
      const file = caddyfile(options.dns ?? 'cloudflare')
      const step = await serving().then((s) => (s.taken ? { serve: null, problem: TAKEN() } : { serve: serveCommand(), problem: null }), (error: Error) => ({ serve: null, problem: error.message }))
      const data = { caddyfile: file, dns: [`${domain} A <tailscale ip -4>`, `*.${domain} A <tailscale ip -4>`], ...step, grants: grants() }
      return { data, text: `# Caddyfile\n${file}\n# DNS records, not proxied\n${data.dns.join('\n')}\n\n# On this computer (never \`tailscale funnel\`)\n${data.serve ?? `NOT YET: ${data.problem}`}\n\n# Tailscale policy, beside the rules already there\n${JSON.stringify(data.grants, null, 2)}` }
    },
  }),
  command({
    name: 'network start',
    usage: '--caddy /path/to/caddy [--dns cloudflare] [--keep | --everyone]',
    about: 'Keep Caddy running with those settings, as its own service',
    options: { caddy: { type: 'string' }, dns: { type: 'string' }, keep: { type: 'boolean' }, everyone: { type: 'boolean' } },
    run: async ({ options }) => {
      if (DEV) throw new CliError('The network is for the live app, so it has no --dev.')
      if (options.caddy === undefined || !existsSync(options.caddy)) throw new CliError('Give --caddy, the path of a Caddy built with your DNS provider.')
      if (!existsSync(path.join(HOME, 'dns-token'))) throw new CliError(`Put the DNS token in ${path.join(HOME, 'dns-token')} first, readable by you alone.`)
      if ((await serving()).taken) throw new CliError(TAKEN())
      const service = caddyService(path.resolve(options.caddy))
      await placeCaddyfile(service.program[0]!, options.dns ?? 'cloudflare', options)
      await stopService(service)
      await startService(service)
      return { data: { state: await serviceState(service), port: caddyPort(), log: service.log }, text: `Caddy is on 127.0.0.1:${caddyPort()}. Log: ${service.log}\nNext: ${serveCommand()}` }
    },
  }),
  command({
    name: 'network stop',
    about: 'Stop and remove the Caddy service',
    run: async () => {
      if (DEV) throw new CliError('The network is for the live app, so it has no --dev.')
      await uninstallService(caddyService('caddy'))
      return { data: { state: 'not-installed' }, text: `Stopped. To take back the port too: tailscale serve --tcp=${config().httpsPort} off   (never \`reset\`, which ends everything this computer serves)` }
    },
  }),
  command({
    name: 'network who',
    usage: '<tailscale address>',
    about: 'Whose device an address is, and whether the `allow` setting lets it in',
    min: 1,
    run: async ({ args }) => {
      const data = await mayEnter(args[0]!)
      const open = config().allow === null ? ' (`allow` is not set, so nobody is checked yet)' : ''
      return { data, text: `${data.login ?? 'Nobody'}: ${data.allowed ? 'let in' : `refused, ${data.reason}`}${open}` }
    },
  }),
  command({
    name: 'network check',
    about: 'Test DNS, certificates and Tailscale from this computer',
    run: async () => {
      const data = await checkNetwork()
      const text = table(data.map((c) => [c.ok ? 'ok' : 'NO', c.name, c.detail]))
      if (data.some((c) => !c.ok)) throw new CliError(text, data)
      return { data, text }
    },
  }),

  command({
    name: 'backup',
    usage: '[file]',
    about: 'Put all data, pictures and videos in one checked file; safe while the app runs',
    max: 1,
    run: async ({ args }) => {
      const data = await createBackup(args[0])
      return { data, text: `${data.file}\n${size(data.bytes)}, ${data.media} pictures and videos. It is on this computer; copy it somewhere else too.` }
    },
  }),
  command({
    name: 'backup list',
    about: 'Backups and snapshots on this computer',
    run: async () => {
      const data = await listBackups()
      return { data, text: table(data.map((b) => [b.at.slice(0, 16), size(b.bytes), b.file]), 'None.') }
    },
  }),
  command({
    name: 'backup verify',
    usage: '<file>',
    about: 'Check that a backup is whole',
    min: 1,
    run: async ({ args }) => {
      const data = await verifyBackup(args[0]!)
      return { data, text: `Good. ${data.app}, ${data.createdAt.slice(0, 16)}, ${data.media} pictures and videos.` }
    },
  }),
  command({
    name: 'restore',
    usage: '<file> --yes',
    about: 'Replace all data with a backup; what was there is set aside, not deleted',
    options: { yes: { type: 'boolean' } },
    min: 1,
    run: async ({ args, options }) => {
      const info = await verifyBackup(args[0]!)
      if (!options.yes) throw new CliError(`This replaces everything in the app with ${info.app} as it was on ${info.createdAt.slice(0, 16)}. Ask the owner, then add --yes.`)
      const restored = await withLock(async () => {
        const running = !DEV && (await serviceState(APP)) === 'running'
        if (running) await stopService(APP)
        try {
          return await restoreBackup(args[0]!)
        } finally {
          if (running) await startService(APP)
        }
      })
      const { replaced, before, tookSettings } = restored
      const set = { sound: `What was there before is in ${replaced}; restoring that folder undoes this.`, damaged: `The database that was there is damaged. It is kept in ${replaced}.`, none: 'There was no data here before.' }
      return { data: restored, text: `Restored. ${set[before]}${tookSettings ? ' The settings came from the backup too; see homespun config.' : ''}` }
    },
  }),

  command({
    name: 'previews',
    about: 'Preview pages and their addresses',
    run: () => {
      const names = readdirSync(path.join(ROOT, 'src/previews')).filter((f) => f.endsWith('.tsx')).map((f) => f.slice(0, -4))
      const data = [...names, 'components'].map((name) => {
        const file = name === 'components' ? 'src/gallery.tsx' : `src/previews/${name}.tsx`
        return { name, file, live: origin(name), dev: `http://${name}.localhost:5470` }
      })
      return { data, text: table(data.map((p) => [p.name, p.live, p.dev, p.file])) }
    },
  }),
]
