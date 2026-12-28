import { lazy, type ComponentType } from 'react'

type PreviewFile = { title?: string; default: ComponentType }

/** Every file in src/previews, by the subdomain it answers to. Each is loaded only when asked for. */
export const PREVIEWS = new Map(
  Object.entries(import.meta.glob<PreviewFile>('../previews/*.tsx')).map(([file, load]) => [file.slice('../previews/'.length, -'.tsx'.length), { load, Component: lazy(load) }] as const),
)
