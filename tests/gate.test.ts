import { home } from './home.ts'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, test } from 'node:test'
import { fakeTailscale, PEOPLE } from './tailnet.ts'

const settings = (more: object) => writeFileSync(path.join(home, 'config.json'), JSON.stringify({ name: 'Test', domain: 'home.example.com', httpsPort: 9443, timezone: 'UTC', ...more }))
settings({ allow: ['owner@example.com'] })
const bin = path.join(home, 'bin')
process.env.PATH = fakeTailscale(bin)
const { forgetWho, gate, GATE_HEADER, mayEnter } = await import('../src/server/gate.ts')
const { config, writeConfig } = await import('../src/server/env.ts')
const { caddyfile, placeCaddyfile, serveCommand } = await import('../src/cli/network.ts')

const ask = async (address?: string) => (await gate(new Request('http://127.0.0.1/~gate', { headers: address === undefined ? {} : { [GATE_HEADER]: address } }))).status
const calls = () => (existsSync(path.join(bin, 'calls')) ? readFileSync(path.join(bin, 'calls'), 'utf8').trim().split('\n') : [])

beforeEach(() => {
  settings({ allow: ['owner@example.com'] })
  forgetWho()
  rmSync(path.join(bin, 'calls'), { force: true })
})

test('only people on the list come in, from devices that are their own', async () => {
  for (const who of ['owner', 'owner6'] as const) assert.equal(await ask(PEOPLE[who]), 204, who)
  for (const who of ['stranger', 'tagged', 'taggedOwner', 'nameless', 'unknown'] as const) assert.equal(await ask(PEOPLE[who]), 403, who)
})

test('an answer that is missing, garbled, late or about someone else is a no', async () => {
  for (const who of ['mixedUp', 'garbled', 'silent'] as const) assert.equal(await ask(PEOPLE[who]), 403, who)
  forgetWho()
  const PATH = process.env.PATH
  process.env.PATH = '/nowhere'
  // On a Mac with the Tailscale app the real one is asked instead, and it knows no such address.
  assert.equal(await ask('192.0.2.1'), 403)
  process.env.PATH = PATH
})

test('only one plain address is ever passed on', async () => {
  for (const odd of [undefined, '', 'localhost', '--socket=/tmp/x', '100.64.0.1/32', '100.64.0.1:443', `${PEOPLE.owner}, ${PEOPLE.owner}`]) assert.equal(await ask(odd), 403, odd)
  assert.deepEqual(calls(), [])
})

test('Tailscale is asked once for many requests, and the list is read for each', async () => {
  assert.deepEqual(await Promise.all([1, 2, 3].map(() => ask(PEOPLE.owner))), [204, 204, 204])
  assert.equal(calls().length, 1)
  settings({ allow: ['someone.else@example.com'] })
  assert.equal(await ask(PEOPLE.owner), 403)
  assert.equal((await mayEnter(PEOPLE.owner)).reason, 'not on the list')
  settings({})
  assert.equal(await ask(PEOPLE.owner), 403, 'no list')
  writeFileSync(path.join(home, 'config.json'), '{ half')
  assert.equal(await ask(PEOPLE.owner), 403, 'settings that cannot be read')
})

test('Caddy is told to ask the gate, and Tailscale to say who is calling', () => {
  assert.deepEqual(config().allow, ['owner@example.com'])
  const text = caddyfile('cloudflare')
  assert.ok(text.indexOf('proxy_protocol') < text.indexOf('\t\t\ttls\n') && /fallback_policy require/.test(text))
  assert.doesNotMatch(text, /^\s*allow /m)
  const order = ['request_header -X-Gate-Address', 'request_header -Tailscale-*', 'forward_auth', 'reverse_proxy'].map((part) => text.indexOf(part))
  assert.deepEqual(order, [...order].sort((a, b) => a - b))
  assert.equal(text.match(/reverse_proxy/g)!.length, 1)
  assert.equal(serveCommand(), 'tailscale serve --bg --tcp=9443 --proxy-protocol=2 tcp://127.0.0.1:9443')
})

test('a Caddyfile that is not ours is never written over, and a refused one replaces nothing', async () => {
  const file = path.join(home, 'Caddyfile')
  const [yes, no] = ['yes', 'no'].map((name) => path.join(bin, name)) as [string, string]
  writeFileSync(yes, '#!/bin/sh\nexit 0\n')
  writeFileSync(no, '#!/bin/sh\necho bad config >&2\nexit 1\n')
  for (const caddy of [yes, no]) chmodSync(caddy, 0o755)

  for (const theirs of ['# my own gate\n', '']) {
    writeFileSync(file, theirs)
    await assert.rejects(placeCaddyfile(yes, 'cloudflare'), /left alone/)
    await assert.rejects(placeCaddyfile(yes, 'cloudflare', { everyone: true }), /left alone/)
    await placeCaddyfile(yes, 'cloudflare', { keep: true })
    await assert.rejects(placeCaddyfile(no, 'cloudflare', { keep: true }), /does not accept/)
    assert.equal(readFileSync(file, 'utf8'), theirs)
  }

  rmSync(file)
  await assert.rejects(placeCaddyfile(no, 'cloudflare'), /bad config/)
  assert.equal(existsSync(file), false)
  await placeCaddyfile(yes, 'cloudflare')
  const ours = readFileSync(file, 'utf8')
  assert.match(ours, /forward_auth/)
  await placeCaddyfile(yes, 'cloudflare')
  assert.equal(readFileSync(file, 'utf8'), ours)
  await assert.rejects(placeCaddyfile(no, 'other'), /Nothing was changed/)
  assert.equal(readFileSync(file, 'utf8'), ours)

  writeFileSync(file, ours.replace('encode zstd gzip', 'encode gzip'))
  await assert.rejects(placeCaddyfile(yes, 'cloudflare'), /left alone/)

  // The list taken away: the gate must not go with it unless that is asked for.
  writeFileSync(file, ours)
  config().allow = null
  await assert.rejects(placeCaddyfile(yes, 'cloudflare'), /--everyone/)
  assert.equal(readFileSync(file, 'utf8'), ours)
  await placeCaddyfile(yes, 'cloudflare', { everyone: true })
  assert.doesNotMatch(readFileSync(file, 'utf8'), /forward_auth/)
  config().allow = ['owner@example.com']
})

test('writing settings keeps the ones this version does not know', () => {
  settings({ allow: ['owner@example.com'], fromALaterVersion: ['x'] })
  writeConfig({ ...config(), name: 'Renamed' })
  const kept = JSON.parse(readFileSync(path.join(home, 'config.json'), 'utf8')) as Record<string, unknown>
  assert.deepEqual([kept.name, kept.fromALaterVersion, kept.allow], ['Renamed', ['x'], ['owner@example.com']])
})
