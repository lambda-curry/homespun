// Import this first: it gives the test file a data folder of its own, before any module reads where data lives.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after } from 'node:test'

export const home = mkdtempSync(path.join(tmpdir(), 'homespun-test-'))
process.env.HOMESPUN_HOME = home
process.env.HOMESPUN_ROOT = path.join(import.meta.dirname, '..')
writeFileSync(path.join(home, 'config.json'), JSON.stringify({ name: 'Test', domain: 'home.example.com', timezone: 'America/New_York' }))
after(() => rmSync(home, { recursive: true, force: true }))
