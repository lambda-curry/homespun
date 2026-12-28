import { createFileRoute } from '@tanstack/react-router'
import { lazy, Suspense } from 'react'

/** The component gallery, at `components.<domain>` only: src/lib/hosts.ts gives no other way to this route. */
export const Route = createFileRoute('/~components')({
  head: () => ({ meta: [{ title: 'Components' }] }),
  component: Components,
})

const Gallery = lazy(() => import('#/gallery.tsx'))

function Components() {
  return (
    <Suspense>
      <Gallery />
    </Suspense>
  )
}
