import { createRouter } from '@tanstack/react-router'
import { NotFound } from '#/components/not-found.tsx'
import { siteDomain } from '#/lib/domain.ts'
import { classifyHost, toInternalPath, toPublicPath } from '#/lib/hosts.ts'
import { routeTree } from './routeTree.gen.ts'

export function getRouter() {
  const domain = siteDomain()
  return createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    defaultNotFoundComponent: NotFound,
    // Subdomains are routes of this same app: `components.` is the gallery, any other is one preview.
    rewrite: {
      input: ({ url }) => {
        url.pathname = toInternalPath(classifyHost(url.hostname, domain), url.pathname)
        return url
      },
      output: ({ url }) => {
        url.pathname = toPublicPath(url.pathname)
        return url
      },
    },
  })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
