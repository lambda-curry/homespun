// Says who may open the app, when `allow` in the settings names people. Caddy asks before every request, giving the
// Tailscale address the visitor came from, and Tailscale itself says whose device that is. Anything unclear is a no.

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { BlockList, isIP } from 'node:net'
import { promisify } from 'node:util'
import { z } from 'zod'
import { readConfig } from './env.ts'

/** Never a page: `src/lib/hosts.ts` gives no way to a route that starts like this. */
export const GATE_PATH = '/~gate'
export const GATE_HEADER = 'X-Gate-Address'

const KEEP_MS = 30_000
const KEEP_FAILURE_MS = 3_000
const TIMEOUT_MS = 4_000

const WhoIs = z.object({
  Node: z.object({ Addresses: z.array(z.string()).min(1), Tags: z.array(z.string()).nullish() }),
  UserProfile: z.object({ LoginName: z.string() }),
})

// The command works the same on Linux and with every kind of Tailscale for Mac, whose sockets all differ.
const MAC_APP = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
async function tailscale(args: string[]): Promise<string> {
  const run = async (file: string, env = process.env) => (await promisify(execFile)(file, args, { env, timeout: TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024 })).stdout
  return run('tailscale').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' && existsSync(MAC_APP)) return run(MAC_APP, { ...process.env, TAILSCALE_BE_CLI: '1' })
    throw error
  })
}

/** The Tailscale account of the person whose device has this address. Null for a tagged device, which is nobody's. */
async function askTailscale(address: string): Promise<string | null> {
  const answer = WhoIs.safeParse(JSON.parse(await tailscale(['whois', '--json', address])))
  if (!answer.success) throw new Error('Tailscale answered in a form this app does not know.')
  const { Node, UserProfile } = answer.data
  const own = new BlockList()
  for (const one of Node.Addresses) {
    const ip = one.split('/')[0]!
    own.addAddress(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4')
  }
  if (!own.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4')) throw new Error('Tailscale answered about another address.')
  if ((Node.Tags ?? []).length > 0) return null
  if (UserProfile.LoginName === '') throw new Error('Tailscale gave no account name.')
  return UserProfile.LoginName.toLowerCase()
}

export type Verdict = { allowed: boolean; login: string | null; reason: string }
const known = new Map<string, { until: number; who: Promise<{ login: string | null; reason: string }> }>()

/** Whose device it is, asked at most once in a while for each address. */
function whoIs(address: string) {
  const had = known.get(address)
  if (had !== undefined && had.until > Date.now()) return had.who
  if (known.size >= 500) known.clear()
  const entry = {
    until: Date.now() + KEEP_MS,
    who: askTailscale(address).then(
      (login) => ({ login, reason: login === null ? 'a tagged device, which is nobody in particular' : '' }),
      (error: Error) => {
        entry.until = Date.now() + KEEP_FAILURE_MS
        return { login: null, reason: `Tailscale could not say whose it is (${error.message.split('\n')[0]!.slice(0, 200)})` }
      },
    ),
  }
  known.set(address, entry)
  // Written once each time, so the owner can see the exact account name of someone who was turned away.
  void entry.who.then(({ login, reason }) => {
    if (!isListed(login)) console.error(`gate: refused ${login ?? reason}`)
  })
  return entry.who
}
/** For tests. */
export const forgetWho = (): void => known.clear()

/** Read each time, so taking someone off the list works at once. Settings that can't be read let nobody in. */
function isListed(login: string | null): boolean {
  try {
    return login !== null && (readConfig().allow ?? []).includes(login)
  } catch {
    return false
  }
}

export async function mayEnter(address: string): Promise<Verdict> {
  if (isIP(address) === 0) return { allowed: false, login: null, reason: 'not an address' }
  const { login, reason } = await whoIs(address)
  const allowed = isListed(login)
  return { allowed, login, reason: allowed || login === null ? reason : 'not on the list' }
}

/** Caddy's question. Only its own word counts: it removes this header from what visitors send, and sets it itself. */
export async function gate(request: Request): Promise<Response> {
  const { allowed } = await mayEnter(request.headers.get(GATE_HEADER) ?? '').catch(() => ({ allowed: false }))
  return new Response(allowed ? null : 'This app is private. The Tailscale account of this device is not one it is shared with.', {
    status: allowed ? 204 : 403,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}
