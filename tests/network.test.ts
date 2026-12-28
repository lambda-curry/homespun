import { home } from './home.ts'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { Config, origin } from '../src/server/env.ts'

// Read once by the modules below, so it is set before they are used.
writeFileSync(path.join(home, 'config.json'), JSON.stringify({ name: 'Test', domain: 'home.example.com', httpsPort: 9443, timezone: 'UTC', fromALaterVersion: true }))
const { caddyfile, readServing, serveCommand } = await import('../src/cli/network.ts')
const { deepLink } = await import('../src/server/push.ts')

const NODE = 'mac.example.ts.net'
/** A computer with a public site on 443 and private ones beside it, in the shape Tailscale prints. */
const busy = {
  TCP: { 443: { HTTPS: true }, 8444: { HTTPS: true } },
  Web: { [`${NODE}:443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } }, [`${NODE}:8444`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:3773' } } } },
  AllowFunnel: { [`${NODE}:443`]: true },
}

test('an app on a port of its own has that port everywhere', () => {
  assert.equal(origin(), 'https://home.example.com:9443')
  assert.equal(origin('garden'), 'https://garden.home.example.com:9443')
  assert.equal(deepLink('/notes/1'), 'https://home.example.com:9443/notes/1')
  assert.equal(serveCommand(), 'tailscale serve --bg --tcp=9443 tcp://127.0.0.1:9443')
  assert.match(caddyfile('cloudflare'), /default_bind 127\.0\.0\.1\n\thttps_port 9443\n/)
  assert.match(caddyfile('cloudflare'), /\nhome\.example\.com, \*\.home\.example\.com \{/)
  for (const open of [8443, 10_000, 80]) assert.equal(Config.safeParse({ httpsPort: open }).success, false, String(open))
  assert.equal(Config.parse({}).httpsPort, 443)
})

test('a port that serves something else is never offered', () => {
  assert.equal(readServing(busy, 443, [8443, 4170]).taken, true)
  assert.equal(readServing({ Foreground: { a: { TCP: { 443: {} } } } }, 443, [8443, 4170]).taken, true)
  assert.equal(readServing({ TCP: { 443: { TCPForward: '127.0.0.1:9000' } } }, 443, [8443, 4170]).taken, true)
  assert.deepEqual([readServing(busy, 9443, [9443, 4170]).taken, readServing({}, 443, [8443, 4170]).taken], [false, false])
  const ours = readServing({ TCP: { ...busy.TCP, 9443: { TCPForward: '127.0.0.1:9443' } } }, 9443, [9443, 4170])
  assert.deepEqual([ours.taken, ours.forward], [false, '127.0.0.1:9443'])
})

test('public things beside the app are fine; public ways into it are not', () => {
  const beside = readServing(busy, 9443, [9443, 4170])
  assert.deepEqual([beside.exposed, beside.publicElsewhere], [[], [`${NODE}:443`]])
  const straight = { ...busy, Web: { [`${NODE}:443`]: { Handlers: { '/x': { Proxy: 'http://127.0.0.1:4170/' } } } } }
  assert.deepEqual(readServing(straight, 9443, [9443, 4170]).exposed, [`${NODE}:443`])
  assert.deepEqual(readServing({ TCP: { 10000: { TCPForward: '127.0.0.1:9443' } }, AllowFunnel: { [`${NODE}:10000`]: true } }, 9443, [9443, 4170]).exposed, [`${NODE}:10000`])
  assert.deepEqual(readServing(busy, 443, [8443, 4170]).exposed, [`${NODE}:443`])
})
