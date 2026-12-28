import { home } from './home.ts'
import assert from 'node:assert/strict'
import { createECDH, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import sharp from 'sharp'
import { createBackup, listBackups, restoreBackup, verifyBackup } from '../src/server/backup.ts'
import { db } from '../src/server/db/index.ts'
import { addMedia, listMedia, mediaResponse, originalPath, parseRange, removeMedia } from '../src/server/media.ts'
import { deepLink, isPushService, listDevices, notify, pushPublicKey, saveDevice } from '../src/server/push.ts'
import { indexForSearch, removeFromSearch, search } from '../src/server/search.ts'

const picture = () => sharp({ create: { width: 1200, height: 600, channels: 3, background: '#34479a' } }).jpeg().withMetadata({ orientation: 6 }).toBuffer()

test('search takes anything a person types', () => {
  indexForSearch({ kind: 'note', ref: '1', title: 'Tomato soup', body: 'Roast the tomatoes first', path: '/notes/1' })
  indexForSearch({ kind: 'note', ref: '2', title: 'Garden', body: 'Plant tomatoes in May; crème fraîche', path: '/notes/2' })
  indexForSearch({ kind: 'note', ref: '2', title: 'Garden plan', body: 'Plant tomatoes in May; crème fraîche', path: '/notes/2' })
  assert.deepEqual(search('tomato').map((h) => h.ref), ['1', '2'])
  assert.deepEqual(search('gard pla').map((h) => h.ref), [])
  assert.deepEqual(search('garden pla').map((h) => h.ref), ['2'])
  assert.deepEqual(search('creme').map((h) => h.ref), ['2'])
  for (const odd of ['"', 'a"b*', 'AND OR NOT', 'title:x', '(((', '', '   ', "'; drop table media; --"]) assert.ok(Array.isArray(search(odd)), odd)
  removeFromSearch('note', '1')
  assert.deepEqual(search('soup'), [])
})

test('byte ranges', () => {
  assert.equal(parseRange(null, 100), 'all')
  assert.deepEqual(parseRange('bytes=0-9', 100), { start: 0, end: 9 })
  assert.deepEqual(parseRange('bytes=90-', 100), { start: 90, end: 99 })
  assert.deepEqual(parseRange('bytes=-10', 100), { start: 90, end: 99 })
  assert.deepEqual(parseRange('bytes=-500', 100), { start: 0, end: 99 })
  assert.deepEqual(parseRange('bytes=50-500', 100), { start: 50, end: 99 })
  assert.equal(parseRange('bytes=100-', 100), 'unsatisfiable')
  assert.equal(parseRange('bytes=-0', 100), 'unsatisfiable')
  for (const odd of ['bytes=9-0', 'bytes=0-1,3-4', 'lines=1-2', 'bytes=-']) assert.equal(parseRange(odd, 100), 'all', odd)
})

test('a picture keeps its original and is served small, upright and in part', async () => {
  const bytes = await picture()
  const item = await addMedia('../../beach.jpg', Readable.from([bytes]))
  assert.deepEqual([item.name, item.mime, item.width, item.height], ['beach.jpg', 'image/jpeg', 600, 1200])
  assert.deepEqual(await readFile(originalPath(item)), bytes)

  const small = await mediaResponse(new Request(`http://x/media/${item.id}?w=100`), item.id)
  const { width, height, format } = await sharp(await small.arrayBuffer()).metadata()
  assert.deepEqual([width, height, format], [160, 320, 'webp'])

  const part = await mediaResponse(new Request('http://x', { headers: { range: 'bytes=2-5' } }), item.id)
  assert.equal(part.status, 206)
  assert.equal(part.headers.get('content-range'), `bytes 2-5/${bytes.length}`)
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), bytes.subarray(2, 6))

  await assert.rejects(addMedia('page.jpg', Readable.from([Buffer.from('<html><script>alert(1)</script>')])), /Only pictures/)
  assert.equal(await removeMedia(item.id), true)
  assert.equal(existsSync(originalPath(item)), false)
})

