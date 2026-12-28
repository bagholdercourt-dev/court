import { CsvError, parse, type Info } from 'csv-parse/sync'
import { refuse, Problems, type Outcome } from './problems.ts'
import { MAX_INPUT_BYTES, MAX_TRADES, none, tooLarge, tooMany, TRADE_COLUMNS, TradeReader, type Dataset, type TradeColumn } from './trades.ts'

const COLUMNS = `Use exactly these columns, in any order: ${TRADE_COLUMNS.join(', ')}.`
type Line = { record: string[]; info: Info }

/** Every column once and nothing else. Names are not guessed, because a wrong guess would give wrong results. */
function checkHeader(header: string[]): Problems {
  const problems = new Problems()
  const only = header.length === 1 ? header[0]! : ''
  if (/[;\t|]/.test(only)) {
    problems.add({ code: 'wrong_separator', path: '', message: 'The columns are not separated by commas.', remedy: 'Save the file again as CSV with commas. Some spreadsheets use a semicolon, depending on the region.', row: 1 })
    return problems
  }
  const seen = new Set<string>()
  for (const [index, name] of header.entries()) {
    if (!(TRADE_COLUMNS as readonly string[]).includes(name)) problems.add({ code: 'unknown_column', path: '', message: `Column ${index + 1} has a name that is not known.`, remedy: COLUMNS, row: 1 })
    else if (seen.has(name)) problems.add({ code: 'repeated_column', path: '', message: `Column ${index + 1} repeats the name of an earlier column.`, remedy: COLUMNS, row: 1, column: name })
    seen.add(name)
  }
  for (const column of TRADE_COLUMNS) if (!seen.has(column)) problems.add({ code: 'missing_column', path: '', message: 'A column is missing.', remedy: COLUMNS, row: 1, column })
  return problems
}

/** Reads a CSV file's text or bytes. The separator is a comma, and only completely empty lines are skipped. */
export function readTradesCsv(input: string | Uint8Array): Outcome<Dataset> {
  if (input.length > MAX_INPUT_BYTES) return tooLarge()
  let text: string
  if (typeof input === 'string') {
    if (new TextEncoder().encode(input).length > MAX_INPUT_BYTES) return tooLarge()
    text = input.startsWith('\uFEFF') ? input.slice(1) : input
  } else {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(input) } catch { return refuse('not_text', '', 'The file is not UTF-8 text.', 'Save it again as CSV with the encoding UTF-8.') }
  }
  if (text.includes('\r') && !text.includes('\n')) return refuse('wrong_line_ends', '', 'The lines of this file end in an old way that is not read here.', 'Save it again as CSV with the encoding UTF-8.')
  let lines: Line[]
  try {
    // One line more than allowed is enough to know that there are too many.
    lines = parse(text, { delimiter: ',', record_delimiter: ['\r\n', '\n'], relax_column_count: true, skip_empty_lines: true, info: true, to: MAX_TRADES + 2 }) as unknown as Line[]
  } catch (error) {
    if (!(error instanceof CsvError)) throw error
    const row = typeof error['lines'] === 'number' ? { row: error['lines'] } : {}
    return { ok: false, total: 1, issues: [{ code: 'bad_quoting', path: '', message: 'A quotation mark is in the wrong place or never closed, so the file cannot be read from here on.', remedy: 'Put quotation marks only around a whole value, and write a quotation mark inside a value twice.', ...row }] }
  }
  const [header, ...rows] = lines
  if (!header) return none()
  const problems = checkHeader(header.record)
  if (problems.total) return problems.refuse()
  if (rows.length > MAX_TRADES) return tooMany()
  const reader = new TradeReader()
  // Counted here, because the parser counts a line break inside quotation marks as two on Windows.
  const breaks = (record: string[]): number => record.reduce((sum, cell) => sum + cell.split('\n').length - 1, 0)
  let inside = breaks(header.record)
  for (const [index, { record, info }] of rows.entries()) {
    const line = index + 2 + info.empty_lines + inside
    inside += breaks(record)
    if (record.length !== header.record.length) {
      reader.skip((path) => ({ code: 'wrong_column_count', path, message: `This row has ${record.length} ${record.length === 1 ? 'value' : 'values'} instead of ${header.record.length}.`, remedy: 'Give every row one value for each column. A comma inside a number also splits it.', row: line }))
      continue
    }
    reader.add(Object.fromEntries(record.map((cell, index) => [header.record[index], cell])) as Record<TradeColumn, string>, line)
  }
  return reader.finish()
}
