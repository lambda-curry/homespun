// Full-text search over anything the app wants found, with SQLite's FTS5. Call `indexForSearch` wherever a record is
// saved and `removeFromSearch` wherever it is deleted.

import { sql } from 'drizzle-orm'
import { db } from './db/index.ts'

export type SearchEntry = { kind: string; ref: string; title: string; body?: string; path: string }
export type SearchHit = { kind: string; ref: string; title: string; path: string; snippet: string }

/** People type words, not FTS5 syntax: every word must match, and the last may be unfinished. */
export function toMatch(query: string): string | null {
  const words = query.normalize('NFKC').match(/[\p{L}\p{N}\p{M}]+/gu)
  if (words === null) return null
  return words.map((word, i) => (i === words.length - 1 ? `"${word}"*` : `"${word}"`)).join(' ')
}

export function removeFromSearch(kind: string, ref: string): void {
  db().run(sql`delete from search_index where kind = ${kind} and ref = ${ref}`)
}

export function indexForSearch(entry: SearchEntry): void {
  db().transaction(() => {
    removeFromSearch(entry.kind, entry.ref)
    db().run(sql`insert into search_index (kind, ref, path, title, body)
      values (${entry.kind}, ${entry.ref}, ${entry.path}, ${entry.title}, ${entry.body ?? ''})`)
  })
}

/** Best match first; a word in the title counts for more than one in the body. */
export function search(query: string, options: { kind?: string; limit?: number } = {}): SearchHit[] {
  const match = toMatch(query)
  if (match === null) return []
  const only = options.kind === undefined ? sql`` : sql`and kind = ${options.kind}`
  return db().all<SearchHit>(sql`
    select kind, ref, title, path, snippet(search_index, 4, '', '', '…', 16) as snippet
    from search_index where search_index match ${match} ${only}
    order by bm25(search_index, 0, 0, 0, 5, 1) limit ${Math.min(options.limit ?? 20, 100)}`)
}
