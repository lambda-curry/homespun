import { Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'
import { createFileRoute } from '@tanstack/react-router'
import { addMedia, MediaError } from '#/server/media.ts'

/** Takes one file as the plain body of the request, with its name in `?name=`. */
export const Route = createFileRoute('/api/media')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (request.body === null) return new Response('Send the file as the body of the request.', { status: 400 })
        try {
          const name = new URL(request.url).searchParams.get('name') ?? 'upload'
          return Response.json(await addMedia(name, Readable.fromWeb(request.body as ReadableStream)), { status: 201 })
        } catch (error) {
          if (error instanceof MediaError) return new Response(error.message, { status: error.status })
          throw error
        }
      },
    },
  },
})
