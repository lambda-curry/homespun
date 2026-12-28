// The built app, on this computer only. Caddy is what other devices talk to.

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from 'srvx'
import { staticMiddleware } from 'srvx/static'

const root = path.dirname(fileURLToPath(import.meta.url))
process.env.NODE_ENV ??= 'production'
process.env.HOMESPUN_ROOT = root
if (!process.env.HOMESPUN_HOME) {
  console.error('HOMESPUN_HOME is not set. To try a build by hand: HOMESPUN_HOME=.dev npm start')
  process.exit(1)
}

const { default: app, port, startBackground } = await import('./dist/server/server.js')
const files = staticMiddleware({ dir: path.join(root, 'dist/client') })

/** Built files carry a hash in their name, so a browser may keep them. Any other file is asked about each time. */
async function clientFiles(request, next) {
  let passed = false
  const response = await files(request, () => {
    passed = true
    return next()
  })
  if (passed || !(response.ok || response.status === 304)) return response
  const hashed = new URL(request.url).pathname.startsWith('/assets/')
  response.headers.set('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache')
  response.headers.set('X-Content-Type-Options', 'nosniff')
  return response
}

const server = serve({
  hostname: '127.0.0.1',
  port: Number(process.env.PORT ?? port()),
  gracefulShutdown: false,
  silent: true,
  middleware: [clientFiles],
  fetch: app.fetch,
  error: (error) => {
    console.error(error)
    return new Response('Something went wrong.', { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
  },
})

// Opening the database here means a bad migration stops the start, where a deploy will see it.
const stop = startBackground()
await server.ready()
console.log(`${new Date().toISOString()} listening on ${server.url}`)

let stopping = false
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    if (stopping) return
    stopping = true
    // Requests in progress get two seconds; a long download doesn't hold up a deploy.
    await Promise.race([server.close(), new Promise((done) => setTimeout(done, 2_000))])
    stop()
    process.exit(0)
  })
}
