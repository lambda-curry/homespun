import type { ReactNode } from 'react'

/** What a list or page says while it has nothing in it: what will be here, and how to add the first one. */
export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-14 text-center">
      {icon !== undefined && <div className="mb-2 text-primary [&_svg]:size-8">{icon}</div>}
      <h2 className="text-lg font-semibold">{title}</h2>
      {children !== undefined && <div className="max-w-sm text-pretty text-muted-foreground">{children}</div>}
      {action !== undefined && <div className="mt-4">{action}</div>}
    </div>
  )
}
