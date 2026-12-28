import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { Mark } from '#/components/mark.tsx'
import { NAV } from '#/nav.ts'

/** The frame around every ordinary page: a sidebar on a computer, a tab bar under the thumb on a phone. */
export function Shell({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="md:grid md:min-h-dvh md:grid-cols-[14rem_1fr]">
      <a href="#page" className="sr-only z-50 rounded-lg bg-card px-4 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to the page
      </a>
      <aside className="sticky top-0 hidden h-dvh flex-col gap-6 border-r px-3 py-6 md:flex">
        <Link to="/" className="flex items-center gap-2.5 rounded-lg px-3 font-heading text-lg font-semibold">
          <Mark className="size-6 shrink-0 text-primary" />
          <span className="truncate">{name}</span>
        </Link>
        <nav aria-label="Main" className="flex flex-col gap-1">
          {NAV.map(({ to, label, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              className="flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground"
            >
              <Icon className="size-4.5" aria-hidden />
              {label}
            </Link>
          ))}
        </nav>
      </aside>
      <main id="page" className="min-w-0 pt-[env(safe-area-inset-top)] pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">
        {children}
      </main>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg md:hidden">
        <div className="mx-auto flex h-16 max-w-md">
          {NAV.map(({ to, label, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              className="flex flex-1 flex-col items-center justify-center gap-1 text-xs font-medium text-muted-foreground transition-colors aria-[current=page]:text-primary"
            >
              <Icon className="size-5.5" aria-hidden />
              {label}
            </Link>
          ))}
        </div>
      </nav>
    </div>
  )
}
