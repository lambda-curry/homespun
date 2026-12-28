// A stand-in for the `tailscale` command, put first on the PATH. It answers from a file, in the shape the real one uses.

import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export const PEOPLE = {
  owner: '100.64.0.1',
  owner6: 'fd7a:115c:a1e0::1',
  stranger: '100.64.0.2',
  tagged: '100.64.0.3',
  taggedOwner: '100.64.0.4',
  mixedUp: '100.64.0.5',
  garbled: '100.64.0.6',
  silent: '100.64.0.7',
  nameless: '100.64.0.8',
  unknown: '100.64.0.9',
} as const

const device = (address: string, login: string, tags?: string[]) => JSON.stringify({ Node: { Addresses: [`${address}/32`], Tags: tags }, UserProfile: { LoginName: login } })
const ANSWERS: Record<string, string> = {
  [PEOPLE.owner]: device(PEOPLE.owner, 'Owner@Example.com'),
  [PEOPLE.owner6]: JSON.stringify({ Node: { Addresses: [`${PEOPLE.owner}/32`, `${PEOPLE.owner6}/128`] }, UserProfile: { LoginName: 'owner@example.com' } }),
  [PEOPLE.stranger]: device(PEOPLE.stranger, 'owner@example.com.evil.org'),
  [PEOPLE.tagged]: device(PEOPLE.tagged, 'tagged-devices', ['tag:server']),
  [PEOPLE.taggedOwner]: device(PEOPLE.taggedOwner, 'owner@example.com', ['tag:server']),
  [PEOPLE.mixedUp]: device('100.64.0.1', 'owner@example.com'),
  [PEOPLE.garbled]: '{"UserProfile":{"LoginName":"owner@example.com"}}',
  [PEOPLE.nameless]: device(PEOPLE.nameless, ''),
}

/** Makes the command in `dir` and returns the PATH to use. Every call is noted in `dir/calls`. */
export function fakeTailscale(dir: string): string {
  mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'tailscale')
  writeFileSync(
    file,
    `#!${process.execPath}
const [command, json, address] = process.argv.slice(2)
require('node:fs').appendFileSync(${JSON.stringify(path.join(dir, 'calls'))}, process.argv.slice(2).join(' ') + '\\n')
const answer = ${JSON.stringify(ANSWERS)}[address]
if (address === ${JSON.stringify(PEOPLE.silent)}) setInterval(() => {}, 1000)
else if (command !== 'whois' || json !== '--json' || answer === undefined) { console.error('peer not found'); process.exitCode = 1 }
else console.log(answer)
`,
  )
  writeFileSync(path.join(dir, 'package.json'), '{"type":"commonjs"}')
  chmodSync(file, 0o755)
  return `${dir}${path.delimiter}${process.env.PATH}`
}
