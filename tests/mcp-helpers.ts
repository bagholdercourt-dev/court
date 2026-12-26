import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pack } from '../scripts/pack.ts'

/** Installs the packed server in an empty folder far from this repository. */
export function installServer(): { folder: string; bin: string; remove: () => void } {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'court-mcp-')))
  const server = pack(join(folder, 'pack')).find(({ name }) => name === 'mcp')!
  writeFileSync(join(folder, 'package.json'), '{"private":true}')
  execFileSync('npm', ['install', '--offline', '--no-audit', '--no-fund', server.path], { cwd: folder, stdio: 'pipe' })
  return { folder, bin: join(folder, 'node_modules/.bin/court-mcp'), remove: () => rmSync(folder, { recursive: true, force: true }) }
}

export const exit = (change: Record<string, unknown> = {}): Record<string, unknown> => ({
  asset: 'EXAMPLE', quantity: '10', currency: 'USD', evidence_type: 'simulated', alias: 'Example Trader',
  purchase: { cost: '1000', fees_included: '0', at: '2026-12-23T12:00:00Z' },
  sale: { proceeds: '1250', fees_deducted: '0', at: '2026-12-24T12:00:00Z' },
  later: { value: '1800', at: '2026-12-25T12:00:00Z' },
  ...change
})

const INITIALIZE = { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1.0.0' } } }

/** Speaks raw lines to a server, closes its input once every expected answer is in, and returns all it wrote. */
export function talk(command: string, args: string[], lines: (object | string)[], answers: number): Promise<{ code: number | null; out: string; err: string; messages: any[] }> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { env: { PATH: process.env['PATH'] ?? '' } })
    let out = ''
    let err = ''
    const timer = setTimeout(() => child.kill(), 15_000)
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { out += chunk; if (out.split('\n').length - 1 >= answers) child.stdin.end() })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { err += chunk })
    child.stdin.on('error', () => {})
    child.on('error', fail)
    child.on('close', (code) => { clearTimeout(timer); done({ code, out, err, messages: out.split('\n').filter(Boolean).map((line) => JSON.parse(line)) }) })
    for (const line of [INITIALIZE, { jsonrpc: '2.0', method: 'notifications/initialized' }, ...lines]) child.stdin.write(`${typeof line === 'string' ? line : JSON.stringify(line)}\n`)
  })
}
export const call = (id: number, name: string, args: unknown): object => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })
