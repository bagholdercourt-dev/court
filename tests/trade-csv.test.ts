import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { MAX_INPUT_BYTES, MAX_TRADES, readTradeList, readTradesCsv, TRADE_COLUMNS } from '../packages/casefile/src/investigation/index.ts'
import { readTime } from '../packages/casefile/src/investigation/values.ts'
import { CASEFILE } from '../scripts/files.ts'
import { csv, EIGHT, good, HEADER, problems, row, type Row } from './trade-helpers.ts'

const read = (text: string | Uint8Array): string[] => problems(readTradesCsv(text))
const change = (field: keyof Row, value: string): string[] => read(csv([{ [field]: value }]))
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const list = (text: string): Row[] => { const [header, ...rows] = text.trim().split('\n').map((line) => line.split(',')); return rows.map((cells) => Object.fromEntries(header!.map((name, index) => [name, cells[index]])) as Row) }

test('the same trades give the same dataset however they are written', () => {
  const expected = good(EIGHT)
  assert.equal(expected.trades.length, 8)
  assert.equal(expected.quote, 'USD')
  assert.deepEqual(expected.rows, [2, 3, 4, 5, 6, 7, 8, 9])
  const lines = EIGHT.trim().split('\n')
  const same: Record<string, string | Uint8Array> = {
    'bytes': bytes(EIGHT),
    'byte order mark': `\uFEFF${EIGHT}`,
    'byte order mark in bytes': bytes(`\uFEFF${EIGHT}`),
    'Windows line ends': EIGHT.replaceAll('\n', '\r\n'),
    'both kinds of line ends': EIGHT.replace('\n', '\r\n'),
    'no last line end': EIGHT.trim(),
    'every value quoted': lines.map((line) => line.split(',').map((cell) => `"${cell}"`).join(',')).join('\n'),
    'other column order': lines.map((line) => line.split(',').reverse().join(',')).join('\n'),
    'New York time': EIGHT.replaceAll(/2026-12-01T(\d\d):(\d\d):00Z/g, (_, hour, minute) => `${new Date(Date.UTC(2026, 11, 1, Number(hour) - 5, Number(minute))).toISOString().slice(0, 19)}-05:00`),
    'zeros that change nothing': EIGHT.replaceAll(',100,', ',0100.00,').replaceAll(',1,1', ',1.0,01')
  }
  for (const [name, text] of Object.entries(same)) assert.deepEqual(good(text), expected, name)
  const shuffled = good([lines[0], ...lines.slice(1).reverse()].join('\n'))
  assert.deepEqual([shuffled.trades, shuffled.rows], [expected.trades, [9, 8, 7, 6, 5, 4, 3, 2]])
  assert.deepEqual(good(`\n${EIGHT.replaceAll('\n', '\n\n')}`).rows, [4, 6, 8, 10, 12, 14, 16, 18], 'empty lines are skipped but still counted')
  const asList = readTradeList(list(EIGHT))
  assert.deepEqual(asList, { ok: true, value: { ...expected, rows: [1, 2, 3, 4, 5, 6, 7, 8] } })
})

test('the four broken examples are refused as a whole, and say where and how to fix it', () => {
  for (const [name, code, column] of [['bad-time', 'close_not_after_open', 'closed_at'], ['duplicate', 'duplicate_id', 'trade_id'], ['missing-fee', 'missing_value', 'exit_fee'], ['mixed-quote', 'mixed_quote', 'quote']]) {
    const result = readTradesCsv(readFileSync(join(CASEFILE, `fixtures/investigation/invalid-${name}.csv`)))
    assert.ok(!result.ok)
    assert.deepEqual(Object.keys(result).sort(), ['issues', 'ok', 'total'], 'no results next to errors')
    assert.equal(result.total, 1)
    const [issue] = result.issues
    assert.deepEqual([issue!.code, issue!.path, issue!.row, issue!.column], [code, `/trades/1/${column}`, 3, column])
    assert.ok(issue!.message && issue!.remedy)
  }
})

