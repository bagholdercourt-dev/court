import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildCaseFile, METHODS, parseCaseFile, reviewRule, serializeCaseFile, validateCaseFile, type CaseFile, type CaseInput } from '../packages/casefile/src/index.ts'
import { KEY_ORDER } from '../packages/casefile/src/serialize.ts'
import { CASEFILE, digests, readJson, SCHEMA_PATH } from '../scripts/files.ts'
import { typesFromSchema } from '../scripts/types.ts'

const fixtures = join(CASEFILE, 'fixtures')
const manifest = readJson(join(fixtures, 'manifest.json')) as { valid: { file: string; department: string; decision: string }[]; invalid: { file: string; code: string; path: string }[] }
const load = (name: string): any => readJson(join(fixtures, 'valid', `${name}.json`))
const findings = (name: string): any[] => load(name).findings

test('the results match numbers worked out by hand', () => {
  const [higher, higherLater] = findings('paperhands-later-higher')
  assert.deepEqual([higher.profit, higher.profit_pct, higherLater.difference, higherLater.horizon_seconds], ['250', '25', '550', 86400])
  const [lower, lowerLater] = findings('paperhands-later-lower')
  assert.deepEqual([lower.profit, lowerLater.difference], ['250', '-350'])
  const [supplied, suppliedLater] = findings('paperhands-supplied')
  assert.deepEqual([supplied.profit, supplied.profit_pct, supplied.rounded, suppliedLater.difference], ['-0.250000000000000001', '-0.2494', ['profit_pct'], '0.000000000000000001'])
  const [loss, recovery] = findings('bagholder-loss')
  assert.deepEqual([loss.change, loss.change_pct, recovery.outcome, recovery.recovery_pct, recovery.rounded], ['-600', '-60', 'required', '150', []])
  const [, repeating] = findings('bagholder-repeating-percent')
  assert.deepEqual([repeating.recovery_pct, repeating.rounded], ['233.3333', ['recovery_pct']])
  const [total, never] = findings('bagholder-total-loss')
  assert.deepEqual([total.change, total.change_pct, never.outcome, 'recovery_pct' in never], ['-12000', '-100', 'undefined', false])
  assert.equal(findings('bagholder-in-profit')[1].outcome, 'not_needed')
  const [before, after] = findings('exitliquidity-after-run-up')
  assert.deepEqual([before.change_pct, before.horizon_seconds, after.change_pct, after.horizon_seconds], ['400', 86400, '-40', 21600])
  const [stress] = findings('portfolio-stress-one-to-zero')
  assert.deepEqual([stress.before, stress.after, stress.change, stress.change_pct], ['10000', '4000', '-6000', '-60'])
  const [calm] = findings('portfolio-stress-no-shocks')
  assert.deepEqual([calm.before, calm.after, calm.change_pct], ['12000', '12000', '0'])
})

test('only a declared rule can convict or acquit', () => {
  for (const { file, decision } of manifest.valid) {
    const { evidence } = readJson(join(fixtures, file)) as CaseFile
    const hasRule = (evidence as { kind: string }[]).some((item) => item.kind === 'rule')
    if (decision === 'GUILTY' || decision === 'ACQUITTED') assert.ok(hasRule, file)
    if (!hasRule) assert.ok(decision === 'UNRATED' || decision === 'INSUFFICIENT_EVIDENCE', file)
  }
  const decision = (name: string) => load(name).verdict.decision
  assert.deepEqual(['paperhands-rule-broken', 'paperhands-rule-kept', 'bagholder-rule-broken', 'exitliquidity-rule-broken', 'portfolio-stress-rule-kept', 'paperhands-no-later-value', 'paperhands-later-higher'].map(decision),
    ['GUILTY', 'ACQUITTED', 'GUILTY', 'GUILTY', 'ACQUITTED', 'INSUFFICIENT_EVIDENCE', 'UNRATED'])
})

test('a declared rule still cannot convict when evidence is missing', () => {
  const { case_id, generated_at, producer, subject, evidence } = load('paperhands-rule-broken')
  const result = buildCaseFile({ department: 'PAPERHANDS', case_id, generated_at, producer, subject, evidence: evidence.filter((item: any) => item.kind !== 'valuation') })
  assert.ok(result.ok)
  assert.equal(result.value.verdict.decision, 'INSUFFICIENT_EVIDENCE')
})

test('a rule is reviewed by when it was declared, who says so, and without needing a later price', () => {
  const review = (name: string) => reviewRule(load(name))
  const about = (timing: string, dates: string, ...evidence_refs: string[]) => ({ timing, dates, evidence_refs })
  assert.deepEqual(review('paperhands-later-higher'), { outcome: 'no_rule' })
  assert.deepEqual(review('paperhands-rule-broken'), { outcome: 'broken', ...about('original', 'simulated', 'buy', 'sell', 'rule') })
  assert.deepEqual(review('paperhands-rule-kept'), { outcome: 'kept', ...about('original', 'simulated', 'buy', 'sell', 'rule') })
  assert.deepEqual(review('paperhands-rule-broken-no-later-value'), { outcome: 'broken', ...about('original', 'simulated', 'buy', 'sell', 'rule') })
  assert.deepEqual(review('bagholder-rule-declared-later'), { outcome: 'kept', ...about('retrospective', 'user_declared', 'buy', 'later', 'rule') })
  assert.deepEqual(review('exitliquidity-rule-kept-no-later-price'), { outcome: 'kept', ...about('original', 'simulated', 'before', 'entry', 'rule') })
  assert.deepEqual(review('portfolio-stress-rule-kept'), { outcome: 'kept', ...about('unknown', 'simulated', 'a', 'b', 'shock-a', 'rule') })
})

