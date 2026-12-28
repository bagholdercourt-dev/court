import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readTradesCsv, TRADE_COLUMNS, type Dataset, type TradeColumn } from '../packages/casefile/src/investigation/index.ts'
import { CASEFILE } from '../scripts/files.ts'

export type Row = Record<TradeColumn, string>
export const HEADER = TRADE_COLUMNS.join(',')
export const EIGHT = readFileSync(join(CASEFILE, 'fixtures/investigation/trades.csv'), 'utf8')

/** One made-up trade: 10 units bought at 100 and sold at 110 an hour later, with a fee of 1 each way. */
export const row = (change: Partial<Row> = {}): Row => ({
  trade_id: 'T01', asset: 'ALFA', quote: 'USD', opened_at: '2026-12-01T00:00:00Z', closed_at: '2026-12-01T01:00:00Z', quantity: '10', entry_price: '100', exit_price: '110', entry_fee: '1', exit_fee: '1', ...change
})
export const csv = (rows: Partial<Row>[]): string => [HEADER, ...rows.map((change) => { const full = row(change); return TRADE_COLUMNS.map((column) => full[column]).join(',') })].join('\n')
/** Trades of one hour, one after the other, that each end with this net result. */
export const withNets = (nets: string[]): Partial<Row>[] => nets.map((net, index) => {
  const hour = (add: number) => new Date(Date.UTC(2026, 11, 1, 2 * index + add)).toISOString()
  const loss = net.startsWith('-')
  return { trade_id: `N${index + 1}`, opened_at: hour(0), closed_at: hour(1), quantity: '1', entry_price: loss ? net.slice(1) : '100', exit_price: loss ? '0' : String(100 + Number(net)), entry_fee: '0', exit_fee: '0' }
})

export function good(input: string | Uint8Array): Dataset {
  const result = readTradesCsv(input)
  if (!result.ok) throw new Error(JSON.stringify(result.issues))
  return result.value
}
/** "code row column" of every problem shown. */
export function problems(result: { ok: boolean; issues?: { code: string; row?: number; column?: string }[] }): string[] {
  return result.issues?.map(({ code, row: line, column }) => [code, line, column].filter((part) => part !== undefined).join(' ')) ?? []
}
