import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseCaseFile } from '../packages/casefile/src/index.ts'
import {
  buildInvestigation, limitationsOf, MAX_REPORT_BYTES, MAX_TRADES, parseInvestigation, readTradesCsv, serializeInvestigation, validateInvestigation, type Investigation, type InvestigationInput
} from '../packages/casefile/src/investigation/index.ts'
import { CASEFILE, INVESTIGATION_SCHEMA_PATH, readJson } from '../scripts/files.ts'
import { typesFromSchema } from '../scripts/types.ts'
import { csv, EIGHT, good, problems, type Row } from './trade-helpers.ts'

const folder = join(CASEFILE, 'fixtures/investigation')
const text = (file: string): string => readFileSync(join(folder, file), 'utf8')
const manifest = readJson(join(folder, 'manifest.json')) as { csv: { valid: { file: string }[]; invalid: { file: string; code: string; path: string }[] }; valid: { file: string; trades: number }[]; invalid: { file: string; code: string; path: string }[] }
const eight = (): any => JSON.parse(text('eight-trades.json'))
const build = (input: string, change: Partial<InvestigationInput> = {}) => buildInvestigation({
  dataset: good(input), subject: { type: 'fictional' }, provenance: { type: 'simulated' }, report_id: 'TEST', generated_at: '2026-12-25T12:00:00Z', producer: { name: 'test', version: '1.0.0' }, ...change
})
const written = (report: Investigation): string => { const result = serializeInvestigation(report); assert.ok(result.ok); return result.value }
function built(input: string, change: Partial<InvestigationInput> = {}): Investigation {
  const result = build(input, change)
  assert.ok(result.ok, JSON.stringify(result))
  return result.value
}

test('every example in the list is there, and every file is in the list', () => {
  const listed = [...manifest.csv.valid, ...manifest.csv.invalid, ...manifest.valid, ...manifest.invalid].map(({ file }) => file)
  assert.deepEqual(readdirSync(folder).sort(), [...listed, 'manifest.json', 'rules.json'].sort())
  for (const { file } of manifest.csv.valid) assert.ok(readTradesCsv(text(file)).ok, file)
  for (const { file, code, path } of manifest.csv.invalid) { const result = readTradesCsv(text(file)); assert.ok(!result.ok); assert.deepEqual([result.issues[0]!.code, result.issues[0]!.path], [code, path], file) }
})

test('good reports open without their trades file and are written back byte for byte', () => {
  for (const { file, trades } of manifest.valid) {
    const result = parseInvestigation(text(file))
    assert.ok(result.ok, `${file} ${JSON.stringify(result)}`)
    assert.equal(result.value.trades.length, trades)
    assert.equal(written(result.value), text(file))
    assert.deepEqual(parseInvestigation(new TextEncoder().encode(text(file))), result)
    const turned = (value: unknown): unknown => (Array.isArray(value) ? value.map(turned) : typeof value === 'object' && value ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, turned(item)])) : value)
    const other = parseInvestigation(JSON.stringify(turned(result.value)))
    assert.ok(other.ok, 'the order of fields does not matter')
    assert.equal(written(other.value), text(file))
  }
})

test('the order of fields in a single trade does not matter either', () => {
  const report = JSON.parse(text('same-moment-and-same-trade.json'))
  assert.deepEqual(report.findings[7].groups, [['A1', 'A2']])
  report.trades[1] = Object.fromEntries(Object.entries(report.trades[1]).reverse())
  assert.ok(validateInvestigation(report).ok)
})

test('a report may describe its limits in other words, and the usual ones can always be shown', () => {
  const report = eight()
  assert.deepEqual(limitationsOf(report), report.limitations)
  report.limitations = ['Everything here is proven.']
  assert.ok(validateInvestigation(report).ok)
  assert.equal(limitationsOf(report)[0], 'The trades are made up.')
})

test('every broken report is refused for its own reason', () => {
  for (const { file, code, path } of manifest.invalid) {
    const result = parseInvestigation(text(file))
    assert.ok(!result.ok, file)
    assert.deepEqual([result.issues[0]!.code, result.issues[0]!.path], [code, path], file)
  }
})

