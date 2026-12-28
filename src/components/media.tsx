import { useState, type ComponentProps } from 'react'

export type MediaItem = { id: string; kind: 'image' | 'video'; name: string; width: number | null; height: number | null }

const src = (id: string, width: number) => `/media/${id}?w=${width}`
const shape = ({ width, height }: MediaItem) => (width === null || height === null ? undefined : { aspectRatio: `${width} / ${height}` })

/** A picture, or a video's poster, no larger than it needs to be. Say in `sizes` how wide it is shown. */
export function MediaImage({ item, alt, sizes = '100vw', style, ...rest }: { item: MediaItem; alt: string } & Omit<ComponentProps<'img'>, 'src' | 'srcSet' | 'alt'>) {
  return (
    <img
      src={src(item.id, 960)}
      srcSet={[160, 480, 960, 1920].map((w) => `${src(item.id, w)} ${w}w`).join(', ')}
      sizes={sizes}
      alt={alt}
      loading="lazy"
      decoding="async"
      style={{ ...shape(item), ...style }}
      {...rest}
    />
  )
}

export function MediaVideo({ item, style, ...rest }: { item: MediaItem } & Omit<ComponentProps<'video'>, 'src' | 'poster'>) {
  return <video controls playsInline preload="none" src={`/media/${item.id}`} poster={src(item.id, 960)} aria-label={item.name} style={{ ...shape(item), ...style }} {...rest} />
}

/** Sends files one after another, and tells what the server made of each. */
export function useUpload(onAdded: (item: MediaItem) => void) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const upload = async (files: Iterable<File>) => {
    setBusy(true)
    setProblem(null)
    try {
      for (const file of files) {
        const response = await fetch(`/api/media?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file })
        if (!response.ok) throw new Error(await response.text())
        onAdded((await response.json()) as MediaItem)
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The upload did not finish.')
    } finally {
      setBusy(false)
    }
  }
  return { upload, busy, problem }
}
