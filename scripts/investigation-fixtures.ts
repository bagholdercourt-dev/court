import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildInvestigation, parseRules, readTradesCsv, serializeInvestigation, type Investigation, type InvestigationCode, type InvestigationInput } from '../packages/casefile/src/investigation/index.ts'
import { CASEFILE, digests } from './files.ts'

const out = join(CASEFILE, 'fixtures/investigation')
const HEADER = 'trade_id,asset,quote,opened_at,closed_at,quantity,entry_price,exit_price,entry_fee,exit_fee'
const fictional = { subject: { type: 'fictional', alias: 'Example Trader' }, provenance: { type: 'simulated' } } as const

/** The CSV files and rules.json are written by hand. The reports are made from them or from the lines here. */
const CSV = {
  valid: { 'trades.csv': 'Eight made-up trades. Four win, four lose, and fees take 16 of a gain of 26.' },
  invalid: {
    'invalid-bad-time.csv': { code: 'close_not_after_open', path: '/trades/1/closed_at' }, 'invalid-duplicate.csv': { code: 'duplicate_id', path: '/trades/1/trade_id' },
    'invalid-missing-fee.csv': { code: 'missing_value', path: '/trades/1/exit_fee' }, 'invalid-mixed-quote.csv': { code: 'mixed_quote', path: '/trades/1/quote' }
  }
}
const EIGHT = readFileSync(join(out, 'trades.csv'), 'utf8')
const RULES = readFileSync(join(out, 'rules.json'), 'utf8')
const REPORTS: Record<string, { csv: string; rules?: string; note: string } & Pick<InvestigationInput, 'subject' | 'provenance' | 'behavior'>> = {
  'eight-trades': { csv: EIGHT, note: 'The report for trades.csv.', ...fictional },
  'eight-trades-behavior': { csv: EIGHT, behavior: true, note: 'Version 1.1. Holding times, size after a loss and repeat losses, and no rules.', ...fictional },
  'eight-trades-rules': { csv: EIGHT, rules: RULES, note: 'Version 1.1 with rules.json. Five violations in three trades, two of which won.', ...fictional },
  'eight-trades-rule-declared-later': { csv: EIGHT, rules: RULES.replace('2026-11-30T00:00:00Z', '2026-12-01T10:00:00Z'), note: 'The first rule was declared after the fourth trade began. The first four are only compared with it.', ...fictional },
  'one-gain-owner-not-stated': { csv: `${HEADER}\nA1,EXAMPLE,USDC,2026-12-01T00:00:00Z,2026-12-02T00:00:00Z,3,1,1.5,0,0`, note: 'One trade that wins. Nobody said whose it is, and without a loss there is no profit factor.', subject: { type: 'unstated' }, provenance: { type: 'supplied' } },
  'fees-turn-a-gain-into-a-loss': { csv: `${HEADER}\nA1,EXAMPLE,USD,2026-12-01T00:00:00Z,2026-12-01T00:00:00.250Z,1,100,101,1,1`, note: 'The price rises by 1 and the fees are 2. The trade lasts a quarter of a second.', ...fictional },
  'same-moment-and-same-trade': { csv: `${HEADER}\nA2,X,USD,2026-12-01T00:00:00Z,2026-12-01T01:00:00Z,1,3,2,0,0\nA1,X,USD,2026-12-01T00:00:00Z,2026-12-01T01:00:00Z,1,3,2,0,0\nA3,Y,USD,2026-12-01T00:30:00Z,2026-12-01T01:00:00Z,1,3,3,0,0`, note: 'Three trades close together. Two are the same except for their id, and one is flat.', ...fictional },
  'gain-too-small-to-show': { csv: `${HEADER}\nA1,X,USD,2026-12-01T00:00:00Z,2026-12-01T01:00:00Z,0.000000000000000001,0.1,0.2,0,0`, note: 'The gain is shown as 0 and marked as rounded, but the trade still wins.', ...fictional }
}
type Change = { from?: keyof typeof REPORTS; code: InvestigationCode; path: string; note: string; change: (report: any) => void }
const BROKEN: Record<string, Change> = {
  'total-changed': { code: 'findings_mismatch', path: '/findings/1', note: 'The net result was raised from 10 to 9010.', change: (r) => { r.findings[1].net = '9010' } },
  'trade-changed': { code: 'findings_mismatch', path: '/findings/1', note: 'A price was changed, but the results were not.', change: (r) => { r.trades[1].exit_price = '194.2' } },
  'trade-left-out': { code: 'unknown_trade', path: '/findings/2/losses/trade_ids/3', note: 'The largest loss was removed, but a result still names it.', change: (r) => { r.trades.splice(6, 1) } },
  'result-left-out': { code: 'schema', path: '/findings', note: 'One result is missing.', change: (r) => { r.findings.pop() } },
  'same-id-twice': { code: 'duplicate_id', path: '/trades/1/trade_id', note: 'Two trades share an id.', change: (r) => { r.trades[1].trade_id = 'T01' } },
  'wrong-order': { code: 'wrong_order', path: '/trades/1/closed_at', note: 'The first two trades changed places.', change: (r) => { [r.trades[0], r.trades[1]] = [r.trades[1], r.trades[0]] } },
  'closes-before-it-opens': { code: 'close_not_after_open', path: '/trades/0/closed_at', note: 'The first trade closes when it opens.', change: (r) => { r.trades[0].closed_at = r.trades[0].opened_at } },
  'impossible-date': { code: 'invalid_time', path: '/trades/0/opened_at', note: '31 November does not exist.', change: (r) => { r.trades[0].opened_at = '2026-11-31T00:00:00Z' } },
  'closes-after-the-report': { from: 'one-gain-owner-not-stated', code: 'future_trade', path: '/trades/0/closed_at', note: 'A real trade cannot close after the report was made.', change: (r) => { r.trades[0].closed_at = '2027-01-01T00:00:00Z' } },
  'made-up-but-own': { code: 'subject_mismatch', path: '/subject/type', note: 'The trades are made up, but the report calls them the user\'s own.', change: (r) => { r.subject.type = 'self' } },
  'number-not-text': { code: 'schema', path: '/trades/0/quantity', note: 'A quantity is a JSON number.', change: (r) => { r.trades[0].quantity = 10 } },
  'unknown-field': { code: 'schema', path: '', note: 'The report has a field this version does not know.', change: (r) => { r.score = '100' } },
  'newer-version': { code: 'unsupported_version', path: '/schema_version', note: 'A version this reader does not know.', change: (r) => { r.schema_version = '9.0' } },
  'violation-hidden': { from: 'eight-trades-rules', code: 'findings_mismatch', path: '/findings/11', note: 'A violation was moved to the trades that passed.', change: (r) => { const [pass, violation] = r.findings[11].groups; pass.trade_ids.push(violation.trade_ids.pop()) } },
  'rule-date-changed': { from: 'eight-trades-rules', code: 'findings_mismatch', path: '/findings/11', note: 'A rule was moved to a later date, but the results were not.', change: (r) => { r.rules.rules[0].declared_at = '2026-12-01T10:00:00Z' } },
  'rules-left-out': { from: 'eight-trades-rules', code: 'unsupported_method', path: '/methods', note: 'The rules were removed, but not their results.', change: (r) => { delete r.rules } },
  'two-rules-of-one-type': { from: 'eight-trades-rules', code: 'duplicate_rule_type', path: '/rules/rules/1/type', note: 'Two limits for the same thing.', change: (r) => { r.rules.rules[1] = { ...r.rules.rules[0], id: 'R2' } } },
  'rules-in-another-currency': { from: 'eight-trades-rules', code: 'mixed_quote', path: '/rules/rules/0/quote', note: 'The limit is in EUR and the trades are in USD.', change: (r) => { r.rules.rules[0].quote = 'EUR' } },
  'behavior-as-older-version': { from: 'eight-trades-behavior', code: 'unsupported_method', path: '/methods', note: 'Version 1.0 has no results about behavior.', change: (r) => { r.schema_version = '1.0' } },
  'newer-method': { code: 'unsupported_method', path: '/methods', note: 'A method version this reader cannot recheck.', change: (r) => { r.methods[0].version = '9.0.0' } },
  'case-file': { code: 'not_an_investigation', path: '', note: 'The name of a Case File.', change: (r) => { r.schema = 'bagholdercourt.case' } }
}