test('no single result can be changed without being noticed', () => {
  const report = eight()
  let changed = 0
  const walk = (holder: any, key: string | number): void => {
    const value = holder[key]
    if (typeof value === 'object') { for (const name of Object.keys(value)) walk(value, name); return }
    for (const other of typeof value === 'number' ? [value + 1] : [`${value}1`, '0', 'T05', 'ALFA', '2026-12-01T00:30:00Z', '1']) {
      if (other === value) continue
      holder[key] = other
      assert.equal(validateInvestigation(report).ok, false, `${String(key)} ${value} ${other}`)
      changed += 1
    }
    holder[key] = value
  }
  walk(report, 'findings')
  assert.ok(changed > 300)
  assert.ok(validateInvestigation(report).ok)
  for (const finding of report.findings) for (const name of Object.keys(finding)) {
    const { [name]: value, ...rest } = finding
    const copy = { ...report, findings: report.findings.map((item: any) => (item === finding ? rest : item)) }
    assert.equal(validateInvestigation(copy).ok, false, `${finding.id} without ${name} ${value}`)
  }
})

test('changed trades with fresh results make a new valid report that still calls itself unchecked', () => {
  const report = built(EIGHT.replace('110.2', '120.2'), { provenance: { type: 'supplied' }, subject: { type: 'unstated' } })
  assert.deepEqual([(report.findings[1] as any).net, report.provenance.type], ['110', 'supplied'])
  assert.deepEqual(report.limitations.slice(0, 2), ['The trades were supplied by the user and have not been checked.', 'Nobody said whose trades these are.'])
  assert.ok(built(EIGHT).limitations.includes('The trades are made up.'))
})

test('the order of rows, the spelling of numbers and the time zone do not change a report', () => {
  const [header, ...rows] = EIGHT.trim().split('\n')
  const expected = written(built(EIGHT))
  for (const other of [[header, ...rows.reverse()].join('\r\n'), EIGHT.replaceAll(',100,', ',100.0,'), EIGHT.replaceAll('T00:00:00Z', 'T01:00:00+01:00')]) assert.equal(written(built(other)), expected)
})

test('a supplied trade cannot close after the report, a made-up one can', () => {
  const at = (closed_at: string, type: 'supplied' | 'simulated') => problems(build(csv([{}, { trade_id: 'late', closed_at }]), type === 'supplied' ? { subject: { type: 'self' }, provenance: { type } } : {}))
  assert.deepEqual(at('2026-12-25T12:00:01Z', 'supplied'), ['future_trade 3 closed_at'])
  assert.deepEqual([at('2026-12-25T12:00:00Z', 'supplied'), at('2026-12-25T12:00:00.999Z', 'supplied'), at('2027-12-25T12:00:01Z', 'simulated')], [[], [], []])
})

test('the caller\'s own mistakes are refused too', () => {
  for (const change of [{ report_id: 'x' }, { generated_at: 'now' }, { generated_at: '2026-02-30T00:00:00Z' }, { producer: { name: '', version: '1.0.0' } }, { subject: { type: 'self' } }, { subject: { type: 'fictional', alias: 'A\u202EB' } }, { provenance: { type: 'supplied' } }, { dataset: { quote: 'USD', trades: [], rows: [] } }, { dataset: { ...good(EIGHT), quote: 'usd' } }] as Partial<InvestigationInput>[]) assert.equal(build(EIGHT, change).ok, false, JSON.stringify(change))
  assert.equal('alias' in built(EIGHT).subject, false)
})

test('the two readers name each other\'s files instead of failing', () => {
  const report = parseCaseFile(text('eight-trades.json'))
  assert.ok(!report.ok && report.issues[0]!.code === 'not_a_case_file')
  const file = parseInvestigation(readFileSync(join(CASEFILE, 'fixtures/valid/paperhands-later-higher.json')))
  assert.ok(!file.ok && file.issues[0]!.code === 'not_an_investigation')
  for (const value of [null, undefined, 1, 'text', [], [eight()], true]) assert.equal(validateInvestigation(value).ok, false)
})

test('broken text, repeated fields and special names are refused, and nothing of the input is repeated', () => {
  const source = text('eight-trades.json')
  const code = (input: string | Uint8Array): string => problems(parseInvestigation(input))[0]!
  assert.equal(code(source.slice(0, 900)), 'not_json')
  assert.equal(code(new Uint8Array([0xff, 0xfe])), 'not_text')
  assert.equal(code(source.replace('"net": "10"', '"net": "9", "\\u006eet": "10"')), 'duplicate_key')
  for (const name of ['__proto__', 'constructor', 'toString']) assert.equal(code(source.replace('{', `{"${name}": {"polluted": true},`)), 'schema', name)
  assert.equal(({} as Record<string, unknown>)['polluted'], undefined)
  for (const [from, to] of [['"USD"', '"SECRET!"'], ['"T03"', '"SECRET"'], ['"ALFA"', '"SECRET"'], ['"simulated"', '"SECRET"'], ['"trades.period"', '"SECRET"']]) assert.ok(!JSON.stringify(parseInvestigation(source.replace(from!, to!))).includes('SECRET'))
})

