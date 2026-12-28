import type { ReactNode } from 'react'

/** The frame of an ordinary page: one title, an optional action beside it, then the content. */
export function Page({ title, description, action, children }: { title: string; description?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-2xl px-4 pt-8 pb-12 sm:px-8 md:pt-12">
      <header className="mb-8 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
          {description !== undefined && <p className="mt-1 text-muted-foreground">{description}</p>}
        </div>
        {action}
      </header>
      {children}
    </div>
  )
}
