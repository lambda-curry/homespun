// Starts the built app on empty data of its own and uses it as a browser and the CLI would. `npm run build` first.

import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { get, type IncomingHttpHeaders } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { promisify } from 'node:util'
import sharp from 'sharp'

const root = path.join(import.meta.dirname, '..')
const home = mkdtempSync(path.join(tmpdir(), 'homespun-smoke-'))
const run = promisify(execFile)
const port = await new Promise<number>((resolve) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number }
    probe.close(() => resolve(port))
  })
})
writeFileSync(path.join(home, 'config.json'), JSON.stringify({ name: 'Smoke', domain: 'home.example.com', port, timezone: 'UTC' }))
// As if this build had been deployed, so the CLI will work on its data.
symlinkSync(root, path.join(home, 'current'))
const env = { ...process.env, HOMESPUN_HOME: home }
const app = spawn(process.execPath, [path.join(root, 'server.mjs')], { env, stdio: ['ignore', 'inherit', 'inherit'] })

const at = `http://127.0.0.1:${port}`
/** `fetch` won't send another Host, so a page of a subdomain is asked for by hand. */
const page = (host: string, where = '/') =>
  new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
    get({ host: '127.0.0.1', port, path: where, headers: { host } }, (response) => {
      let body = ''
      response.setEncoding('utf8').on('data', (d: string) => (body += d)).on('end', () => resolve({ status: response.statusCode!, headers: response.headers, body }))
    }).on('error', reject)
  })
const cli = async (...args: string[]) => (JSON.parse((await run(path.join(root, 'bin/homespun'), [...args, '--json'], { env })).stdout) as { data: any }).data
const upload = (body: Buffer, name: string, headers = {}) => fetch(`${at}/api/media?name=${name}`, { method: 'POST', body: new Uint8Array(body), headers })
const works = (tool: string, args: string[]) => run(tool, args).then(() => true, () => false)

