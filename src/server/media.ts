// Pictures and videos. Originals are kept exactly as given; everything else here can be made again from them.

import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { access, mkdir, open, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { desc, eq } from 'drizzle-orm'
import sharp from 'sharp'
import { db } from './db/index.ts'
import { media } from './db/schema.ts'
import { PATHS } from './env.ts'

export type Media = typeof media.$inferSelect
type Type = { kind: Media['kind']; mime: string; ext: string }

export const MAX_UPLOAD_BYTES = 4 * 1024 ** 3
export const WIDTHS = [160, 480, 960, 1920] as const

export class MediaError extends Error {
  readonly status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

/** The type a file really has, from its first bytes. Its name and the browser's word for it are not trusted. */
export function sniff(head: Uint8Array): Type | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...head.subarray(from, to))
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { kind: 'image', mime: 'image/jpeg', ext: 'jpg' }
  if (ascii(1, 4) === 'PNG') return { kind: 'image', mime: 'image/png', ext: 'png' }
  if (ascii(0, 4) === 'GIF8') return { kind: 'image', mime: 'image/gif', ext: 'gif' }
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { kind: 'image', mime: 'image/webp', ext: 'webp' }
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return { kind: 'video', mime: 'video/webm', ext: 'webm' }
  if (ascii(4, 8) !== 'ftyp') return null
  const brand = ascii(8, 12)
  if (brand === 'avif' || brand === 'avis') return { kind: 'image', mime: 'image/avif', ext: 'avif' }
  if (['heic', 'heix', 'heim', 'heis', 'mif1', 'msf1'].includes(brand)) return { kind: 'image', mime: 'image/heic', ext: 'heic' }
  if (brand === 'qt  ') return { kind: 'video', mime: 'video/quicktime', ext: 'mov' }
  if (/^(?:isom|iso\d|mp4\d|avc1|M4V |MSNV|dash|3gp\d)$/.test(brand)) return { kind: 'video', mime: 'video/mp4', ext: 'mp4' }
  return null
}

const run = promisify(execFile)
const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  )

/** ffmpeg and ffprobe are optional: without them videos still play, with no poster or duration. */
async function tool(name: 'ffmpeg' | 'ffprobe', args: string[]): Promise<string | null> {
  try {
    return (await run(name, args, { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 })).stdout
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`media: ${name} failed: ${(error as Error).message.slice(0, 300)}`)
    return null
  }
}

type Probe = { streams?: { width?: number; height?: number; side_data_list?: { rotation?: number }[] }[]; format?: { duration?: string } }
type Facts = { width: number | null; height: number | null; durationMs: number | null }

async function readFacts(file: string, kind: Media['kind']): Promise<Facts> {
  if (kind === 'image') {
    try {
      const { width, height } = (await sharp(file).metadata()).autoOrient
      return { width, height, durationMs: null }
    } catch {
      // A kind of picture sharp can't open, such as an iPhone's HEIC. ffprobe may.
    }
  }
  const out = await tool('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:stream_side_data=rotation:format=duration', '-of', 'json', file])
  const probe: Probe = out === null ? {} : (JSON.parse(out) as Probe)
  const stream = probe.streams?.[0]
  const turned = Math.abs(stream?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0) % 180 === 90
  const seconds = Number(probe.format?.duration)
  return {
    width: (turned ? stream?.height : stream?.width) ?? null,
    height: (turned ? stream?.width : stream?.height) ?? null,
    durationMs: kind === 'video' && Number.isFinite(seconds) ? Math.round(seconds * 1000) : null,
  }
}

export const originalPath = (item: Media): string => path.join(PATHS.originals, item.file)

/** Takes in one picture or video from any stream of bytes: an upload, or a file on disk. */
export async function addMedia(name: string, source: Readable): Promise<Media> {
  const id = randomUUID()
  const tmp = path.join(PATHS.tmp, id)
  await mkdir(PATHS.tmp, { recursive: true })
  await mkdir(PATHS.originals, { recursive: true })
  try {
    let bytes = 0
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length
        if (bytes > MAX_UPLOAD_BYTES) done(new MediaError('That file is too large.', 413))
        else done(null, chunk)
      },
    })
    await pipeline(source, limit, createWriteStream(tmp, { mode: 0o600 }))

    const handle = await open(tmp)
    const head = new Uint8Array(16)
    await handle.read(head, 0, 16, 0).finally(() => handle.close())
    const type = sniff(head)
    if (type === null) throw new MediaError('Only pictures (JPEG, PNG, GIF, WebP, AVIF, HEIC) and videos (MP4, MOV, WebM) can be added.', 415)

    const file = `${id}.${type.ext}`
    const facts = await readFacts(tmp, type.kind)
    await rename(tmp, path.join(PATHS.originals, file))
    return db()
      .insert(media)
      .values({ id, file, name: path.basename(name).slice(0, 200) || file, kind: type.kind, mime: type.mime, bytes, ...facts })
      .returning()
      .get()
  } finally {
    await rm(tmp, { force: true })
  }
}