for (const name of readdirSync(out)) if (name.endsWith('.json') && name !== 'rules.json') rmSync(join(out, name))
const manifest = {
  schema_versions: ['1.0', '1.1'],
  rules: 'rules.json',
  csv: { valid: Object.entries(CSV.valid).map(([file, note]) => ({ file, note })), invalid: Object.entries(CSV.invalid).map(([file, expected]) => ({ file, ...expected })) },
  valid: [] as object[], invalid: [] as object[]
}
const reports: Record<string, Investigation> = {}
for (const [name, { csv, note, subject, provenance, behavior, rules }] of Object.entries(REPORTS)) {
  const dataset = readTradesCsv(csv)
  if (!dataset.ok) throw new Error(`${name}: ${JSON.stringify(dataset.issues)}`)
  const set = rules === undefined ? undefined : parseRules(rules, dataset.value.quote)
  if (set && !set.ok) throw new Error(`${name}: ${JSON.stringify(set.issues)}`)
  const report = buildInvestigation({ dataset: dataset.value, subject, provenance, report_id: `FIXTURE-${name.toUpperCase()}`, generated_at: '2026-12-25T12:00:00Z', producer: { name: 'fixtures', version: '1.0.0' }, ...(behavior ? { behavior } : {}), ...(set ? { rules: set.value } : {}) })
  const text = report.ok ? serializeInvestigation(report.value) : report
  if (!report.ok || !text.ok) throw new Error(`${name}: ${JSON.stringify(text)}`)
  reports[name] = report.value
  writeFileSync(join(out, `${name}.json`), text.value)
  manifest.valid.push({ file: `${name}.json`, schema_version: report.value.schema_version, trades: report.value.trades.length, note })
}
for (const [name, { from = 'eight-trades', code, path, note, change }] of Object.entries(BROKEN)) {
  const copy = structuredClone(reports[from])
  change(copy)
  writeFileSync(join(out, `broken-${name}.json`), `${JSON.stringify(copy, null, 2)}\n`)
  manifest.invalid.push({ file: `broken-${name}.json`, code, path, note })
}
writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
writeFileSync(join(CASEFILE, 'SHA256SUMS'), digests())
console.log(`${manifest.valid.length} valid and ${manifest.invalid.length} broken reports`)
