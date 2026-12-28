import { isObject } from '../schema-check.ts'
import { Problems, refuse, type InvestigationCode, type InvestigationIssue, type Outcome } from './problems.ts'
import { readAmount, readAsset, readQuote, readTime, readTradeId, type Read } from './values.ts'
import type { Trade } from './types.ts'

export const TRADE_COLUMNS = ['trade_id', 'asset', 'quote', 'opened_at', 'closed_at', 'quantity', 'entry_price', 'exit_price', 'entry_fee', 'exit_fee'] as const
export type TradeColumn = (typeof TRADE_COLUMNS)[number]
/** Largest input: 2 MiB. Check a file's size before reading it into memory. */
export const MAX_INPUT_BYTES = 2 * 1024 * 1024
export const MAX_TRADES = 5000

/** Closed trades that passed every check, by closing time and then by id. */
export interface Dataset {
  quote: string
  trades: Trade[]
  /** Where each trade stood in the input, in the same order as trades. It helps to point at a line and is not part of a report. */
  rows: number[]
}

export const tooLarge = () => refuse('too_large', '', 'The trades are larger than 2 MiB.', 'Split the history into shorter periods and look at each one on its own.')
export const tooMany = () => refuse('too_many_trades', '', `There are more than ${MAX_TRADES} trades.`, 'Split the history into shorter periods and look at each one on its own.')
export const none = () => refuse('empty_dataset', '', 'There is no trade in this input.', 'Give at least one closed trade. One row is one trade that was fully bought and sold.')

type Cells = Readonly<Record<TradeColumn, unknown>>

/** Checks row after row and only gives trades back when all of them are right. Nothing is corrected or left out. */
export class TradeReader {
  readonly problems = new Problems()
  private readonly found: { at: number; row: number; trade: Trade }[] = []
  private readonly ids = new Map<string, number>()
  private quote: string | undefined
  private count = 0

  /** Counts a row that cannot be read at all, so that later paths stay right. */
  skip(issue: (path: string) => InvestigationIssue): void { this.problems.add(issue(`/trades/${this.count++}`)) }

  add(cells: Cells, row: number): void {
    const path = `/trades/${this.count++}`
    const before = this.problems.total
    const report = (column: TradeColumn, code: InvestigationCode, message: string, remedy: string): void =>
      this.problems.add({ code, path: `${path}/${column}`, message, remedy, row, column })
    const read = <Value>(column: TradeColumn, as: (text: string) => Read<Value>): Value | undefined => {
      const cell = cells[column]
      if (cell === undefined || cell === '') {
        report(column, 'missing_value', 'This value is missing.', column.endsWith('_fee') ? 'Write 0 if there was no fee. An empty fee is not taken as zero.' : 'Fill it in. Nothing is guessed.')
        return undefined
      }
      if (typeof cell !== 'string') {
        report(column, 'invalid_text', 'This value is not text.', 'Give every value as text, such as "12.5" with quotation marks in JSON.')
        return undefined
      }
      const result = as(cell)
      if (result.ok) return result.value
      report(column, result.code, result.message, result.remedy)
      return undefined
    }
    const amount = (column: TradeColumn, positive = false): string | undefined => read(column, (text) => readAmount(text, { positive }))

    const trade_id = read('trade_id', readTradeId)
    if (trade_id !== undefined) {
      const earlier = this.ids.get(trade_id)
      if (earlier === undefined) this.ids.set(trade_id, row)
      else report('trade_id', 'duplicate_id', `Row ${earlier} already uses this id.`, 'Give every trade its own id. If it is the same trade twice, remove one.')
    }
    const asset = read('asset', readAsset)
    const quote = read('quote', readQuote)
    if (quote !== undefined) {
      this.quote ??= quote
      if (quote !== this.quote) report('quote', 'mixed_quote', 'This trade uses another currency than the first one.', 'Keep one currency per file, for example one file for USD and one for USDC. Nothing is converted.')
    }
    const opened = read('opened_at', readTime)
    const closed = read('closed_at', readTime)
    if (opened && closed && closed.at <= opened.at) report('closed_at', 'close_not_after_open', 'The trade closes before it opens, or at the same moment.', 'Check both times and their time zones. The close must be later than the open.')
    const quantity = amount('quantity', true)
    const entry_price = amount('entry_price', true)
    const exit_price = amount('exit_price')
    const entry_fee = amount('entry_fee')
    const exit_fee = amount('exit_fee')
    if (this.problems.total !== before) return
    this.found.push({ at: closed!.at, row, trade: { trade_id: trade_id!, asset: asset!, opened_at: opened!.text, closed_at: closed!.text, quantity: quantity!, entry_price: entry_price!, exit_price: exit_price!, entry_fee: entry_fee!, exit_fee: exit_fee! } })
  }

  finish(): Outcome<Dataset> {
    if (this.problems.total) return this.problems.refuse()
    if (!this.found.length) return none()
    this.found.sort((a, b) => a.at - b.at || (a.trade.trade_id < b.trade.trade_id ? -1 : 1))
    return { ok: true, value: { quote: this.quote!, trades: this.found.map(({ trade }) => trade), rows: this.found.map(({ row }) => row) } }
  }
}

/** Reads a list of objects with the same fields as the CSV columns. It is measured as if it were written as CSV, so both have the same limit. */
export function readTradeList(input: unknown): Outcome<Dataset> {
  if (!Array.isArray(input)) return refuse('schema', '/trades', 'This is not a list of trades.', 'Give a list with one object for each closed trade.')
  if (input.length > MAX_TRADES) return tooMany()
  const encoder = new TextEncoder()
  let bytes = encoder.encode(TRADE_COLUMNS.join(',')).length + 1
  const reader = new TradeReader()
  for (const [index, item] of (input as unknown[]).entries()) {
    const row = index + 1
    if (!isObject(item)) {
      reader.skip((path) => ({ code: 'schema', path, message: 'This is not a trade.', remedy: `Give an object with the fields ${TRADE_COLUMNS.join(', ')}.`, row }))
      continue
    }
    for (const column of TRADE_COLUMNS) {
      const cell = Object.hasOwn(item, column) ? item[column] : undefined
      bytes += (typeof cell === 'string' ? encoder.encode(cell).length : 0) + 1
    }
    if (bytes > MAX_INPUT_BYTES) return tooLarge()
    if (Object.keys(item).some((key) => !(TRADE_COLUMNS as readonly string[]).includes(key))) {
      reader.skip((path) => ({ code: 'unknown_column', path, message: 'This trade has a field that is not known.', remedy: `Use only the fields ${TRADE_COLUMNS.join(', ')}.`, row }))
      continue
    }
    reader.add(Object.fromEntries(TRADE_COLUMNS.map((column) => [column, Object.hasOwn(item, column) ? item[column] : undefined])) as unknown as Cells, row)
  }
  return reader.finish()
}