test('the original plan ends in the second of the purchase', () => {
  const file = load('bagholder-rule-declared-later')
  const timing = (declared_at: string) => {
    const evidence = file.evidence.map((item: any) => (item.kind === 'rule' ? { ...item, declared_at } : item))
    const built = buildCaseFile({ ...file, evidence })
    assert.ok(built.ok)
    const review = reviewRule(built.value)
    assert.ok(review.outcome === 'kept')
    const said = built.value.limitations.some((line) => line.startsWith('The rule was declared after the purchase.'))
    assert.equal(said, review.timing === 'retrospective')
    return review.timing
  }
  assert.deepEqual(['2026-12-01T00:00:00Z', '2026-12-23T12:00:00Z', '2026-12-23T12:00:01Z', '2026-12-25T12:00:00Z'].map(timing), ['original', 'original', 'retrospective', 'retrospective'])
})

test('a missing value is named and never filled in', () => {
  const holding = load('bagholder-rule-broken')
  const entry = load('exitliquidity-rule-broken')
  const without = (file: any, id: string) => {
    const built = buildCaseFile({ ...file, evidence: file.evidence.filter((item: any) => item.id !== id) })
    assert.ok(built.ok)
    return { review: reviewRule(built.value), decision: built.value.verdict.decision, limitations: built.value.limitations }
  }
  assert.deepEqual(without(holding, 'later').review, { outcome: 'cannot_tell', missing: 'valuation', timing: 'original', dates: 'simulated', evidence_refs: ['buy', 'rule'] })
  assert.deepEqual(without(entry, 'before').review, { outcome: 'cannot_tell', missing: 'price.before', timing: 'original', dates: 'simulated', evidence_refs: ['entry', 'rule'] })
  assert.equal(without(holding, 'later').decision, 'INSUFFICIENT_EVIDENCE')
  const waits = 'The verdict covers the whole case and stays open because other evidence is missing. It is not a ruling on the declared rule.'
  assert.ok(!without(holding, 'later').limitations.includes(waits))
  assert.ok(load('paperhands-rule-broken-no-later-value').limitations.includes(waits))
})

test('dates are named after their weakest source and never called verified', () => {
  const file = load('bagholder-rule-declared-later')
  const checked = { type: 'checked', source: 'Example exchange statement', checked_at: '2026-12-25T12:00:00Z' }
  const dates = (purchase: object, rule: object) => {
    const evidence = file.evidence.map((item: any) => (item.kind === 'purchase' ? { ...item, provenance: purchase } : item.kind === 'rule' ? { ...item, provenance: rule } : item))
    const review = reviewRule({ ...file, evidence })
    assert.ok(review.outcome === 'kept')
    return review.dates
  }
  const [supplied, simulated] = [{ type: 'supplied' }, { type: 'simulated' }]
  assert.deepEqual([dates(checked, checked), dates(checked, supplied), dates(supplied, checked), dates(simulated, checked), dates(supplied, simulated)],
    ['source_named', 'user_declared', 'user_declared', 'simulated', 'simulated'])
})

test('the review and the verdict never disagree', () => {
  for (const { file, decision } of manifest.valid) {
    const { outcome } = reviewRule(readJson(join(fixtures, file)))
    if (decision !== 'INSUFFICIENT_EVIDENCE') assert.equal(outcome, { GUILTY: 'broken', ACQUITTED: 'kept', UNRATED: 'no_rule' }[decision], file)
  }
})

test('a verdict uses the exact number, not the rounded one', () => {
  const file = load('bagholder-rule-broken')
  const [purchase, valuation, rule] = file.evidence
  const input: CaseInput = { ...file, evidence: [{ ...purchase, cost: '3' }, { ...valuation, value: '1' }, { ...rule, threshold_pct: '66.6667' }] }
  const result = buildCaseFile(input)
  assert.ok(result.ok)
  assert.equal((result.value.findings[0] as any).change_pct, '-66.6667')
  assert.equal(result.value.verdict.decision, 'ACQUITTED')
})

for (const { file, department, decision } of manifest.valid) {
  test(`reads and rewrites ${file} without changing a byte`, () => {
    const text = readFileSync(join(fixtures, file), 'utf8')
    const result = parseCaseFile(text)
    assert.ok(result.ok, JSON.stringify(result))
    assert.deepEqual([result.value.department, result.value.verdict.decision], [department, decision])
    assert.deepEqual(serializeCaseFile(result.value), { ok: true, value: text })
    const { case_id, generated_at, producer, subject, evidence } = result.value
    assert.deepEqual(buildCaseFile({ department: result.value.department, case_id, generated_at, producer, subject, evidence }), result)
  })
}

