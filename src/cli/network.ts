// The text an agent needs to put the app on a private domain. Nothing here changes DNS or Tailscale by itself.

import { createHash, randomBytes } from 'node:crypto'
import { Resolver } from 'node:dns/promises'
import { existsSync } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { config, HOME, origin } from '#/server/env.ts'
import { GATE_HEADER, GATE_PATH } from '#/server/gate.ts'
import { CliError } from './command.ts'
import { sh } from './service.ts'

/** Where Caddy listens on this computer: ports below 1024 need more rights, any other is the same as in the address. */
export const caddyPort = (): number => (config().httpsPort === 443 ? 8443 : config().httpsPort)

/**
 * With `allow` set, every request passes the gate first. Tailscale then says who is calling with a PROXY header, which
 * has to be there: no `allow` range is given, because Caddy makes the header optional for addresses inside one.
 */
export function caddyfile(dns: string): string {
  const { domain, port, allow } = config()
  if (domain === null) throw new CliError('Set the domain first: homespun config domain home.example.com')
  const wrappers = `
		listener_wrappers {
			proxy_protocol {
				fallback_policy require
			}
			tls
		}`
  const app = `reverse_proxy 127.0.0.1:${port}`
  const gated = `route {
		request_header -${GATE_HEADER}
		request_header -Tailscale-*
		forward_auth 127.0.0.1:${port} {
			uri ${GATE_PATH}
			header_up ${GATE_HEADER} {remote_host}
		}
		${app}
	}`
  return `# ${domain} and its previews, for ${allow === null ? "the owner's Tailscale devices only" : 'the Tailscale accounts in the `allow` setting only'}.
# Caddy listens on this computer alone; \`tailscale serve\` hands it the connections.
{
	admin off
	default_bind 127.0.0.1
	https_port ${caddyPort()}
	auto_https disable_redirects
	servers {
		protocols h1 h2${allow === null ? '' : wrappers}
	}
}

${domain}, *.${domain} {
	tls {
		dns ${dns} {file.${path.join(HOME, 'dns-token')}}
		resolvers 1.1.1.1 8.8.8.8
	}
	encode zstd gzip
	${allow === null ? app : gated}
}
`
}

const CADDYFILE = path.join(HOME, 'Caddyfile')
const MARK = '# Written by homespun network start. Change it and it is yours: homespun will not write over it. '
const sealed = (text: string): string => `${MARK}${createHash('sha256').update(text).digest('hex')}\n${text}`
/** Exactly as this command left it. */
const isOurs = (text: string): boolean => text.startsWith(MARK) && text === sealed(text.slice(text.indexOf('\n') + 1))

/**
 * Puts the settings for Caddy in place, checked first. A file that someone made or changed is never written over, and a
 * gate is never dropped by the way: either may be all that keeps the app private.
 */
export async function placeCaddyfile(caddy: string, dns: string, how: { keep?: boolean; everyone?: boolean } = {}): Promise<void> {
  const there = existsSync(CADDYFILE) ? await readFile(CADDYFILE, 'utf8') : null
  const check = async (file: string) => {
    const { code, stderr } = await sh(caddy, ['validate', '--config', file, '--adapter', 'caddyfile'])
    if (code !== 0) throw new CliError(`Caddy does not accept ${file}. Nothing was changed.\n${stderr.trim().slice(-2000)}`)
  }
  if (how.keep) {
    if (there === null) throw new CliError(`There is no ${CADDYFILE} to keep.`)
    return check(CADDYFILE)
  }
  if (there !== null && !isOurs(there)) {
    throw new CliError(`${CADDYFILE} was not written by this command, or was changed since, so it is left alone and nothing was started. It may be what keeps the app private.\n  --keep          run Caddy with that file as it is\n  or move it away to have a new one written; compare with homespun network first`)
  }
  if (there?.includes(GATE_PATH) && config().allow === null && !how.everyone) {
    throw new CliError('The app now lets in only the accounts that were in `allow`, and that setting is empty. Nothing was changed. Set it again with homespun config allow, or add --everyone to open the app to everyone your Tailscale rules let through.')
  }
  const next = `${CADDYFILE}.next`
  try {
    await writeFile(next, sealed(caddyfile(dns)), { mode: 0o600 })
    await check(next)
    await rename(next, CADDYFILE)
  } finally {
    await rm(next, { force: true })
  }
}

export const serveCommand = (): string => `tailscale serve --bg --tcp=${config().httpsPort}${config().allow === null ? '' : ' --proxy-protocol=2'} tcp://127.0.0.1:${caddyPort()}`

export const grants = () => ({ grants: [{ src: ['OWNER@EXAMPLE.COM'], dst: ['homespun'], ip: [`tcp:${config().httpsPort}`] }], hosts: { homespun: '<tailscale ip -4>' } })

/** What `tailscale serve status --json` says, as far as it matters here. `Foreground` holds the ones run without --bg. */
export type Serving = {
  TCP?: Record<string, { HTTPS?: boolean; TCPForward?: string; ProxyProtocol?: number }>
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>
  AllowFunnel?: Record<string, boolean>
  Foreground?: Record<string, Serving>
}

const portOf = (address: string): number => Number(/:(\d+)(?:\/.*)?$/.exec(address)?.[1])

