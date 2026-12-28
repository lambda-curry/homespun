// The text an agent needs to put the app on a private domain. Nothing here changes DNS or Tailscale by itself.

import { randomBytes } from 'node:crypto'
import { Resolver } from 'node:dns/promises'
import path from 'node:path'
import { config, HOME } from '#/server/env.ts'
import { CliError } from './command.ts'
import { sh } from './service.ts'

export const CADDY_PORT = 8443

export function caddyfile(dns: string): string {
  const { domain, port } = config()
  if (domain === null) throw new CliError('Set the domain first: homespun config domain home.example.com')
  return `# ${domain} and its previews, for the owner's Tailscale devices only.
# Caddy listens on this computer alone; \`tailscale serve\` hands it the connections.
{
	admin off
	default_bind 127.0.0.1
	https_port ${CADDY_PORT}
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

export const SERVE = `tailscale serve --bg --tcp=443 tcp://127.0.0.1:${CADDY_PORT}`

export const GRANTS = `{
  "tagOwners": { "tag:homespun": ["autogroup:admin"] },
  "grants": [
    { "src": ["OWNER@EXAMPLE.COM"], "dst": ["tag:homespun"], "ip": ["tcp:443"] }
  ]
}`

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

  const serve = (await sh('tailscale', ['serve', 'status', '--json'])).stdout
  const status = (serve === '' ? {} : JSON.parse(serve)) as { TCP?: Record<string, { TCPForward?: string }>; AllowFunnel?: Record<string, boolean> }
  add('Tailscale hands over port 443', status.TCP?.['443']?.TCPForward !== undefined, status.TCP?.['443']?.TCPForward ?? `Run: ${SERVE}`)
  add('Not open to the internet', !Object.values(status.AllowFunnel ?? {}).includes(true), 'Tailscale Funnel must stay off for this computer.')

  for (const host of [domain, `components.${domain}`]) {
    const response = await fetch(`https://${host}/${host === domain ? 'healthz' : ''}`, { signal: AbortSignal.timeout(10_000) }).catch((error: Error) => error)
    add(`https://${host}`, response instanceof Response && response.ok, response instanceof Response ? `answered ${response.status}` : String((response.cause as Error | undefined)?.message ?? response.message))
  }
  return checks
}
