import { parseArgs, type ParseArgsConfig } from 'node:util'

type Options = NonNullable<ParseArgsConfig['options']>
type Values<O extends Options> = { [K in keyof O]?: (O[K] extends { type: 'boolean' } ? boolean : string) }

/** A failure the reader can act on. Printed as it is, without a stack. */
export class CliError extends Error {
  readonly detail: unknown
  constructor(message: string, detail?: unknown) {
    super(message)
    this.detail = detail
  }
}

export type Command = {
  name: string
  /** What follows the name, such as `<file> [--limit n]`. */
  usage: string
  about: string
  run: (args: string[]) => Promise<Result> | Result
}
/** `data` is what `--json` prints; `text` is the same for people. */
export type Result = { data: unknown; text: string }

/**
 * One command. `options` are parsed and typed; unknown ones are refused. `min` positional arguments must be given.
 */
export function command<const O extends Options>(spec: {
  name: string
  usage?: string
  about: string
  options?: O
  min?: number
  max?: number
  run: (input: { args: string[]; options: Values<O> }) => Promise<Result> | Result
}): Command {
  const { name, usage = '', about, min = 0, max = min } = spec
  return {
    name,
    usage,
    about,
    run: (args) => {
      let parsed
      try {
        parsed = parseArgs({ args, options: spec.options ?? {}, allowPositionals: true, strict: true })
      } catch (error) {
        throw new CliError(`${(error as Error).message}\nUsage: homespun ${name} ${usage}`)
      }
      if (parsed.positionals.length < min || parsed.positionals.length > max) throw new CliError(`Usage: homespun ${name} ${usage}`)
      return spec.run({ args: parsed.positionals, options: parsed.values as Values<O> })
    },
  }
}

export function wholeNumber(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined
  if (!/^\d+$/.test(value)) throw new CliError(`--${name} is a whole number.`)
  return Number(value)
}

export function json(value: string | undefined, name: string): unknown {
  if (value === undefined) return undefined
  try {
    return JSON.parse(value)
  } catch {
    throw new CliError(`--${name} is JSON, such as '{"title":"Hello"}'.`)
  }
}

export function table(rows: readonly (readonly (string | number | null)[])[], empty = 'Nothing yet.'): string {
  if (rows.length === 0) return empty
  const cells = rows.map((row) => row.map((cell) => String(cell ?? '-')))
  const widths = cells[0]!.map((_, i) => Math.max(...cells.map((row) => row[i]!.length)))
  return cells.map((row) => row.map((cell, i) => (i === row.length - 1 ? cell : cell.padEnd(widths[i]!))).join('  ')).join('\n')
}

export const size = (bytes: number): string => {
  const units = ['B', 'KB', 'MB', 'GB']
  const unit = bytes === 0 ? 0 : Math.min(3, Math.floor(Math.log10(bytes) / 3))
  return `${(bytes / 1000 ** unit).toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`
}