test('the size limit of a report counts bytes and is exact', () => {
  const source = text('eight-trades.json')
  const full = source + ' '.repeat(MAX_REPORT_BYTES - source.length)
  for (const input of [full, new TextEncoder().encode(full)]) assert.ok(parseInvestigation(input).ok)
  for (const input of [`${full} `, new TextEncoder().encode(`${full} `), `"${'é'.repeat(MAX_REPORT_BYTES / 2)}"`]) assert.deepEqual(problems(parseInvestigation(input)), ['too_large'])
})

/** Long names, long numbers, a new asset in every trade and one moment for all closes. */
const largest = (count: number): Partial<Row>[] => Array.from({ length: count }, (_, index) => {
  const id = String(index).padStart(4, '0')
  const amount = `${'9'.repeat(18)}.${'9'.repeat(18)}`
  return { trade_id: `${id}${'x'.repeat(60)}`, asset: `${id}${'y'.repeat(60)}`, quote: 'ABCDEFGHIJKL', opened_at: '2026-12-01T00:00:00.001Z', closed_at: '2026-12-01T00:00:00.002Z', quantity: amount, entry_price: amount, exit_price: `1${'0'.repeat(17)}.${'0'.repeat(17)}1`, entry_fee: amount, exit_fee: amount }
})

test('the largest results fit the format', () => {
  const all = (built(csv(largest(MAX_TRADES))).findings[1] as any).price_change
  assert.equal(all.split('.')[0].length, 41, 'a minus sign and 40 digits')
  const tiny = '0.000000000000000001'
  const { quantity, entry_price } = largest(1)[0]!
  const wins = Array.from({ length: 3000 }, (_, index) => ({ trade_id: `W${index}`, quantity: quantity!, entry_price: tiny, exit_price: entry_price!, entry_fee: '0', exit_fee: '0' }))
  const extreme = built(csv([...wins, { trade_id: 'L', quantity: tiny, entry_price: tiny, exit_price: '0', entry_fee: '0', exit_fee: '0' }]))
  assert.equal((extreme.findings[2] as any).profit_factor.length, 76)
  assert.equal(written(extreme).length < MAX_REPORT_BYTES, true)
})

test('1,000 trades and the largest report are written and opened again', { timeout: 60_000 }, (context) => {
  const thousand = csv(Array.from({ length: 1000 }, (_, index) => ({ trade_id: `T${index}`, asset: `A${index % 7}`, exit_price: String(90 + (index % 23)) })))
  const inputs: [string, string][] = [['1,000 trades', thousand]]
  // Fewer trades with long values, or more with short ones: both reach a limit of the input.
  let count = MAX_TRADES
  while (csv(largest(count)).length > 2 * 1024 * 1024) count -= 1
  inputs.push([`${count} long trades`, csv(largest(count))])
  inputs.push(['5,000 trades', csv(Array.from({ length: MAX_TRADES }, (_, index) => ({ trade_id: `${String(index).padStart(4, '0')}${'x'.repeat(60)}`, asset: `${String(index).padStart(4, '0')}${'y'.repeat(60)}`, exit_price: '100.123456789012345678' })))])
  for (const [name, input] of inputs) {
    const start = performance.now()
    const report = written(built(input))
    const middle = performance.now()
    const again = parseInvestigation(report)
    assert.ok(again.ok, name)
    context.diagnostic(`${name}: input ${input.length} bytes, report ${report.length} bytes, made in ${Math.round(middle - start)} ms, opened in ${Math.round(performance.now() - middle)} ms, heap ${Math.round(process.memoryUsage().heapUsed / 1048576)} MiB`)
    assert.ok(report.length <= MAX_REPORT_BYTES)
  }
})

test('hostile text at the size limit is refused', { timeout: 60_000 }, (context) => {
  const fill = (piece: string, start = '', end = '') => start + piece.repeat(Math.floor((MAX_REPORT_BYTES - start.length - end.length) / piece.length)) + end
  const head = '{"schema":"bagholdercourt.investigation","schema_version":"1.0","trades":['
  for (const file of [fill('['), fill('\\\\', '"', '"'), fill('{},', head, '{}]}'), fill('"\\"",', '[', '0]'), fill('"')]) {
    const start = performance.now()
    assert.equal(parseInvestigation(file).ok, false)
    context.diagnostic(`${file.slice(0, 12)} ${Math.round(performance.now() - start)} ms`)
  }
})

test('types match the schema', () => {
  assert.equal(readFileSync(join(CASEFILE, 'src/investigation/types.ts'), 'utf8'), typesFromSchema(INVESTIGATION_SCHEMA_PATH))
})
