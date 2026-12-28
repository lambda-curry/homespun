import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { notify, pushPublicKey, removeDevice, saveDevice } from '#/server/push.ts'

const Endpoint = z.string().max(2_000)

export const pushSetup = createServerFn({ method: 'GET' }).handler(() => ({ publicKey: pushPublicKey() }))

export const subscribeDevice = createServerFn({ method: 'POST' })
  .validator(z.object({ endpoint: Endpoint, p256dh: z.string().max(200), auth: z.string().max(100), label: z.string().trim().min(1).max(80) }))
  .handler(({ data }) => saveDevice(data))

export const unsubscribeDevice = createServerFn({ method: 'POST' })
  .validator(z.object({ endpoint: Endpoint }))
  .handler(({ data }) => removeDevice(data.endpoint))

export const testNotification = createServerFn({ method: 'POST' })
  .validator(z.object({ endpoint: Endpoint }))
  .handler(({ data }) => notify({ title: 'It works', body: 'Notifications reach this device.', path: '/settings', tag: 'test' }, { endpoint: data.endpoint }))