test('every kind of broken file is named', () => {
  const [first, second] = csv([{}, { trade_id: 'T02' }]).split('\n').slice(1) as [string, string]
  const cases: [string, string | Uint8Array, string[]][] = [
    ['nothing', '', ['empty_dataset']],
    ['only empty lines', '\n\n\r\n', ['empty_dataset']],
    ['only a header', HEADER, ['empty_dataset']],
    ['not UTF-8', new Uint8Array([0xff, 0xfe, 0x74]), ['not_text']],
    ['semicolons', csv([{}]).replaceAll(',', ';'), ['wrong_separator 1']],
    ['tabs', csv([{}]).replaceAll(',', '\t'), ['wrong_separator 1']],
    ['column missing', csv([{}]).replaceAll(/,[^,\n]*$/gm, ''), ['missing_column 1 exit_fee']],
    ['column twice', csv([{}]).replace('exit_fee', 'entry_fee'), ['repeated_column 1 entry_fee', 'missing_column 1 exit_fee']],
    ['column too many', csv([{}]).replaceAll(/$/gm, ',note'), ['unknown_column 1']],
    ['other capitals', csv([{}]).replace('asset', 'Asset'), ['unknown_column 1', 'missing_column 1 asset']],
    ['space in the header', csv([{}]).replace(',asset', ', asset'), ['unknown_column 1', 'missing_column 1 asset']],
    ['no header', first, [...Array<string>(10).fill('unknown_column 1'), ...TRADE_COLUMNS.map((column) => `missing_column 1 ${column}`)]],
    ['short row', [HEADER, first, second.replace(/,1$/, '')].join('\n'), ['wrong_column_count 3']],
    ['long row', [HEADER, `${first},1`, second].join('\n'), ['wrong_column_count 2']],
    ['comma in a number', csv([{ entry_price: '1,000' }]), ['wrong_column_count 2']],
    ['a line of spaces', [HEADER, first, '   '].join('\n'), ['wrong_column_count 3']],
    ['only commas', [HEADER, first, ',,,,,,,,,'].join('\n'), TRADE_COLUMNS.map((column) => `missing_value 3 ${column}`)],
    ['quote never closed', [HEADER, first.replace('ALFA', '"ALFA')].join('\n'), ['bad_quoting 2']],
    ['quote inside a value', [HEADER, first, second.replace('ALFA', 'AL"FA')].join('\n'), ['bad_quoting 3']],
    ['text after a quote', [HEADER, first.replace('ALFA', '"ALFA"x')].join('\n'), ['bad_quoting 2']],
    ['old line ends', csv([{}]).replaceAll('\n', '\r'), ['wrong_line_ends']]
  ]
  for (const [name, text, expected] of cases) assert.deepEqual(read(text).slice(0, 20), expected.slice(0, 20), name)
  assert.deepEqual(read(csv([{ asset: '"AL\r\nFA"' }, { trade_id: 'T02', quantity: '0' }])), ['invalid_text 2 asset', 'not_positive 4 quantity'], 'a line break inside a value moves the lines after it')
})

test('one wrong value is found in its field', () => {
  for (const value of ['', ' 1', '1 ', '+1', '-1', '-0', '1e3', '.5', '5.', 'NaN', 'Infinity', '0x10', '1.2.3', '١', '$5', '=1+1', '1_000']) {
    for (const field of ['quantity', 'entry_price', 'exit_price', 'entry_fee', 'exit_fee'] as const) assert.deepEqual(change(field, value), [`${value === '' ? 'missing_value' : 'invalid_number'} 2 ${field}`], `${field} ${value}`)
  }
  for (const field of ['quantity', 'entry_price'] as const) for (const value of ['0', '0.000']) assert.deepEqual(change(field, value), [`not_positive 2 ${field}`])
  for (const field of ['exit_price', 'entry_fee', 'exit_fee'] as const) assert.deepEqual(change(field, '0'), [])
  for (const value of ['usd', 'U', '1USD', 'USD ', 'A'.repeat(13), '$']) assert.deepEqual(change('quote', value), ['invalid_quote 2 quote'], value)
  for (const value of ['<b>', '=SUM(A1)', '@x', '-A', '.A', 'BTC/USD', 'A B', 'A\u202EB', 'A\u0000B', 'é', 'A:', ':A', 'x'.repeat(65)]) assert.deepEqual(change('asset', value), ['invalid_text 2 asset'], value)
  for (const value of ['A:B', 'x'.repeat(64), 'BTC-USD', '1INCH', 'a.b_c-d']) assert.deepEqual(change('asset', value), [], value)
  for (const value of ['A:B', '-1', '#1', 'x'.repeat(65), 'https://a']) assert.deepEqual(change('trade_id', value), ['invalid_text 2 trade_id'], value)
  assert.deepEqual(read(csv([{ trade_id: 'a' }, { trade_id: 'A' }])), [], 'capital and small letters differ')
})

