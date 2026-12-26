import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildCaseFile, serializeCaseFile, type CaseFile, type CaseInput, type Department, type IssueCode } from '../packages/casefile/src/index.ts'
import { CASEFILE, digests } from './files.ts'

const T0 = '2026-12-23T12:00:00Z'
const T1 = '2026-12-24T12:00:00Z'
const T2 = '2026-12-25T12:00:00Z'
const simulated = { type: 'simulated' } as const
const supplied = { type: 'supplied' } as const
const about = { provenance: simulated, asset: 'EXAMPLE', currency: 'USD' }
const lot = { ...about, quantity: '10' }

const purchase = (cost: string, extra = {}) => ({ id: 'buy', kind: 'purchase' as const, ...lot, cost, fees_included: '0', purchased_at: T0, ...extra })
const sale = (proceeds: string, extra = {}) => ({ id: 'sell', kind: 'sale' as const, ...lot, proceeds, fees_deducted: '0', sold_at: T1, ...extra })
const valuation = (value: string, extra = {}) => ({ id: 'later', kind: 'valuation' as const, ...lot, value, observed_at: T2, ...extra })
const price = (point: 'before' | 'entry' | 'after', amount: string, observed_at: string) => ({ id: point, kind: 'price' as const, ...about, point, price: amount, observed_at })
const position = (id: string, asset: string, value: string, extra = {}) => ({ id, kind: 'position' as const, ...about, asset, value, observed_at: T2, ...extra })
const shock = (id: string, asset: string, change_pct: string) => ({ id, kind: 'shock' as const, provenance: simulated, asset, change_pct })
const rule = <Name extends 'min_gain' | 'max_loss' | 'max_prior_rise' | 'max_stress_loss'>(name: Name, threshold_pct: string, extra = {}) => ({ id: 'rule', kind: 'rule' as const, provenance: simulated, rule: name, threshold_pct, declared_at: T0, ...extra })
const run = [price('before', '2', T0), price('entry', '10', T1), price('after', '6', '2026-12-24T18:00:00Z')]

