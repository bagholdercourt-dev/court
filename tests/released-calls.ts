import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CASEFILE } from '../scripts/files.ts'
import { call, exit } from './mcp-helpers.ts'

/**
 * What the released packages answered, kept in released-answers.json. mcp 0.3.1 gave the tool answers and casefile 0.2.0 the
 * reader's. Newer versions must answer the same, so the file is never written again from newer code.
 */
export interface Released { tools: any[]; answers: Record<string, unknown>; reader: Record<string, unknown>; exports: string[] }

const T0 = '2026-12-23T12:00:00Z'
const T1 = '2026-12-24T12:00:00Z'
const T2 = '2026-12-25T12:00:00Z'
const simulated = { evidence_type: 'simulated', alias: 'Example Trader' }
const lot = { asset: 'EXAMPLE', quantity: '10', currency: 'USD', purchase: { cost: '1000', fees_included: '10', at: T0 } }
const entry = { asset: 'EXAMPLE', currency: 'USD', before: { price: '2', at: T0 }, entry: { price: '10', at: T1 }, after: { price: '6', at: T2 }, ...simulated }
const portfolio = { currency: 'USD', at: T2, positions: [{ asset: 'A', value: '6000' }, { asset: 'B', value: '4000' }], shocks: [{ asset: 'A', change_pct: '-100' }], ...simulated }
const fixture = (name: string): string => readFileSync(join(CASEFILE, 'fixtures', name), 'utf8')

const CALLS: Record<string, [string, unknown]> = {
  'exit': ['analyze_exit', exit()],
  'exit, plan broken': ['analyze_exit', exit({ rule: { min_gain_pct: '50', declared_at: T0 } })],
  'exit, plan kept': ['analyze_exit', exit({ rule: { min_gain_pct: '25', declared_at: T0 } })],
  'exit, later rule': ['analyze_exit', exit({ rule: { min_gain_pct: '20', declared_at: '2026-12-24T00:00:00Z' } })],
  'exit, rule after the sale': ['analyze_exit', exit({ rule: { min_gain_pct: '50', declared_at: T2 } })],
  'exit, nobody said whose': ['analyze_exit', exit({ evidence_type: 'supplied', later: undefined })],
  'exit, rounded to the limit': ['analyze_exit', exit({ purchase: { cost: '3', fees_included: '0', at: T0 }, sale: { proceeds: '4', fees_deducted: '0', at: T1 }, rule: { min_gain_pct: '33.3334', declared_at: T0 } })],
  'holding': ['analyze_holding', { ...lot, now: { value: '300', at: T2 }, rule: { max_loss_pct: '20', declared_at: T0 }, ...simulated }],
  'holding, value unknown': ['analyze_holding', { ...lot, ...simulated }],
  'entry': ['analyze_entry', { ...entry, rule: { max_prior_rise_pct: '50', declared_at: T0 } }],
  'entry, price before unknown': ['analyze_entry', { ...entry, before: undefined }],
  'portfolio': ['stress_test_portfolio', { ...portfolio, rule: { max_stress_loss_pct: '30', declared_at: T0 } }],
  'portfolio, nothing changes': ['stress_test_portfolio', { ...portfolio, shocks: [] }],
  'refused, comma': ['analyze_exit', exit({ quantity: '1,000' })],
  'refused, same second': ['analyze_exit', exit({ sale: { proceeds: '1250', fees_deducted: '0', at: T0 } })],
  'refused, no cost': ['analyze_exit', exit({ purchase: { fees_included: '0', at: T0 } })],
  'refused, unknown field': ['analyze_exit', exit({ extra: '1' })],
  'export, unknown id': ['export_case', { case_id: 'BHC-UNKNOWN' }],
  'check, valid': ['validate_case', { json: fixture('valid/paperhands-later-higher.json') }],
  'check, wrong sum': ['validate_case', { json: fixture('valid/paperhands-later-higher.json').replace('"profit": "250"', '"profit": "9250"') }],
  'check, not a case': ['validate_case', { json: '{}' }],
  'check, not JSON': ['validate_case', { json: '{' }],
  'check, one character too long': ['validate_case', { json: ' '.repeat(2 * 1024 * 1024 + 1) }],
  'check, too many bytes': ['validate_case', { json: 'é'.repeat(1.5 * 1024 * 1024) }]
}

export const NAMES = Object.keys(CALLS)
export const LINES = [{ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, ...NAMES.map((name, index) => call(index + 2, ...CALLS[name]!))]

/** Ids, times and the version are new in every run, so they are blanked on both sides. */
export function answersFrom(messages: any[]): Pick<Released, 'tools' | 'answers'> {
  const byId = new Map(messages.map((message) => [message.id, message]))
  const blank = (value: unknown): unknown => JSON.parse(JSON.stringify(value)
    .replaceAll(/BHC-[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}/g, 'BHC-ID')
    .replaceAll(/"generated_at":"[^"]+"/g, '"generated_at":"NOW"')
    .replaceAll(/"producer":\{"name":"court-mcp","version":"[^"]+"\}/g, '"producer":"THIS SERVER"'))
  return {
    tools: byId.get(1).result.tools,
    answers: Object.fromEntries(NAMES.map((name, index) => { const { error, result } = byId.get(index + 2); return [name, blank(error ? { error } : result)] }))
  }
}

/** The result for every fixture. A valid file comes back as it was, so only its name of success is kept. */
export function readerAnswers(parse: (text: string) => { ok: boolean; issues?: unknown }): Record<string, unknown> {
  const files = ['valid', 'invalid'].flatMap((folder) => readdirSync(join(CASEFILE, 'fixtures', folder)).sort().map((name) => `${folder}/${name}`))
  return Object.fromEntries(files.map((file) => { const result = parse(fixture(file)); return [file, result.ok ? 'opens' : result.issues] }))
}
