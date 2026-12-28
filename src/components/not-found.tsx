export function NotFound() {
  return (
    <main className="grid min-h-[60dvh] place-content-center gap-2 px-6 text-center">
      <h1 className="text-2xl font-semibold">Nothing here</h1>
      <p className="text-muted-foreground">This page doesn’t exist, or has moved.</p>
      <a href="/" className="mt-2 font-medium text-primary underline-offset-4 hover:underline">
        Go back
      </a>
    </main>
  )
}
