// Which part of the app a hostname asks for. Used by the server and by the browser's router, so it must agree on both.

export type Host = { kind: 'app' } | { kind: 'components' } | { kind: 'preview'; name: string } | { kind: 'unknown' }

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/** Paths that mean the same thing on every host, so a preview can use real data and media. */
const SHARED = /^\/(?:_serverFn|api|media)\//

export function classifyHost(hostname: string, domain: string | null): Host {
  const host = hostname.toLowerCase()
  const roots = domain === null ? ['localhost'] : ['localhost', domain]
  if (host === '127.0.0.1' || host === '[::1]' || roots.includes(host)) return { kind: 'app' }
  for (const root of roots) {
    if (!host.endsWith(`.${root}`)) continue
    const label = host.slice(0, -root.length - 1)
    if (!LABEL.test(label)) break
    return label === 'components' ? { kind: 'components' } : { kind: 'preview', name: label }
  }
  return { kind: 'unknown' }
}

/** The public path becomes the route that serves it. Routes starting with `/~` can only be reached this way. */
export function toInternalPath(host: Host, pathname: string): string {
  if (pathname.startsWith('/~') || pathname.toLowerCase().startsWith('/%7e')) return '/-/not-found'
  if (host.kind === 'app' || SHARED.test(pathname) || pathname === '/api/media') return pathname
  const base = host.kind === 'preview' ? `/~preview/${host.name}` : '/~components'
  return pathname === '/' ? base : `${base}${pathname}`
}

export function toPublicPath(pathname: string): string {
  const inner = /^\/~(?:components|preview\/[^/]+)(\/.*)?$/.exec(pathname)
  return inner === null ? pathname : (inner[1] ?? '/')
}