type Spec = { note: string } & { [Name in Department]: Pick<CaseInput<Name>, 'department' | 'evidence'> & Partial<Pick<CaseInput, 'subject'>> }[Department]
const VALID: Record<string, Spec> = {
  'paperhands-later-higher': { note: 'Sold with a gain, worth more a day later. No rule, so no conviction.', department: 'PAPERHANDS', evidence: [purchase('1000'), sale('1250'), valuation('1800')] },
  'paperhands-later-lower': { note: 'Sold with a gain and avoided a later fall.', department: 'PAPERHANDS', evidence: [purchase('1000'), sale('1250'), valuation('900')] },
  'paperhands-no-later-value': { note: 'No later value, so the evidence is insufficient.', department: 'PAPERHANDS', evidence: [purchase('1000'), sale('1250')] },
  'paperhands-rule-broken': { note: 'Declared a 50% minimum gain and sold at 25%.', department: 'PAPERHANDS', evidence: [purchase('1000'), sale('1250'), valuation('1800'), rule('min_gain', '50')] },
  'paperhands-rule-kept': { note: 'Declared a 25% minimum gain and sold at exactly 25%. Meeting the limit keeps the rule.', department: 'PAPERHANDS', evidence: [purchase('1000'), sale('1250'), valuation('1800'), rule('min_gain', '25')] },
  'paperhands-rule-broken-no-later-value': { note: 'Declared a 50% minimum gain and sold at 25%. No later value, so the verdict is open, but the rule can be judged without it.', department: 'PAPERHANDS', evidence: [purchase('1000'), sale('1250'), rule('min_gain', '50')] },
  'paperhands-supplied': { note: 'Supplied evidence with fees and small decimals, plus one checked value.', department: 'PAPERHANDS', subject: { type: 'self', alias: 'Anonymous' }, evidence: [
    purchase('100.25', { provenance: supplied, quantity: '0.000000000000000001', fees_included: '0.25' }), sale('99.999999999999999999', { provenance: supplied, quantity: '0.000000000000000001', fees_deducted: '0.1' }),
    valuation('100', { provenance: { type: 'checked', source: 'Example exchange statement', checked_at: T2 }, quantity: '0.000000000000000001' })] },
  'paperhands-markup-as-text': { note: 'Labels that look like markup. Show them as plain text.', department: 'PAPERHANDS', subject: { type: 'fictional', alias: '<img src=x onerror=alert(1)>' }, evidence: [
    purchase('1000', { asset: '<b>BOLD</b>' }), sale('1250', { asset: '<b>BOLD</b>' }), valuation('1800', { asset: '<b>BOLD</b>' })] },
  'bagholder-loss': { note: 'Down 60%, needs a 150% rise.', department: 'BAGHOLDER', evidence: [purchase('1000'), valuation('400')] },
  'bagholder-repeating-percent': { note: 'Needs 233.33...%, recorded as 233.3333 and marked as rounded.', department: 'BAGHOLDER', evidence: [purchase('1000'), valuation('300')] },
  'bagholder-total-loss': { note: 'Worth zero. No finite rise gets back to cost.', department: 'BAGHOLDER', evidence: [purchase('12000', { quantity: '1000', currency: 'CREDITS' }), valuation('0', { quantity: '1000', currency: 'CREDITS' })] },
  'bagholder-in-profit': { note: 'Above cost, so no recovery is needed.', department: 'BAGHOLDER', evidence: [purchase('1000'), valuation('1100')] },
  'bagholder-no-valuation': { note: 'No current value, so the evidence is insufficient.', department: 'BAGHOLDER', evidence: [purchase('1000')] },
  'bagholder-rule-broken': { note: 'Declared a 20% maximum loss and held to 60%.', department: 'BAGHOLDER', evidence: [purchase('1000'), valuation('400'), rule('max_loss', '20')] },
  'bagholder-rule-declared-later': { note: 'Already holding when a 70% maximum loss was declared, and down 60%. The rule was kept, but it was not the original plan.', department: 'BAGHOLDER', subject: { type: 'self', alias: 'Anonymous' }, evidence: [
    purchase('1000', { provenance: supplied }), valuation('400', { provenance: supplied }), rule('max_loss', '70', { provenance: supplied, declared_at: T1 })] },
  'bagholder-owner-not-stated': { note: 'Real numbers, and nobody said whose they are. This is the one kind of file that needs version 1.1.', department: 'BAGHOLDER', subject: { type: 'unstated', alias: 'Anonymous' }, evidence: [purchase('1000', { provenance: supplied }), valuation('400', { provenance: supplied })] },
  'exitliquidity-after-run-up': { note: 'Entered after a 400% rise, then fell 40%.', department: 'EXITLIQUIDITY', evidence: run },
  'exitliquidity-no-earlier-price': { note: 'No price before the entry, so the evidence is insufficient.', department: 'EXITLIQUIDITY', evidence: run.slice(1) },
  'exitliquidity-no-later-price': { note: 'No price after the entry, so the evidence is insufficient.', department: 'EXITLIQUIDITY', evidence: run.slice(0, 2) },
  'exitliquidity-rule-broken': { note: 'Declared a limit of 100% prior rise and entered after 400%.', department: 'EXITLIQUIDITY', evidence: [...run, rule('max_prior_rise', '100')] },
  'exitliquidity-rule-kept-no-later-price': { note: 'Declared a limit of 400% prior rise and entered after exactly 400%. No later price, so the verdict is open, but the rule can be judged without it.', department: 'EXITLIQUIDITY', evidence: [...run.slice(0, 2), rule('max_prior_rise', '400')] },
  'portfolio-stress-one-to-zero': { note: 'The larger of two positions goes to zero.', department: 'PORTFOLIO_STRESS', evidence: [position('a', 'A', '6000'), position('b', 'B', '4000'), shock('shock-a', 'A', '-100')] },
  'portfolio-stress-no-shocks': { note: 'No shocks, so the portfolio is unchanged.', department: 'PORTFOLIO_STRESS', evidence: [position('cash', 'CREDITS', '12000', { currency: 'CREDITS' })] },
  'portfolio-stress-rule-kept': { note: 'Declared a 60% limit and lost exactly 60%.', department: 'PORTFOLIO_STRESS', evidence: [position('a', 'A', '6000'), position('b', 'B', '4000'), shock('shock-a', 'A', '-100'), rule('max_stress_loss', '60')] }
}

