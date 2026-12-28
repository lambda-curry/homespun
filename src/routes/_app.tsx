import { createFileRoute, getRouteApi, Outlet } from '@tanstack/react-router'
import { useEffect } from 'react'
import { Shell } from '#/components/shell.tsx'
import { refreshSubscription, registerWorker } from '#/lib/push.ts'

export const Route = createFileRoute('/_app')({ component: App })

const root = getRouteApi('__root__')

function App() {
  const { name } = root.useLoaderData()
  useEffect(() => {
    registerWorker()
      .then(refreshSubscription)
      .catch((error: unknown) => console.warn('service worker:', error))
  }, [])
  return (
    <Shell name={name}>
      <Outlet />
    </Shell>
  )
}
