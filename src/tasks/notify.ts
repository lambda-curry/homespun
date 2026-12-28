import { z } from 'zod'
import { notify } from '#/server/push.ts'
import { defineTask } from '#/server/tasks/define.ts'

export default defineTask({
  name: 'notify',
  description: "Send a notification to the owner's devices. Schedule it once for a reminder.",
  input: z.object({ title: z.string().min(1), body: z.string().optional(), path: z.string().startsWith('/').optional(), tag: z.string().optional() }),
  run: async ({ input, log }) => {
    const { sent, removed, failed } = await notify(input)
    log(`sent ${sent}, removed ${removed}, failed ${failed}`)
    if (sent === 0 && failed > 0) throw new Error('No device could be reached.')
  },
})
