import { createFileRoute } from '@tanstack/react-router'
import { mediaResponse } from '#/server/media.ts'

/** The original with byte ranges, or with `?w=480` a small WebP of the picture or the video's poster. */
export const Route = createFileRoute('/media/$id')({
  server: {
    handlers: {
      GET: ({ request, params }) => mediaResponse(request, params.id),
      HEAD: ({ request, params }) => mediaResponse(request, params.id),
    },
  },
})
