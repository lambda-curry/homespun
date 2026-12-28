// An example preview: one file, one address. Copy it, change it, delete it.

import { Mark } from '#/components/mark.tsx'
import { Button } from '#/components/ui/button.tsx'
import { useState } from 'react'

export const title = 'Hello'

export default function Hello() {
  const [threads, setThreads] = useState(1)
  return (
    <main className="grid min-h-dvh place-content-center justify-items-center gap-4 px-6 text-center">
      <Mark className="size-12 text-primary" />
      <h1 className="text-3xl font-semibold tracking-tight">A place to try an idea</h1>
      <p className="max-w-sm text-pretty text-muted-foreground">This page is one file. It lives beside your app without changing it.</p>
      <Button onClick={() => setThreads(threads + 1)}>
        {threads} {threads === 1 ? 'thread' : 'threads'}
      </Button>
    </main>
  )
}
