import { createRootRoute, HeadContent, Outlet, Scripts } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { ErrorPage } from '#/components/error-page.tsx'
import { NotFound } from '#/components/not-found.tsx'
import { siteInfo } from '#/functions/site.ts'
import { THEME_SCRIPT } from '#/lib/theme.ts'
import css from '#/styles/app.css?url'

export const Route = createRootRoute({
  loader: () => siteInfo(),
  staleTime: Number.POSITIVE_INFINITY,
  head: ({ loaderData }) => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
      { name: 'robots', content: 'noindex' },
      { name: 'theme-color', content: '#f8fafb' },
      { name: 'apple-mobile-web-app-capable', content: 'yes' },
      { name: 'apple-mobile-web-app-title', content: loaderData?.name ?? 'Homespun' },
      { title: loaderData?.name ?? 'Homespun' },
    ],
    links: [
      { rel: 'stylesheet', href: css },
      { rel: 'manifest', href: '/manifest.webmanifest' },
      { rel: 'icon', type: 'image/png', sizes: '32x32', href: '/icons/favicon-32.png' },
      { rel: 'icon', type: 'image/png', sizes: '192x192', href: '/icons/icon-192.png' },
      { rel: 'apple-touch-icon', href: '/icons/apple-touch-icon.png' },
    ],
  }),
  shellComponent: Document,
  component: Outlet,
  errorComponent: ErrorPage,
  notFoundComponent: NotFound,
})

function Document({ children }: { children: ReactNode }) {
  const site = Route.useLoaderData({ structuralSharing: false }) as ReturnType<typeof Route.useLoaderData> | undefined
  return (
    // The script below sets the theme class before React arrives.
    <html lang="en" data-domain={site?.domain ?? undefined} suppressHydrationWarning>
      <head>
        <HeadContent />
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}