function make(name: string, { note: _, ...spec }: Spec): CaseFile {
  const result = buildCaseFile({ subject: { type: 'fictional', alias: 'Example Trader' }, ...spec, case_id: `FIXTURE-${name.toUpperCase()}`, generated_at: T2, producer: { name: 'fixtures', version: '1.0.0' } } as CaseInput)
  if (!result.ok) throw new Error(`${name}: ${JSON.stringify(result.issues)}`)
  return result.value
}

type Change = (file: any) => unknown
const INVALID: Record<string, { from: string; code: IssueCode; path: string; note: string; change: Change }> = {
  'paperhands-amount-as-number': { from: 'paperhands-later-higher', code: 'schema', path: '/evidence/0/cost', note: 'Amounts must be text.', change: (f) => { f.evidence[0].cost = 1000 } },
  'paperhands-amount-with-exponent': { from: 'paperhands-later-higher', code: 'schema', path: '/evidence/0/cost', note: 'Exponents are refused.', change: (f) => { f.evidence[0].cost = '1e3' } },
  'paperhands-amount-trailing-zero': { from: 'paperhands-later-higher', code: 'schema', path: '/evidence/0/cost', note: 'Each amount has one spelling.', change: (f) => { f.evidence[0].cost = '1000.00' } },
  'paperhands-negative-quantity': { from: 'paperhands-later-higher', code: 'schema', path: '/evidence/0/quantity', note: 'A quantity is above zero.', change: (f) => { f.evidence[0].quantity = '-10' } },
  'paperhands-zero-cost': { from: 'paperhands-later-higher', code: 'schema', path: '/evidence/0/cost', note: 'A zero basis has no percentage.', change: (f) => { f.evidence[0].cost = '0' } },
  'paperhands-missing-field': { from: 'paperhands-later-higher', code: 'schema', path: '/evidence/1', note: 'A required field is absent.', change: (f) => { delete f.evidence[1].fees_deducted } },
  'paperhands-unknown-field': { from: 'paperhands-later-higher', code: 'schema', path: '', note: 'Unknown fields are refused.', change: (f) => { f.comment = 'extra' } },
  'paperhands-evidence-without-kind': { from: 'paperhands-later-higher', code: 'schema', path: '/evidence/0', note: 'Evidence must name its own kind.', change: (f) => { delete f.evidence[0].kind } },
  'paperhands-hidden-characters': { from: 'paperhands-later-higher', code: 'schema', path: '/subject/alias', note: 'Direction-changing characters are refused.', change: (f) => { f.subject.alias = 'Example\u202Eredart' } },
  'paperhands-impossible-date': { from: 'paperhands-later-higher', code: 'invalid_time', path: '/evidence/0/purchased_at', note: '30 February does not exist.', change: (f) => { f.evidence[0].purchased_at = '2026-02-30T12:00:00Z' } },
  'paperhands-local-time': { from: 'paperhands-later-higher', code: 'schema', path: '/evidence/0/purchased_at', note: 'Times are UTC.', change: (f) => { f.evidence[0].purchased_at = '2026-12-23T07:00:00-05:00' } },
  'paperhands-sold-before-bought': { from: 'paperhands-later-higher', code: 'out_of_order', path: '/evidence/1/sold_at', note: 'Time order is wrong.', change: (f) => { f.evidence[1].sold_at = '2026-12-22T12:00:00Z' } },
  'paperhands-other-currency': { from: 'paperhands-later-higher', code: 'mismatched_currency', path: '/evidence/2/currency', note: 'Nothing is converted.', change: (f) => { f.evidence[2].currency = 'EUR' } },
  'paperhands-other-quantity': { from: 'paperhands-later-higher', code: 'mismatched_quantity', path: '/evidence/2/quantity', note: 'Quantities must be equal.', change: (f) => { f.evidence[2].quantity = '11' } },
  'paperhands-two-purchases': { from: 'paperhands-later-higher', code: 'duplicate_evidence', path: '/evidence/3', note: 'Only one purchase is allowed.', change: (f) => f.evidence.push({ ...f.evidence[0], id: 'buy2' }) },
  'paperhands-repeated-id': { from: 'paperhands-later-higher', code: 'duplicate_id', path: '/evidence/1/id', note: 'Evidence ids are unique.', change: (f) => { f.evidence[1].id = 'buy' } },
  'paperhands-fees-above-cost': { from: 'paperhands-later-higher', code: 'fees_exceed_cost', path: '/evidence/0/fees_included', note: 'Fees are part of the cost.', change: (f) => { f.evidence[0].fees_included = '1000.01' } },
  'paperhands-future-evidence': { from: 'paperhands-supplied', code: 'future_evidence', path: '/evidence/2/observed_at', note: 'Real evidence cannot come from the future.', change: (f) => { f.evidence[2].observed_at = '2026-12-26T12:00:00Z' } },
  'paperhands-changed-profit': { from: 'paperhands-later-higher', code: 'findings_mismatch', path: '/findings', note: 'The profit was edited by hand.', change: (f) => { f.findings[0].profit = '9250' } },
  'paperhands-conviction-without-rule': { from: 'paperhands-later-higher', code: 'verdict_mismatch', path: '/verdict', note: 'A later gain alone never convicts.', change: (f) => { f.verdict.decision = 'GUILTY' } },
  'paperhands-conviction-without-evidence': { from: 'paperhands-no-later-value', code: 'verdict_mismatch', path: '/verdict', note: 'Missing evidence never convicts.', change: (f) => { f.verdict.decision = 'GUILTY' } },
  'paperhands-rule-declared-late': { from: 'paperhands-rule-broken', code: 'out_of_order', path: '/evidence/3/declared_at', note: 'A rule made after the sale does not count.', change: (f) => { f.evidence[3].declared_at = '2026-12-25T00:00:00Z' } },
  'bagholder-no-purchase': { from: 'bagholder-loss', code: 'missing_evidence', path: '/evidence', note: 'The purchase is absent.', change: (f) => f.evidence.shift() },
  'bagholder-finite-recovery-from-zero': { from: 'bagholder-total-loss', code: 'findings_mismatch', path: '/findings', note: 'No finite rise recovers from zero.', change: (f) => { f.findings[1].outcome = 'required'; f.findings[1].recovery_pct = '100' } },
  'bagholder-unmarked-rounding': { from: 'bagholder-repeating-percent', code: 'findings_mismatch', path: '/findings', note: 'A rounded value must say so.', change: (f) => { f.findings[1].rounded = [] } },
  'bagholder-wrong-rule': { from: 'bagholder-rule-broken', code: 'wrong_rule', path: '/evidence/2/rule', note: 'This rule belongs to another department.', change: (f) => { f.evidence[2].rule = 'min_gain' } },
  'exitliquidity-prices-out-of-order': { from: 'exitliquidity-after-run-up', code: 'out_of_order', path: '/evidence/0/observed_at', note: 'The first price is later than the entry.', change: (f) => { f.evidence[0].observed_at = T2 } },
  'exitliquidity-zero-first-price': { from: 'exitliquidity-after-run-up', code: 'zero_basis', path: '/evidence/0/price', note: 'A rise from zero has no percentage.', change: (f) => { f.evidence[0].price = '0' } },
  'exitliquidity-other-asset': { from: 'exitliquidity-after-run-up', code: 'mismatched_asset', path: '/evidence/2/asset', note: 'Prices must be for one asset.', change: (f) => { f.evidence[2].asset = 'OTHER' } },
  'portfolio-stress-leverage': { from: 'portfolio-stress-one-to-zero', code: 'schema', path: '/evidence/0', note: 'Leverage is not supported.', change: (f) => { f.evidence[0].leverage = '3' } },
  'portfolio-stress-unknown-asset': { from: 'portfolio-stress-one-to-zero', code: 'unknown_asset', path: '/evidence/2/asset', note: 'The shock names an asset that is not held.', change: (f) => { f.evidence[2].asset = 'C' } },
  'portfolio-stress-repeated-shock': { from: 'portfolio-stress-one-to-zero', code: 'duplicate_asset', path: '/evidence/3/asset', note: 'One shock per asset.', change: (f) => f.evidence.push({ ...f.evidence[2], id: 'shock-a2' }) },
  'portfolio-stress-below-minus-100': { from: 'portfolio-stress-one-to-zero', code: 'out_of_range', path: '/evidence/2/change_pct', note: 'A holding cannot lose more than everything.', change: (f) => { f.evidence[2].change_pct = '-100.0001' } },
  'portfolio-stress-worth-nothing': { from: 'portfolio-stress-no-shocks', code: 'zero_basis', path: '/evidence', note: 'A portfolio worth zero has no percentage.', change: (f) => { f.evidence[0].value = '0' } },
  'unknown-department': { from: 'paperhands-later-higher', code: 'schema', path: '', note: 'The department does not exist.', change: (f) => { f.department = 'SMALLCLAIMS' } },
  'newer-major-version': { from: 'paperhands-later-higher', code: 'unsupported_version', path: '/schema_version', note: 'This reader does not know version 2.', change: (f) => { f.schema_version = '2.0' } },
  'newer-minor-version': { from: 'paperhands-later-higher', code: 'unsupported_version', path: '/schema_version', note: 'New minor versions need a reader that was tested with them.', change: (f) => { f.schema_version = '1.2' } },
  'bagholder-owner-not-stated-in-1-0': { from: 'bagholder-owner-not-stated', code: 'schema', path: '/subject/type', note: 'Version 1.0 has no value for an owner nobody stated.', change: (f) => { f.schema_version = '1.0' } },
  'newer-method': { from: 'paperhands-later-higher', code: 'unsupported_method', path: '/methodology', note: 'Findings from an unknown method cannot be rechecked.', change: (f) => { f.methodology.version = '2.0.0' } },
  'other-json': { from: 'paperhands-later-higher', code: 'not_a_case_file', path: '', note: 'Valid JSON, but not a Case File.', change: (f) => { f.schema = 'something.else' } }
}

