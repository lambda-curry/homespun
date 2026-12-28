// The browser's side of notifications.

import { useCallback, useEffect, useState } from 'react'
import { pushSetup, subscribeDevice, unsubscribeDevice } from '#/functions/push.ts'

export type PushState =
  /** Not known yet, or being changed. */
  | 'checking'
  /** On an iPhone or iPad, only an app on the home screen may ask. */
  | 'install-first'
  | 'unsupported'
  | 'blocked'
  | 'off'
  | 'on'

export async function registerWorker(): Promise<void> {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return
  await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
}

function deviceLabel(): string {
  const ua = navigator.userAgent
  const device = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Device'
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'app'
  return `${device}, ${browser}`
}

async function save(subscription: PushSubscription): Promise<void> {
  const { endpoint, keys } = subscription.toJSON()
  await subscribeDevice({ data: { endpoint: endpoint!, p256dh: keys!.p256dh!, auth: keys!.auth!, label: deviceLabel() } })
}

async function current(): Promise<PushSubscription | null> {
  const worker = await navigator.serviceWorker.getRegistration()
  return (await worker?.pushManager.getSubscription()) ?? null
}

/** The worker, once it can receive messages. It says why if it can't be, where `ready` alone would wait for ever. */
async function readyWorker(): Promise<ServiceWorkerRegistration> {
  await registerWorker()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('This device did not finish setting up the app. Reload the page and try again.')), 10_000)
  })
  return Promise.race([navigator.serviceWorker.ready, late]).finally(() => clearTimeout(timer))
}

/** Browsers renew subscriptions by themselves now and then. Telling the server again on each visit keeps it right. */
export async function refreshSubscription(): Promise<void> {
  if (!('Notification' in globalThis) || Notification.permission !== 'granted') return
  const subscription = await current()
  if (subscription !== null) await save(subscription)
}

export function usePush() {
  const [state, setState] = useState<PushState>('checking')
  const [problem, setProblem] = useState<string | null>(null)

  const look = useCallback(async (): Promise<PushState> => {
    const installed = matchMedia('(display-mode: standalone)').matches
    const apple = /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
    if (apple && !installed) return 'install-first'
    if (!('serviceWorker' in navigator) || !('PushManager' in globalThis) || !('Notification' in globalThis) || !import.meta.env.PROD) return 'unsupported'
    if (Notification.permission === 'denied') return 'blocked'
    return (await current()) === null ? 'off' : 'on'
  }, [])

  useEffect(() => {
    void look().then(setState)
  }, [look])

  /** `failed` is what is true after a failure, if looking at the browser alone could not tell. */
  const change = async (work: () => Promise<void>, failed?: PushState) => {
    setProblem(null)
    setState('checking')
    try {
      await work()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'That did not work. Try again.')
      if (failed !== undefined) return setState(failed)
    }
    setState(await look())
  }

  const enable = () =>
    change(async () => {
      // Asked first: a browser only allows this straight after a tap.
      if ((await Notification.requestPermission()) !== 'granted') return
      const { publicKey } = await pushSetup()
      const worker = await readyWorker()
      const options = { userVisibleOnly: true, applicationServerKey: publicKey }
      // A subscription made with other keys, from before a restore onto a fresh app, has to go first.
      const subscription = await worker.pushManager.subscribe(options).catch(async () => {
        await (await worker.pushManager.getSubscription())?.unsubscribe()
        return worker.pushManager.subscribe(options)
      })
      try {
        await save(subscription)
      } catch (error) {
        // The browser said yes but the app doesn't know this device, so nothing would arrive.
        await subscription.unsubscribe().catch(() => false)
        throw error
      }
    }, 'off')

  const disable = () =>
    change(async () => {
      const subscription = await current()
      if (subscription === null) return
      await unsubscribeDevice({ data: { endpoint: subscription.endpoint } })
      await subscription.unsubscribe()
    })

  const endpoint = async () => (await current())?.endpoint
  return { state, problem, enable, disable, endpoint }
}