test('a backup comes back whole, and restoring can be undone', async () => {
  const kept = await addMedia('kept.jpg', Readable.from([await picture()]))
  indexForSearch({ kind: 'note', ref: 'b', title: 'Before', path: '/b' })
  const key = pushPublicKey()
  const { file, media } = await createBackup()
  assert.equal(media, 1)
  assert.equal((await stat(file)).mode & 0o777, 0o600)

  await removeMedia(kept.id)
  const later = await addMedia('later.jpg', Readable.from([await picture()]))
  removeFromSearch('note', 'b')
  const { replaced } = await restoreBackup(file)
  assert.deepEqual(listMedia().map((m) => m.id), [kept.id])
  assert.ok(existsSync(originalPath(kept)) && !existsSync(originalPath(later)))
  assert.equal(search('before').length, 1)
  assert.equal(pushPublicKey(), key)

  await restoreBackup(replaced)
  assert.deepEqual(listMedia().map((m) => m.id), [later.id])
  const listed = await listBackups()
  assert.ok(listed.some((b) => b.file === file && b.bytes > 0 && b.at.startsWith('20')))
})

test('data from a newer version is refused, unless this version is already running on it', async () => {
  const newer = path.join(home, 'newer.tar')
  const { file: older } = await createBackup(path.join(home, 'older.tar'))
  const mark = () => db().run("insert into __drizzle_migrations (hash, created_at) values ('later', 9999999999999)")
  mark()
  await createBackup(newer)
  await restoreBackup(newer)
  await restoreBackup(older)
  await assert.rejects(restoreBackup(newer), /newer version/)
})

test('a damaged backup is refused and changes nothing', async () => {
  const { file } = await createBackup(path.join(home, 'good.tar'))
  const before = listMedia().length
  const cut = path.join(home, 'cut.tar')
  await writeFile(cut, (await readFile(file)).subarray(0, 40_000))
  await assert.rejects(verifyBackup(cut))
  await assert.rejects(restoreBackup(cut))
  assert.equal(listMedia().length, before)
})

test('notifications go only to push services, and links only into the app', async (t) => {
  for (const ok of ['https://fcm.googleapis.com/fcm/send/a', 'https://web.push.apple.com/a', 'https://updates.push.services.mozilla.com/a']) assert.ok(isPushService(ok), ok)
  for (const no of ['http://fcm.googleapis.com/a', 'https://127.0.0.1/a', 'https://fcm.googleapis.com.evil.com/', 'https://push.apple.com:8443/', 'https://evilpush.apple.com.co/', 'x']) assert.ok(!isPushService(no), no)
  assert.equal(deepLink('/notes/1?x=2'), 'https://home.example.com/notes/1?x=2')
  for (const no of ['//evil.com', 'https://evil.com', '/\\evil.com', 'notes']) assert.throws(() => deepLink(no), no)

  const receiver = createECDH('prime256v1')
  receiver.generateKeys()
  const auth = randomBytes(16)
  const device = (name: string) => ({ endpoint: `https://web.push.apple.com/${name}`, p256dh: receiver.getPublicKey('base64url'), auth: auth.toString('base64url'), label: name })
  saveDevice(device('here'))
  saveDevice(device('gone'))
  assert.throws(() => saveDevice({ ...device('bad'), p256dh: 'x' }))
  const requests: { url: string; init: RequestInit }[] = []
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    requests.push({ url: String(url), init })
    return new Response('', { status: String(url).endsWith('gone') ? 410 : 201 })
  })
  assert.deepEqual(await notify({ title: 'Hi', path: '/notes/1' }), { sent: 1, removed: 1, failed: 0 })
  assert.deepEqual(listDevices().map((d) => d.label), ['here'])

  // Opened the way a browser would, with the receiver's own key.
  const ece = (await import('http_ece' as string)).default as { decrypt: (body: Buffer, how: object) => Buffer }
  const sent = requests.find((r) => r.url.endsWith('here'))!
  const opened = JSON.parse(ece.decrypt(Buffer.from(sent.init.body as Uint8Array), { version: 'aes128gcm', privateKey: receiver, authSecret: auth.toString('base64url') }).toString()) as { web_push: number; notification: object }
  assert.deepEqual(opened, { web_push: 8030, notification: { title: 'Hi', body: '', navigate: 'https://home.example.com/notes/1' } })
  assert.match((sent.init.headers as Record<string, string>).Authorization!, /^vapid t=.+, ?k=.+/)
  assert.ok(db())
})