for (const { file, code, path } of manifest.invalid) {
  test(`refuses ${file} with ${code}`, () => {
    const result = parseCaseFile(readFileSync(join(fixtures, file)))
    assert.ok(!result.ok)
    assert.deepEqual([result.issues[0]?.code, result.issues[0]?.path], [code, path], JSON.stringify(result.issues))
  })
}

test('files written by the first version open unchanged, with the result they were given', () => {
  const older = Object.entries(readJson(join(import.meta.dirname, 'files-from-0.1.0.json')) as Record<string, CaseFile>)
  assert.equal(older.length, 20)
  for (const [name, file] of older) {
    const text = `${JSON.stringify(file, null, 2)}\n`
    assert.deepEqual(parseCaseFile(text), { ok: true, value: file }, name)
    assert.deepEqual(serializeCaseFile(file), { ok: true, value: text }, name)
    const { outcome } = reviewRule(file)
    if (file.verdict.decision !== 'INSUFFICIENT_EVIDENCE') assert.equal(outcome, { GUILTY: 'broken', ACQUITTED: 'kept', UNRATED: 'no_rule' }[file.verdict.decision], name)
  }
})

test('every department has valid and invalid fixtures', () => {
  for (const department of Object.keys(METHODS)) {
    const prefix = department.toLowerCase().replace('_', '-')
    for (const group of [manifest.valid, manifest.invalid]) assert.ok(group.some(({ file }) => file.includes(`/${prefix}-`)), department)
  }
  const listed = [...manifest.valid, ...manifest.invalid].map(({ file }) => file).sort()
  assert.deepEqual(['invalid', 'valid'].flatMap((folder) => readdirSync(join(fixtures, folder)).map((name) => `${folder}/${name}`)).sort(), listed)
})

test('digests, types and key order match the schema', () => {
  assert.equal(readFileSync(join(CASEFILE, 'SHA256SUMS'), 'utf8'), digests())
  assert.equal(readFileSync(join(CASEFILE, 'src/types.ts'), 'utf8'), typesFromSchema(SCHEMA_PATH))
  const { definitions } = readJson(SCHEMA_PATH) as { definitions: Record<string, { properties?: object }> }
  const keys = new Set(Object.values(definitions).flatMap((definition) => Object.keys(definition.properties ?? {})))
  assert.deepEqual([...keys].filter((key) => !KEY_ORDER.includes(key)), [])
  assert.equal(new Set(KEY_ORDER).size, KEY_ORDER.length)
})

test('an invalid case cannot be written', () => {
  const file = load('paperhands-later-higher')
  file.findings[0].profit = '1'
  assert.equal(serializeCaseFile(file).ok, false)
})

test('a made-up portfolio says so, and files written before that still open', () => {
  const line = 'Some or all of the evidence is simulated.'
  const file = load('portfolio-stress-one-to-zero')
  assert.equal(file.limitations[0], line)
  const older = { ...file, limitations: file.limitations.slice(1) }
  assert.deepEqual(parseCaseFile(JSON.stringify(older)), { ok: true, value: older })

  const supplied = file.evidence.map((item: any) => (item.kind === 'shock' ? item : { ...item, provenance: { type: 'supplied' } }))
  const { department, subject, case_id, generated_at, producer } = file
  const limits = (evidence: any): string[] => {
    const built = buildCaseFile({ department, subject, case_id, generated_at, producer, evidence } as CaseInput)
    assert.ok(built.ok)
    return built.value.limitations
  }
  assert.ok(!limits(supplied).includes(line), 'imagined shocks alone do not make the holdings simulated')
  assert.ok(limits([file.evidence[0], ...supplied.slice(1)]).includes(line), 'one simulated position is enough')
})

test('version 1.1 only adds a subject nobody stated, and is only written for that', () => {
  const file = load('bagholder-owner-not-stated')
  assert.deepEqual([file.schema_version, file.subject.type], ['1.1', 'unstated'])
  assert.ok(file.limitations.includes('Nobody said whose trades these are.'))
  for (const type of ['fictional', 'self', 'other'] as const) {
    const built = buildCaseFile({ ...file, subject: { type, alias: 'Anonymous' } })
    assert.ok(built.ok)
    assert.equal(built.value.schema_version, '1.0')
    const newer = { ...built.value, schema_version: '1.1' }
    assert.deepEqual(validateCaseFile(newer), { ok: true, value: newer }, 'a 1.1 file may use the older values too')
  }
})

test('a new analysis points to the old case and not to itself', () => {
  const { schema: _, ...input } = load('bagholder-loss')
  assert.ok(buildCaseFile({ ...input, case_id: 'SECOND-LOOK', reanalysis_of: input.case_id }).ok)
  const same = buildCaseFile({ ...input, reanalysis_of: input.case_id })
  assert.ok(!same.ok && same.issues[0]?.code === 'self_reference')
})

test('values that are not objects are refused', () => {
  for (const value of [null, undefined, 1, 'text', [], [load('bagholder-loss')], true]) assert.equal(validateCaseFile(value).ok, false)
})
