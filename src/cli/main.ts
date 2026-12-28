import { ZodError } from 'zod'
import { closeDb } from '#/server/db/index.ts'
import { CliError, type Command } from './command.ts'
import { appCommands } from './app.ts'
import { opsCommands } from './ops.ts'

const COMMANDS: readonly Command[] = [...appCommands, ...opsCommands]

function help(prefix = ''): string {
  const shown = COMMANDS.filter((c) => c.name.startsWith(prefix))
  const width = Math.max(...shown.map((c) => c.name.length))
  return [
    'homespun <command> [options]',
    '',
    ...shown.map((c) => `  ${c.name.padEnd(width)}  ${c.about}${prefix === '' || c.usage === '' ? '' : `\n  ${' '.repeat(width)}  homespun ${c.name} ${c.usage}`}`),
    '',
    '  --json   one JSON object on stdout: {"ok":true,"data":…} or {"ok":false,"error":…}',
    "  --dev    this checkout's own data in .dev, instead of the live app's",
    '  --help   after a command, how to use it',
  ].join('\n')
}

export async function main(argv: string[]): Promise<void> {
  const asJson = argv.includes('--json')
  const wantsHelp = argv.length === 0 || argv[0] === 'help' || argv.includes('--help') || argv.includes('-h')
  const args = argv.filter((a, i) => a !== '--json' && a !== '--help' && a !== '-h' && !(i === 0 && a === 'help'))
  const print = (value: unknown, text: string) => void process.stdout.write(`${asJson ? JSON.stringify(value) : text}\n`)

  // Two-word commands first: `tasks run` before `tasks`.
  const found = COMMANDS.find((c) => c.name === args.slice(0, 2).join(' ')) ?? COMMANDS.find((c) => c.name === args[0])
  try {
    if (wantsHelp || (found === undefined && args[0] !== undefined && COMMANDS.some((c) => c.name.startsWith(`${args[0]} `)))) {
      const text = found === undefined ? help(args[0] !== undefined && COMMANDS.some((c) => c.name.startsWith(args[0]!)) ? args[0] : '') : `homespun ${found.name} ${found.usage}\n\n  ${found.about}`
      print({ ok: true, data: COMMANDS.map(({ name, usage, about }) => ({ name, usage, about })) }, text)
      return
    }
    if (found === undefined) throw new CliError(`There is no command "${args[0]}". See homespun --help. A command added in a checkout reaches live data once it is deployed; until then use --dev.`)
    const { data, text } = await found.run(args.slice(found.name.split(' ').length))
    print({ ok: true, data }, text)
  } catch (error) {
    const message = error instanceof ZodError ? error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('\n') : error instanceof Error ? error.message : String(error)
    const detail = error instanceof CliError ? error.detail : undefined
    if (asJson) print({ ok: false, error: message, ...(detail === undefined ? {} : { detail }) }, '')
    else console.error(message)
    process.exitCode = 1
  } finally {
    closeDb()
  }
}
