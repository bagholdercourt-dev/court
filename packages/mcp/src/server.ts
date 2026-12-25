import { parseArgs } from 'node:util'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import manifest from '../package.json' with { type: 'json' }
import { createCourt } from './court.ts'
import { openExportFolder } from './export.ts'

const HELP = `court-mcp ${manifest.version}
A local MCP server over standard input and output. It uses no network.

  --export-dir <folder>  Let export_case save files in this folder. It must exist.
  --version              Print the version.
  --help                 Print this text.
`
/** Standard output belongs to the protocol, so everything for people goes to standard error. */
const say = (message: string): void => { process.stderr.write(`court-mcp: ${message}\n`) }

function options(): { exportFolder?: string } | undefined {
  const { values } = parseArgs({ options: { 'export-dir': { type: 'string' }, version: { type: 'boolean' }, help: { type: 'boolean' } } })
  if (values.help || values.version) {
    process.stdout.write(values.help ? HELP : `${manifest.version}\n`)
    return undefined
  }
  return values['export-dir'] === undefined ? {} : { exportFolder: openExportFolder(values['export-dir']) }
}

try {
  const chosen = options()
  if (chosen) {
    serveStdio(() => createCourt({ version: manifest.version, ...chosen }), { onerror: (error) => say(`protocol error, ${error.name}`) })
    say(`${manifest.version} ready, ${chosen.exportFolder ? 'export folder set' : 'no export folder, cases are returned as text'}`)
  }
} catch (error) {
  say(error instanceof Error ? error.message : 'could not start')
  process.exitCode = 2
}
