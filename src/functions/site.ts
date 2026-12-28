import { createServerFn } from '@tanstack/react-start'
import { config } from '#/server/env.ts'
import { release } from '#/server/status.ts'

/** What every page needs to know about this copy of the app. */
export const siteInfo = createServerFn({ method: 'GET' }).handler(() => {
  const { name, domain, timezone } = config()
  return { name, domain, timezone, release: release() }
})
