// The text an agent needs to put the app on a private domain. Nothing here changes DNS or Tailscale by itself.

import { randomBytes } from 'node:crypto'
import { Resolver } from 'node:dns/promises'
import path from 'node:path'
import { config, HOME, origin } from '#/server/env.ts'
import { CliError } from './command.ts'
import { sh } from './service.ts'

/** Where Caddy listens on this computer: ports below 1024 need more rights, any other is the same as in the address. */
export const caddyPort = (): number => (config().httpsPort === 443 ? 8443 : config().httpsPort)

export function caddyfile(dns: string): string {
  const { domain, port } = config()
  if (domain === null) throw new CliError('Set the domain first: homespun config domain home.example.com')
  return `# ${domain} and its previews, for the owner's Tailscale devices only.
# Caddy listens on this computer alone; \`tailscale serve\` hands it the connections.
{
	admin off
	default_bind 127.0.0.1
	https_port ${caddyPort()}
	auto_https disable_redirects
	servers {
		protocols h1 h2
	}
}

${domain}, *.${domain} {
	tls {
		dns ${dns} {file.${path.join(HOME, 'dns-token')}}
		resolvers 1.1.1.1 8.8.8.8
	}
	encode zstd gzip
	reverse_proxy 127.0.0.1:${port}
}
`
}

export const serveCommand = (): string => `tailscale serve --bg --tcp=${config().httpsPort} tcp://127.0.0.1:${caddyPort()}`

export const grants = () => ({ grants: [{ src: ['OWNER@EXAMPLE.COM'], dst: ['homespun'], ip: [`tcp:${config().httpsPort}`] }], hosts: { homespun: '<tailscale ip -4>' } })

/** What `tailscale serve status --json` says, as far as it matters here. `Foreground` holds the ones run without --bg. */
export type Serving = {
  TCP?: Record<string, { HTTPS?: boolean; TCPForward?: string }>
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
  return { forward, taken: holder !== undefined && (forward === null || !own.includes(portOf(forward))), exposed: open.filter(leadsHere), publicElsewhere: open.filter((host) => !leadsHere(host)) }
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
  const { domain } = config()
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

  const { forward, taken, exposed, publicElsewhere } = await serving()
  // Handing over to another port is fine: a Caddy that was already here may have this app's site too.
  add(`Tailscale hands over port ${config().httpsPort}`, forward !== null, forward ?? (taken ? TAKEN() : `Run: ${serveCommand()}`))
  const elsewhere = publicElsewhere.length === 0 ? '' : ` This computer does make other things public: ${publicElsewhere.join(', ')}.`
  add('Not open to the internet', exposed.length === 0, exposed.length === 0 ? `No Funnel leads to this app.${elsewhere}` : `Tailscale Funnel makes this app public through ${exposed.join(', ')}. Turn that off now.`)

  for (const at of [origin(), origin('components')]) {
    const response = await fetch(`${at}/${at === origin() ? 'healthz' : ''}`, { signal: AbortSignal.timeout(10_000) }).catch((error: Error) => error)
    add(at, response instanceof Response && response.ok, response instanceof Response ? `answered ${response.status}` : String((response.cause as Error | undefined)?.message ?? response.message))
  }
  return checks
}
