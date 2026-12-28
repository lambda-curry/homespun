import { useRouter, type ErrorComponentProps } from '@tanstack/react-router'
import { Button } from '#/components/ui/button.tsx'

export function ErrorPage({ error, reset }: ErrorComponentProps) {
  const router = useRouter()
  return (
    <main className="grid min-h-[60dvh] place-content-center justify-items-center gap-2 px-6 text-center">
      <h1 className="text-2xl font-semibold">That didn’t work</h1>
      <p className="max-w-sm text-muted-foreground">Your data is safe. Try again; if it keeps happening, tell your agent what you were doing.</p>
      {import.meta.env.DEV && <pre className="mt-2 max-w-full overflow-x-auto text-left text-xs text-destructive">{error instanceof Error ? error.message : String(error)}</pre>}
      <Button
        className="mt-3"
        onClick={() => {
          reset()
          void router.invalidate()
        }}
      >
        Try again
      </Button>
    </main>
  )
}
