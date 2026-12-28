import { createIsomorphicFn } from '@tanstack/react-start'
import { config } from '#/server/env.ts'

/** The configured domain. The browser reads it from the page, because its router starts before any data arrives. */
export const siteDomain = createIsomorphicFn()
  .server((): string | null => config().domain)
  .client((): string | null => document.documentElement.dataset.domain ?? null)
