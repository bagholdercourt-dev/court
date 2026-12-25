import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildCaseFile, METHODS, parseCaseFile, serializeCaseFile, validateCaseFile, type CaseFile, type CaseInput } from '../packages/casefile/src/index.ts'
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
  assert.equal(readFileSync(join(CASEFILE, 'src/types.ts'), 'utf8'), typesFromSchema())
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

test('a new analysis points to the old case and not to itself', () => {
  const { schema: _, ...input } = load('bagholder-loss')
  assert.ok(buildCaseFile({ ...input, case_id: 'SECOND-LOOK', reanalysis_of: input.case_id }).ok)
  const same = buildCaseFile({ ...input, reanalysis_of: input.case_id })
  assert.ok(!same.ok && same.issues[0]?.code === 'self_reference')
})

test('values that are not objects are refused', () => {
  for (const value of [null, undefined, 1, 'text', [], [load('bagholder-loss')], true]) assert.equal(validateCaseFile(value).ok, false)
})
