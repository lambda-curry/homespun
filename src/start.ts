import { createCsrfMiddleware, createMiddleware, createStart } from '@tanstack/react-start'
import { classifyHost } from './lib/hosts.ts'
import { config } from './server/env.ts'

const refuse = (status: number, message: string) => new Response(message, { status, headers: { 'Cache-Control': 'no-store' } })

/**
 * There is no login: whoever can reach the app may use it, and Tailscale decides who can. So a web page the owner
 * happens to visit must not reach it through their browser. An unknown hostname is refused (a hostile domain pointed at
 * this address), and so is a change asked for by any other site.
 */
const guard = createMiddleware().server(async ({ next, request }) => {
  const url = new URL(request.url)
  if (classifyHost(url.hostname, config().domain).kind === 'unknown') return refuse(421, 'This app does not answer to that name.')

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const from = request.headers.get('origin')
    const site = request.headers.get('sec-fetch-site')
    const ours = from === null || (URL.canParse(from) && new URL(from).host === url.host)
    if (!ours || (site !== null && site !== 'same-origin' && site !== 'none')) return refuse(403, 'Changes can only be made from the app itself.')
  }

  const result = await next()
  const { headers } = result.response
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('X-Frame-Options', 'SAMEORIGIN')
  headers.set('Referrer-Policy', 'same-origin')
  if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'private, no-store')
  return result
})

// Naming our own middleware turns off Start's built-in check on server functions, so it is named too.
const csrf = createCsrfMiddleware({ filter: (context) => context.handlerType === 'serverFn' })

export const startInstance = createStart(() => ({ requestMiddleware: [guard, csrf] }))