test('18 digits on each side of the point pass and one more is refused', () => {
  const nines = '9'.repeat(18)
  assert.equal(good(csv([{ quantity: `${nines}.${nines}` }])).trades[0]!.quantity, `${nines}.${nines}`)
  for (const value of [`9${nines}`, `1.${nines}9`, '9'.repeat(41), `0.${'9'.repeat(41)}`]) assert.deepEqual(change('exit_price', value), ['too_many_digits 2 exit_price'], value)
  assert.equal(good(csv([{ quantity: `000${nines}.500000000000000000000` }])).trades[0]!.quantity, `${nines}.5`)
})

test('times are turned into UTC, kept to the millisecond and never moved to another day', () => {
  const time = (text: string): string => { const result = readTime(text); return result.ok ? result.value.text : result.code }
  assert.deepEqual(['2026-12-01T09:30:00-05:00', '2026-12-31T23:30:00-05:00', '2028-02-29T00:00:00+05:30', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.5Z', '2026-12-01T00:00:00.123z', '1999-12-31T23:30:00-01:00', '2026-12-01T00:00:00-00:00'].map(time),
    ['2026-12-01T14:30:00Z', '2027-01-01T04:30:00Z', '2028-02-28T18:30:00Z', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00.500Z', '2026-12-01T00:00:00.123Z', '2000-01-01T00:30:00Z', '2026-12-01T00:00:00Z'])
  for (const text of ['2026-12-01', '2026-12-01T00:00Z', '2026-12-01T00:00:00', '2026-12-01 00:00:00Z', '01.12.2026 00:00', '1764547200', '2026-12-01T00:00:00+0500', '2026-12-01T00:00:00.Z', ' 2026-12-01T00:00:00Z', '2026-02-30T00:00:00Z', '2027-02-29T00:00:00Z', '2026-13-01T00:00:00Z', '2026-00-01T00:00:00Z', '2026-12-01T24:00:00Z', '2026-12-01T23:59:60Z', '2026-12-01T23:60:00Z', '2026-12-01T00:00:00+24:00', '2026-12-01T00:00:00+05:60']) assert.equal(time(text), 'invalid_time', text)
  for (const text of ['2026-12-01T00:00:00.1234Z', '2026-12-01T00:00:00.0000Z']) assert.equal(time(text), 'time_too_precise', text)
  for (const text of ['1999-12-31T23:59:59Z', '2100-01-01T00:00:00Z', '0059-01-01T00:00:00Z', '2099-12-31T23:59:59-01:00', '2000-01-01T00:00:00+01:00']) assert.equal(time(text), 'time_out_of_range', text)
  const open = '2026-12-01T00:00:00.500Z'
  assert.deepEqual(read(csv([{ opened_at: open, closed_at: '2026-12-01T00:00:00.501Z' }])), [])
  for (const closed_at of [open, '2026-12-01T00:00:00Z', '2026-12-01T01:00:00+01:00']) assert.deepEqual(read(csv([{ opened_at: open, closed_at }])), ['close_not_after_open 2 closed_at'], closed_at)
})

test('all problems are counted, twenty are shown, and none repeats the input', () => {
  const result = readTradesCsv(csv(Array.from({ length: 30 }, (_, index) => ({ trade_id: `S${index}`, asset: 'SECRET VALUE', quantity: 'SECRET VALUE' }))))
  assert.ok(!result.ok)
  assert.deepEqual([result.total, result.issues.length, problems(result)[2]], [60, 20, 'invalid_text 3 asset'])
  assert.ok(!JSON.stringify(result).includes('SECRET'))
  for (const text of [`SECRET,${HEADER}\n`, `${HEADER}\n"SECRET"x`, `${HEADER}\nSECRET`, csv([{ quote: 'SECRET!' }, { trade_id: 'SECRET 1' }, { closed_at: 'SECRET' }])]) assert.ok(!JSON.stringify(readTradesCsv(text)).includes('SECRET'), text)
})

test('the limits on bytes and trades are exact', () => {
  const many = (count: number): string => csv(Array.from({ length: count }, (_, index) => ({ trade_id: `T${index}` })))
  assert.equal(good(many(MAX_TRADES)).trades.length, MAX_TRADES)
  assert.deepEqual(read(many(MAX_TRADES + 1)), ['too_many_trades'])
  assert.deepEqual(read('a\n'.repeat(MAX_INPUT_BYTES / 2)), ['unknown_column 1', ...TRADE_COLUMNS.map((column) => `missing_column 1 ${column}`)])
  const base = `${csv([{}])}\n`
  const full = base + '\n'.repeat(MAX_INPUT_BYTES - base.length)
  for (const [text, expected] of [[full, []], [`${full}\n`, ['too_large']]] as const) {
    assert.deepEqual(read(text), expected)
    assert.deepEqual(read(bytes(text)), expected)
  }
  assert.deepEqual(read(`${base}${'é'.repeat(MAX_INPUT_BYTES / 2)}`), ['too_large'], 'bytes count, not characters')
})

test('a list has the same limits as the CSV with the same values', () => {
  assert.deepEqual(problems(readTradeList(Array.from({ length: MAX_TRADES + 1 }, () => row()))), ['too_many_trades'])
  const wide = (last: number) => Array.from({ length: 4096 }, (_, index) => {
    const base = row({ trade_id: String(index).padStart(4, '0') })
    const length = Object.values(base).join(',').length + 1
    return { ...base, exit_fee: `1.${'0'.repeat(512 - length - (index === 0 ? HEADER.length + 1 : 0) - 1 + (index === 4095 ? last : 0))}` }
  })
  const text = (rows: Row[]): string => `${HEADER}\n${rows.map((item) => `${TRADE_COLUMNS.map((column) => item[column]).join(',')}\n`).join('')}`
  for (const [extra, size] of [[0, MAX_INPUT_BYTES], [1, MAX_INPUT_BYTES + 1]] as const) {
    const rows = wide(extra)
    assert.equal(text(rows).length, size)
    assert.deepEqual([problems(readTradeList(rows)), read(text(rows))].map((found) => found.includes('too_large')), [extra === 1, extra === 1])
  }
})

test('a list that contains itself is refused', () => {
  const loop: unknown[] = []
  loop.push(loop)
  assert.deepEqual(problems(readTradeList(loop)), ['schema 1'])
})

test('a list with the wrong shape is refused in plain words', () => {
  const { exit_fee: _, ...noFee } = row()
  const cases: [string, unknown, string[]][] = [
    ['no list', { trades: [] }, ['schema']], ['nothing', undefined, ['schema']], ['empty', [], ['empty_dataset']],
    ['no objects', [null, 'x', []], ['schema 1', 'schema 2', 'schema 3']],
    ['numbers', [{ ...row(), quantity: 10 }], ['invalid_text 1 quantity']],
    ['null', [{ ...row(), exit_fee: null }], ['invalid_text 1 exit_fee']],
    ['field missing', [noFee], ['missing_value 1 exit_fee']],
    ['field too many', [row(), { ...row(), leverage: '5' }], ['unknown_column 2']],
    ['inherited fields', [Object.create(row())], TRADE_COLUMNS.map((column) => `missing_value 1 ${column}`)],
    ['special name', [JSON.parse('{"__proto__": {"trade_id": "T1"}}')], ['unknown_column 1']]
  ]
  for (const [name, input, expected] of cases) assert.deepEqual(problems(readTradeList(input)), expected, name)
  assert.equal(readTradeList([row(), { ...row(), leverage: '5' }]).ok, false)
})