export const addMediaFile = (file: string): Promise<Media> => addMedia(path.basename(file), createReadStream(file))
export const getMedia = (id: string): Media | undefined => db().select().from(media).where(eq(media.id, id)).get()
export const listMedia = (limit = 100): Media[] => db().select().from(media).orderBy(desc(media.createdAt)).limit(limit).all()

export async function removeMedia(id: string): Promise<boolean> {
  const item = db().delete(media).where(eq(media.id, id)).returning().get()
  if (item === undefined) return false
  await rm(originalPath(item), { force: true })
  await rm(path.join(PATHS.derived, id), { recursive: true, force: true })
  return true
}

/** One piece of work per file: requests that arrive while it is being made wait for the same result. */
const making = new Map<string, Promise<string | null>>()
function once(file: string, make: (tmp: string) => Promise<boolean>): Promise<string | null> {
  const already = making.get(file)
  if (already !== undefined) return already
  const work = (async () => {
    if (await exists(file)) return file
    await mkdir(path.dirname(file), { recursive: true })
    const tmp = path.join(path.dirname(file), `.${randomUUID()}${path.extname(file)}`)
    try {
      if (!(await make(tmp))) return null
      await rename(tmp, file)
      return file
    } finally {
      await rm(tmp, { force: true })
    }
  })().finally(() => making.delete(file))
  making.set(file, work)
  return work
}

/** One frame as a JPEG: a video's poster, or a picture that only ffmpeg can open. */
const still = (item: Media) =>
  once(path.join(PATHS.derived, item.id, 'still.jpg'), async (tmp) => {
    // A second in is past most fades from black; a shorter video has nothing there, so its first frame is taken.
    for (const seek of item.kind === 'video' && (item.durationMs ?? 0) > 1500 ? [['-ss', '1'], []] : [[]]) {
      await tool('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...seek, '-i', originalPath(item), '-frames:v', '1', '-q:v', '3', tmp])
      if (await stat(tmp).then((s) => s.size > 0, () => false)) return true
    }
    return false
  })

/** A small WebP of a picture or a video's poster, made on first need. Null when this machine can't make one. */
export function thumbnail(item: Media, width: number): Promise<string | null> {
  const fits = WIDTHS.find((w) => w >= width) ?? WIDTHS[WIDTHS.length - 1]!
  return once(path.join(PATHS.derived, item.id, `w${fits}.webp`), async (tmp) => {
    const shrink = (from: string) => sharp(from).autoOrient().resize({ width: fits, withoutEnlargement: true }).webp({ quality: 78 }).toFile(tmp)
    if (item.kind === 'image') {
      try {
        await shrink(originalPath(item))
        return true
      } catch {
        // Fall through to ffmpeg.
      }
    }
    const from = await still(item)
    if (from === null) return false
    await shrink(from)
    return true
  })
}

export type ByteRange = 'all' | 'unsatisfiable' | { start: number; end: number }

/** One `Range` header against a file's size. Lists of ranges get the whole file, which the standard allows. */
export function parseRange(header: string | null, size: number): ByteRange {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '')
  if (match === null || (match[1] === '' && match[2] === '')) return 'all'
  const [from, to] = [match[1]!, match[2]!]
  if (from === '') {
    const last = Number(to)
    return last === 0 || size === 0 ? 'unsatisfiable' : { start: Math.max(0, size - last), end: size - 1 }
  }
  const start = Number(from)
  if (start >= size) return 'unsatisfiable'
  if (to === '') return { start, end: size - 1 }
  return Number(to) < start ? 'all' : { start, end: Math.min(Number(to), size - 1) }
}

export async function mediaResponse(request: Request, id: string): Promise<Response> {
  const item = getMedia(id)
  if (item === undefined) return new Response('Not found.', { status: 404 })
  const width = Number(new URL(request.url).searchParams.get('w') ?? 0)
  const wantsSmall = Number.isInteger(width) && width > 0
  const file = wantsSmall ? await thumbnail(item, width) : originalPath(item)
  const size = file === null ? null : await stat(file).then((s) => s.size, () => null)
  if (file === null || size === null) return new Response('Not available.', { status: 404 })

  const headers: Record<string, string> = {
    'Content-Type': wantsSmall ? 'image/webp' : item.mime,
    // An id always means the same bytes, so a browser may keep them.
    'Cache-Control': 'private, max-age=31536000, immutable',
    'Accept-Ranges': 'bytes',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  }
  const range = parseRange(request.headers.get('range'), size)
  if (range === 'unsatisfiable') return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } })
  const { start, end } = range === 'all' ? { start: 0, end: size - 1 } : range
  if (range !== 'all') headers['Content-Range'] = `bytes ${start}-${end}/${size}`
  headers['Content-Length'] = String(end - start + 1)
  const body = request.method === 'HEAD' || size === 0 ? null : (Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream<Uint8Array>)
  return new Response(body, { status: range === 'all' ? 200 : 206, headers })
}