/**
 * Who has the address's port, and whether anything public leads to this app. Other things this computer makes public
 * with Funnel are the owner's business, as long as they lead elsewhere.
 */
export function readServing(serving: Serving, httpsPort: number, own: readonly number[]) {
  const all = [serving, ...Object.values(serving.Foreground ?? {})]
  const holder = all.map((s) => s.TCP?.[httpsPort]).find((entry) => entry !== undefined)
  const forward = holder?.TCPForward ?? null
  const open = all.flatMap((s) => Object.entries(s.AllowFunnel ?? {}).flatMap(([host, on]) => (on ? [host] : [])))
  const leadsHere = (host: string) =>
    portOf(host) === httpsPort ||
    all.some((s) => [s.TCP?.[portOf(host)]?.TCPForward, ...Object.values(s.Web?.[host]?.Handlers ?? {}).map((h) => h.Proxy)].some((to) => to !== undefined && own.includes(portOf(to))))
  return { forward, proxyProtocol: holder?.ProxyProtocol ?? 0, taken: holder !== undefined && (forward === null || !own.includes(portOf(forward))), exposed: open.filter(leadsHere), publicElsewhere: open.filter((host) => !leadsHere(host)) }
}

export async function serving() {
  const { code, stdout, stderr } = await sh('tailscale', ['serve', 'status', '--json'])
  // No answer must not read as "nothing is there": the next step could then replace what is.
  if (code !== 0) throw new CliError(`Can't ask Tailscale what this computer already serves: ${stderr.trim().slice(-300)}. The \`tailscale\` command must work here first.`)
  return readServing(stdout.trim() === '' ? {} : (JSON.parse(stdout) as Serving), config().httpsPort, [caddyPort(), config().port])
}

export const TAKEN = (): string =>
  `Port ${config().httpsPort} of this computer's Tailscale address already serves something else. Leave that as it is: \`tailscale serve\` would replace it. Give this app a port of its own, such as: homespun config httpsPort 9443`

export type Check = { name: string; ok: boolean; detail: string }

export async function checkNetwork(): Promise<Check[]> {
  const { domain, allow, port } = config()
  if (domain === null) throw new CliError('Set the domain first: homespun config domain home.example.com')
  const checks: Check[] = []
  const add = (name: string, ok: boolean, detail: string) => void checks.push({ name, ok, detail })

  const ip = (await sh('tailscale', ['ip', '-4'])).stdout.trim()
  add('Tailscale', ip !== '', ip || 'Not running, or `tailscale` is not on the PATH.')

  const resolver = new Resolver({ timeout: 4000, tries: 2 })
  resolver.setServers(['1.1.1.1', '8.8.8.8'])
  for (const host of [domain, `check-${randomBytes(3).toString('hex')}.${domain}`]) {
    const found = await resolver.resolve4(host).catch((error: NodeJS.ErrnoException) => [error.code ?? 'no answer'])
    add(host === domain ? 'DNS for the domain' : 'DNS for previews', found.length === 1 && found[0] === ip, `${host} is ${found.join(', ')}; it should be ${ip || 'the Tailscale address'}`)
  }

  const { forward, proxyProtocol, taken, exposed, publicElsewhere } = await serving()
  // Handing over to another port is fine: a Caddy that was already here may have this app's site too.
  add(`Tailscale hands over port ${config().httpsPort}`, forward !== null, forward ?? (taken ? TAKEN() : `Run: ${serveCommand()}`))
  if (allow !== null) {
    add('Tailscale says who is calling', proxyProtocol === 2, proxyProtocol === 2 ? 'PROXY header, version 2' : `Run: ${serveCommand()}`)
    const written = existsSync(CADDYFILE) ? await readFile(CADDYFILE, 'utf8') : ''
    add('Caddy asks the gate', isOurs(written) && written.includes(GATE_PATH), isOurs(written) ? (written.includes(GATE_PATH) ? `for ${allow.length} account${allow.length === 1 ? '' : 's'}` : 'It does not. Run homespun network start again.') : `${CADDYFILE} is not the app's own; check by hand that it asks 127.0.0.1:${port}${GATE_PATH}.`)
    const stranger = await fetch(`http://127.0.0.1:${port}${GATE_PATH}`, { headers: { [GATE_HEADER]: '192.0.2.1' }, signal: AbortSignal.timeout(10_000) }).then((r) => r.status, () => 0)
    add('The gate turns strangers away', stranger === 403, stranger === 0 ? 'The app does not answer.' : `answered ${stranger}`)
  }
  const elsewhere = publicElsewhere.length === 0 ? '' : ` This computer does make other things public: ${publicElsewhere.join(', ')}.`
  add('Not open to the internet', exposed.length === 0, exposed.length === 0 ? `No Funnel leads to this app.${elsewhere}` : `Tailscale Funnel makes this app public through ${exposed.join(', ')}. Turn that off now.`)

  for (const at of [origin(), origin('components')]) {
    const response = await fetch(`${at}/${at === origin() ? 'healthz' : ''}`, { signal: AbortSignal.timeout(10_000) }).catch((error: Error) => error)
    add(at, response instanceof Response && response.ok, response instanceof Response ? `answered ${response.status}${response.status === 403 && allow !== null ? ". This computer's own Tailscale account is not in `allow`; try from a device that is." : ''}` : String((response.cause as Error | undefined)?.message ?? response.message))
  }
  return checks
}
