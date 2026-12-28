import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { Mark } from '#/components/mark.tsx'

export const Route = createFileRoute('/_app/')({ component: Home })

const root = getRouteApi('__root__')

/** The blank first page. Replace it with the first thing the owner wants. */
function Home() {
  const { name } = root.useLoaderData()
  return (
    <div className="mx-auto flex min-h-[calc(100dvh-4rem-env(safe-area-inset-bottom))] max-w-xl flex-col justify-center px-6 py-12 md:min-h-dvh">
      <Mark className="mb-8 size-14 text-primary" />
      <h1 className="text-4xl font-semibold tracking-tight md:text-5xl">{name}</h1>
      <p className="mt-4 max-w-md text-lg text-pretty text-muted-foreground">A blank app that is all yours. Tell your agent about something you do every week, and it can start there.</p>
    </div>
  )
}
