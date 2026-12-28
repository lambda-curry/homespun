import { createFileRoute } from '@tanstack/react-router'
import { health } from '#/server/status.ts'

export const Route = createFileRoute('/healthz')({
  server: { handlers: { GET: () => Response.json(health(), { headers: { 'Cache-Control': 'no-store' } }) } },
})
