// Notifications to the owner's own devices. `notify` is the one call the rest of the app needs.

import { createHash } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { eq } from 'drizzle-orm'
import { encrypt, generateVAPIDKeys, getVapidHeaders } from 'web-push'
import { db } from './db/index.ts'
import { pushSubscriptions, settings } from './db/schema.ts'
import { config, origin } from './env.ts'

export type Notice = {
  title: string
  body?: string
  /** The page a tap opens: a path inside the app. */
  path?: string
  /** A later notice with the same tag replaces the earlier one. */
  tag?: string
}
export type Sent = { sent: number; removed: number; failed: number }
type Vapid = { publicKey: string; privateKey: string }
type Subscription = typeof pushSubscriptions.$inferSelect

const HOSTS = new Set(['fcm.googleapis.com', 'updates.push.services.mozilla.com'])
const HOSTS_UNDER = ['.push.apple.com', '.notify.windows.com', '.push.services.mozilla.com']

/** Only browsers' own push services. Otherwise a subscription could make this server post to any address it can reach. */
export function isPushService(endpoint: string): boolean {
  if (!URL.canParse(endpoint)) return false
  const { protocol, hostname, port, username, password } = new URL(endpoint)
  if (protocol !== 'https:' || port !== '' || username !== '' || password !== '') return false
  return HOSTS.has(hostname) || HOSTS_UNDER.some((end) => hostname.endsWith(end))
}

/** Made once and kept with the data: every device is subscribed to this exact pair. */
function vapid(): Vapid {
  const read = () => db().select().from(settings).where(eq(settings.key, 'vapid')).get()?.value as Vapid | undefined
  const kept = read()
  if (kept !== undefined) return kept
  db().insert(settings).values({ key: 'vapid', value: generateVAPIDKeys() }).onConflictDoNothing().run()
  return read()!
}

export const pushPublicKey = (): string => vapid().publicKey

export const listDevices = (): Subscription[] => db().select().from(pushSubscriptions).all()

export function saveDevice(given: { endpoint: string; p256dh: string; auth: string; label: string }): void {
  if (!isPushService(given.endpoint)) throw new Error('That is not the address of a known push service.')
  // Sealing a test message finds unusable keys now rather than at the first real notice.
  encrypt(given.p256dh, given.auth, 'test', 'aes128gcm')
  const { endpoint, ...rest } = given
  const id = createHash('sha256').update(endpoint).digest('hex').slice(0, 12)
  db().insert(pushSubscriptions).values({ id, endpoint, ...rest }).onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: rest }).run()
}

export function removeDevice(endpoint: string): void {
  db().delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint)).run()
}

/** A path inside the app, as the full address a notification needs. Anything that would leave the app is refused. */
export function deepLink(path = '/'): string {
  const url = new URL(path, origin())
  if (!path.startsWith('/') || url.origin !== new URL(origin()).origin) throw new Error(`Not a path inside the app: ${path}`)
  return url.href
}

const contact = (): string => config().pushContact ?? (config().domain === null ? 'mailto:owner@example.com' : origin())

async function deliver(device: Subscription, payload: string): Promise<keyof Sent> {
  if (!isPushService(device.endpoint)) return 'failed'
  const url = new URL(device.endpoint)
  const { publicKey, privateKey } = vapid()
  for (let last = false; ; last = true) {
    try {
      const { Authorization } = getVapidHeaders(url.origin, contact(), publicKey, privateKey, 'aes128gcm')
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization,
          TTL: '86400',
          Urgency: 'high',
          'Content-Encoding': 'aes128gcm',
          // Safari shows this kind of message itself; other browsers hand it to public/sw.js.
          'Content-Type': 'application/notification+json',
        },
        body: new Uint8Array(encrypt(device.p256dh, device.auth, payload, 'aes128gcm').cipherText),
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      })
      const said = await response.text().catch(() => '')
      if (response.ok) {
        db().update(pushSubscriptions).set({ lastSentAt: new Date() }).where(eq(pushSubscriptions.id, device.id)).run()
        return 'sent'
      }
      if (response.status === 404 || response.status === 410) {
        removeDevice(device.endpoint)
        return 'removed'
      }
      if (last || (response.status !== 429 && response.status < 500)) {
        console.error(`push: ${url.host} answered ${response.status} ${said.slice(0, 160)}`)
        return 'failed'
      }
    } catch (error) {
      // After a timeout the message may have arrived, so only a failed connection is tried again.
      if (last || !(error instanceof TypeError)) {
        console.error(`push: ${url.host}: ${error instanceof Error ? error.message : String(error)}`)
        return 'failed'
      }
    }
    await pause(2_000)
  }
}

/** Sends to every enrolled device, or to one. */
export async function notify(notice: Notice, options: { endpoint?: string } = {}): Promise<Sent> {
  const devices = listDevices().filter((d) => options.endpoint === undefined || d.endpoint === options.endpoint)
  const payload = JSON.stringify({
    web_push: 8030,
    notification: { title: notice.title, body: notice.body ?? '', navigate: deepLink(notice.path), ...(notice.tag === undefined ? {} : { tag: notice.tag }) },
  })
  const total: Sent = { sent: 0, removed: 0, failed: 0 }
  for (const outcome of await Promise.all(devices.map((d) => deliver(d, payload)))) total[outcome] += 1
  return total
}