const checks: [string, () => Promise<unknown>][] = [
  [
    'the app, and nothing private kept by the browser',
    async () => {
      const { status, headers, body } = await page('home.example.com')
      assert.equal(status, 200)
      assert.match(body, /Smoke/)
      assert.equal(headers['cache-control'], 'private, no-store')
      const asset = /\/assets\/[^"]+\.css/.exec(body)![0]
      assert.match((await fetch(at + asset)).headers.get('cache-control')!, /immutable/)
      assert.equal(((await (await fetch(`${at}/manifest.webmanifest`)).json()) as { name: string }).name, 'Smoke')
      for (const file of ['/sw.js', '/offline.html']) assert.equal((await fetch(at + file)).status, 200, file)
      const { icons } = (await (await fetch(`${at}/manifest.webmanifest`)).json()) as { icons: { src: string; sizes: string }[] }
      const linked = [...body.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*href="([^"]+)"/g)].map(([, src]) => src!)
      assert.equal(linked.length, 3)
      for (const src of [...linked, '/icons/badge-96.png']) assert.ok((await sharp(await (await fetch(at + src)).arrayBuffer()).metadata()).width, src)
      for (const { src, sizes } of icons) {
        const { width, height } = await sharp(await (await fetch(at + src)).arrayBuffer()).metadata()
        assert.equal(`${width}x${height}`, sizes, src)
      }
    },
  ],
  [
    'each subdomain is its own page, and the gallery is on its own only',
    async () => {
      assert.match((await page('components.home.example.com')).body, /One main button on a page/)
      assert.match((await page('hello.home.example.com')).body, /A place to try an idea/)
      assert.equal((await page('nothing.home.example.com')).status, 404)
      assert.equal((await page('evil.example.org')).status, 421)
      for (const where of ['/components', '/~components', '/%7Ecomponents', '/~preview/hello']) {
        const { status, body } = await page('home.example.com', where)
        assert.notEqual(status, 200, where)
        assert.doesNotMatch(body, /One main button|A place to try/, where)
      }
    },
  ],
  [
    'other sites cannot change anything',
    async () => {
      const png = Buffer.from('x')
      assert.equal((await upload(png, 'a.png', { origin: 'https://evil.example.org' })).status, 403)
      assert.equal((await upload(png, 'a.png', { 'sec-fetch-site': 'cross-site' })).status, 403)
      assert.equal((await upload(png, 'a.png', { 'sec-fetch-site': 'same-site' })).status, 403)
      // The app's own page, as it arrives through Caddy: HTTPS outside, HTTP here. Refused as a bad file, not as a stranger.
      assert.equal((await upload(png, 'a.png', { origin: `https://127.0.0.1:${port}`, 'sec-fetch-site': 'same-origin' })).status, 415)
    },
  ],
  [
    'pictures and videos',
    async () => {
      const picture = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: 'teal' } }).jpeg().toBuffer()
      const added = (await (await upload(picture, 'sea.jpg')).json()) as { id: string; width: number }
      assert.equal(added.width, 2000)
      const small = await fetch(`${at}/media/${added.id}?w=480`)
      assert.equal(small.headers.get('content-type'), 'image/webp')
      assert.equal((await upload(Buffer.from('<svg onload="alert(1)">'), 'a.svg')).status, 415)

      const clip = path.join(home, 'clip.mp4')
      if (!(await works('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=10:duration=2', '-pix_fmt', 'yuv420p', clip]))) return console.log('  (no ffmpeg: video not tried)')
      const video = (await (await upload(readFileSync(clip), 'clip.mp4')).json()) as { id: string; durationMs: number; width: number }
      assert.deepEqual([video.width, video.durationMs], [640, 2000])
      const part = await fetch(`${at}/media/${video.id}`, { headers: { range: 'bytes=0-99' } })
      assert.deepEqual([part.status, part.headers.get('content-length')], [206, '100'])
      const poster = await sharp(await (await fetch(`${at}/media/${video.id}?w=480`)).arrayBuffer()).metadata()
      assert.deepEqual([poster.width, poster.format], [480, 'webp'])

      const heic = path.join(home, 'phone.heic')
      const jpeg = path.join(home, 'phone.jpg')
      writeFileSync(jpeg, picture)
      if (!(await works('sips', ['-s', 'format', 'heic', jpeg, '--out', heic]))) return console.log('  (no sips: HEIC not tried)')
      const phone = (await (await upload(readFileSync(heic), 'phone.heic')).json()) as { id: string; mime: string }
      assert.equal(phone.mime, 'image/heic')
      assert.equal((await fetch(`${at}/media/${phone.id}?w=480`)).headers.get('content-type'), 'image/webp')
    },
  ],
  [
    'the CLI and the running app share schedules',
    async () => {
      const soon = new Date(Date.now() + 1500).toISOString().slice(0, 23) + 'Z'
      await cli('tasks', 'schedule', 'notify', '--id', 'smoke', '--at', soon, '--input', '{"title":"Hello"}')
      for (let i = 0; i < 30; i++) {
        const [last] = await cli('tasks', 'history', 'smoke')
        if (last?.status === 'ok') return
        await pause(500)
      }
      assert.fail('The server never ran the schedule.')
    },
  ],
  [
    'a backup of the running app is whole',
    async () => {
      const { file, media } = await cli('backup')
      assert.ok(media >= 1)
      assert.equal((await cli('backup', 'verify', file)).media, media)
    },
  ],
]

let failed = 0
try {
  for (let i = 0; i < 50 && !(await fetch(`${at}/healthz`).then((r) => r.ok, () => false)); i++) await pause(200)
  for (const [name, check] of checks) {
    try {
      await check()
      console.log(`ok    ${name}`)
    } catch (error) {
      failed++
      console.log(`FAIL  ${name}\n${error instanceof Error ? error.stack : String(error)}`)
    }
  }
} finally {
  app.kill('SIGTERM')
  rmSync(home, { recursive: true, force: true })
}
process.exitCode = failed === 0 ? 0 : 1
