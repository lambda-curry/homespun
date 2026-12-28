// Tries the gate with a real Caddy in front of the built app: who gets in, and every way round it we know of. It uses
// ports, data and a stand-in Tailscale of its own, so it changes nothing on this computer. `npm run build` first.
//   npm run gate-check -- /path/to/caddy

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createHttp, request } from 'node:http'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { connect as connectTls } from 'node:tls'
import { fakeTailscale, PEOPLE } from '../tests/tailnet.ts'

const caddy = process.argv[2]
if (caddy === undefined) throw new Error('Give the path of a Caddy built with your DNS provider.')
const root = path.join(import.meta.dirname, '..')
const home = mkdtempSync(path.join(tmpdir(), 'homespun-gate-'))
const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => resolve(port))
    })
  })
const [port, httpsPort] = [await freePort(), await freePort()]
const settings = (allow: string[] | null) => writeFileSync(path.join(home, 'config.json'), JSON.stringify({ name: 'Gate', domain: 'home.example.com', port, httpsPort, allow, timezone: 'UTC' }))
settings(['owner@example.com'])
Object.assign(process.env, { HOMESPUN_HOME: home, HOMESPUN_ROOT: root, PATH: fakeTailscale(path.join(home, 'bin')), XDG_DATA_HOME: path.join(home, 'xdg'), XDG_CONFIG_HOME: path.join(home, 'xdg') })
const { caddyfile, placeCaddyfile } = await import('../src/cli/network.ts')

type Ask = { host?: string; path?: string; method?: string; headers?: Record<string, string>; /** The PROXY header to send first, as Tailscale does; null for none. */ from: string | null }
const v2 = (source: string): Buffer => {
  const head = Buffer.from('0d0a0d0a000d0a515549540a2111000c', 'hex')
  const ports = Buffer.alloc(4)
  ports.writeUInt16BE(50_000, 0)
  ports.writeUInt16BE(httpsPort, 2)
  return Buffer.concat([head, Buffer.from(source.split('.').map(Number)), Buffer.from([100, 64, 0, 100]), ports])
}
/** The status, or 0 when the connection was refused before any answer. */
const ask = ({ host = 'home.example.com', path: where = '/healthz', method = 'GET', headers = {}, from }: Ask): Promise<number> =>
  new Promise((resolve) => {
    const socket = connect(httpsPort, '127.0.0.1')
    const over = () => (socket.destroy(), resolve(0))
    socket.on('error', over).setTimeout(9_000, over)
    if (from !== null) socket.write(v2(from))
    const tls = connectTls({ socket, servername: host, rejectUnauthorized: false }, () => {
      request({ createConnection: () => tls, method, path: where, headers: { host: `${host}:${httpsPort}`, connection: 'close', ...headers } }, (response) => {
        response.resume()
        resolve(response.statusCode!)
      })
        .on('error', over)
        .end()
    }).on('error', over)
  })

const children: ReturnType<typeof spawn>[] = []
const start = (file: string, args: string[]) => {
  const child = spawn(file, args, { stdio: ['ignore', 'ignore', 'pipe'] })
  let errors = ''
  child.stderr.on('data', (data) => (errors += String(data)))
  children.push(child)
  return { child, errors: () => errors.slice(-1500) }
}

let failed = 0
const expect = async (name: string, wanted: number, given: Ask) => {
  const got = await ask(given)
  if (got !== wanted) failed++
  console.log(`${got === wanted ? 'ok  ' : 'FAIL'}  ${String(got).padEnd(3)}  ${name}${got === wanted ? '' : ` (wanted ${wanted})`}`)
}

try {
  writeFileSync(path.join(home, 'dns-token'), 'not-a-real-token-not-a-real-token-000000')
  await placeCaddyfile(caddy, 'cloudflare')
  console.log('ok        the real settings, as this Caddy reads them')

  // The same file, but for a certificate made here instead of through DNS.
  const local = path.join(home, 'Caddyfile.local')
  const text = caddyfile('cloudflare').replace(/tls \{\n\t\tdns [^]*?\n\t\}/, 'tls internal').replace('admin off', 'admin off\n\tskip_install_trust')
  assert.ok(text.includes('tls internal') && text.includes('forward_auth'))
  writeFileSync(local, text)
  const app = start(process.execPath, [path.join(root, 'server.mjs')])
  const proxy = start(caddy, ['run', '--config', local, '--adapter', 'caddyfile'])
  for (let i = 0; i < 40 && (await ask({ from: PEOPLE.owner })) !== 200; i++) await pause(250)

  const owner = { from: PEOPLE.owner }
  await expect('a person on the list', 200, owner)
  await expect('… at the gallery', 200, { ...owner, host: 'components.home.example.com', path: '/' })
  await expect('… at a preview', 200, { ...owner, host: 'hello.home.example.com', path: '/' })
  for (const who of ['stranger', 'tagged', 'taggedOwner', 'mixedUp', 'garbled', 'silent', 'nameless', 'unknown'] as const) await expect(who, 403, { from: PEOPLE[who] })
  for (const host of ['components', 'hello', 'nothing']) await expect(`stranger at ${host}.`, 403, { from: PEOPLE.stranger, host: `${host}.home.example.com`, path: '/' })
  for (const where of ['/', '/sw.js', '/manifest.webmanifest', '/media/x', '/~gate', '/%7Egate']) await expect(`stranger at ${where}`, 403, { from: PEOPLE.stranger, path: where })
  await expect('stranger, sending something', 403, { from: PEOPLE.stranger, path: '/api/media?name=a.png', method: 'POST' })

  const forged = { 'X-Gate-Address': PEOPLE.owner, 'Tailscale-User-Login': 'owner@example.com', 'X-Forwarded-For': PEOPLE.owner, 'X-Real-IP': PEOPLE.owner, Forwarded: `for=${PEOPLE.owner}` }
  await expect('stranger, with forged headers', 403, { from: PEOPLE.stranger, headers: forged })
  await expect('stranger, asking to have them passed on', 403, { from: PEOPLE.stranger, headers: { ...forged, Connection: 'close, X-Gate-Address' } })
  await expect('nobody named: no PROXY header', 0, { from: null })
  await expect('nobody named, with forged headers', 0, { from: null, headers: forged })
  await expect('this computer itself, as named by nobody', 403, { from: '127.0.0.1' })

  settings(['someone.else@example.com'])
  await expect('the person, just taken off the list', 403, owner)
  settings(null)
  await expect('… with no list at all', 403, owner)
  settings(['owner@example.com'])
  await expect('… and put back', 200, owner)
  app.child.kill('SIGKILL')
  await pause(300)
  await expect('the person, while the app is down', 502, owner)
  // A version from before the gate redirects a question it doesn't know, and would serve any page that got through.
  const older = createHttp((asked, response) => response.writeHead(asked.url === '/~gate' ? 307 : 200, { location: '/' }).end()).listen(port, '127.0.0.1')
  await pause(200)
  await expect('the person, on a version without a gate', 307, owner)
  await expect('stranger, on a version without a gate', 307, { from: PEOPLE.stranger })
  older.close()
  if (failed > 0) console.log(`\nCaddy:\n${proxy.errors()}\nApp:\n${app.errors()}`)
} finally {
  for (const child of children) child.kill('SIGKILL')
  await pause(200)
  rmSync(home, { recursive: true, force: true })
}
console.log(failed === 0 ? '\nThe gate holds.' : `\n${failed} FAILED. Do not use it.`)
process.exitCode = failed === 0 ? 0 : 1