const out = join(CASEFILE, 'fixtures')
for (const folder of ['valid', 'invalid']) {
  mkdirSync(join(out, folder), { recursive: true })
  for (const name of readdirSync(join(out, folder))) rmSync(join(out, folder, name))
}
const cases = Object.fromEntries(Object.entries(VALID).map(([name, spec]) => [name, make(name, spec)]))
const manifest = { schema_version: '1.1', valid: [] as object[], invalid: [] as object[] }
for (const [name, file] of Object.entries(cases)) {
  const text = serializeCaseFile(file)
  if (!text.ok) throw new Error(`${name}: ${JSON.stringify(text.issues)}`)
  writeFileSync(join(out, 'valid', `${name}.json`), text.value)
  manifest.valid.push({ file: `valid/${name}.json`, department: file.department, decision: file.verdict.decision, note: VALID[name]!.note })
}
for (const [name, { from, code, path, note, change }] of Object.entries(INVALID)) {
  const copy = structuredClone(cases[from])
  change(copy)
  writeFileSync(join(out, 'invalid', `${name}.json`), `${JSON.stringify(copy, null, 2)}\n`)
  manifest.invalid.push({ file: `invalid/${name}.json`, code, path, note })
}
const base = JSON.stringify(cases['paperhands-later-higher'], null, 2)
writeFileSync(join(out, 'invalid', 'cut-off.json'), base.slice(0, 700))
manifest.invalid.push({ file: 'invalid/cut-off.json', code: 'not_json', path: '', note: 'The file ends early.' })
writeFileSync(join(out, 'invalid', 'repeated-field.json'), base.replace('"cost": "1000"', '"cost": "1",\n      "\\u0063ost": "1000"'))
manifest.invalid.push({ file: 'invalid/repeated-field.json', code: 'duplicate_key', path: '', note: 'The cost appears twice, once with an escaped name.' })
writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
writeFileSync(join(CASEFILE, 'SHA256SUMS'), digests())
console.log(`${manifest.valid.length} valid and ${manifest.invalid.length} invalid fixtures`)
