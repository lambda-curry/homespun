import { createFileRoute, notFound } from '@tanstack/react-router'
import { Suspense } from 'react'
import { PREVIEWS } from '#/lib/previews.ts'

/** One preview, at `<name>.<domain>`. The file is src/previews/<name>.tsx. */
export const Route = createFileRoute('/~preview/$name')({
  loader: async ({ params }) => {
    const preview = PREVIEWS.get(params.name)
    if (preview === undefined) throw notFound()
    return { title: (await preview.load()).title ?? params.name }
  },
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title ?? 'Preview' }] }),
  component: Preview,
})

function Preview() {
  const { Component } = PREVIEWS.get(Route.useParams().name)!
  return (
    <Suspense>
      <Component />
    </Suspense>
  )
}
