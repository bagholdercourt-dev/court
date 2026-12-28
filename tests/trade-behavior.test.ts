import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  buildInvestigation, MAX_REPORT_BYTES, MAX_RULES_BYTES, MAX_TRADES, parseInvestigation, parseRules, readRules, ruleDetails, serializeInvestigation, sizeDetails, validateInvestigation,
  type Finding, type Investigation, type InvestigationInput, type RuleSet
} from '../packages/casefile/src/investigation/index.ts'
import { CASEFILE } from '../scripts/files.ts'
import { csv, EIGHT, good, problems, withNets, type Row } from './trade-helpers.ts'

const RULES = readFileSync(join(CASEFILE, 'fixtures/investigation/rules.json'), 'utf8')
const EARLY = { declared_at: '2026-11-01T00:00:00Z', effective_from: '2026-11-01T00:00:00Z' }
const size = (limit: string, dates: object = EARLY): Record<string, unknown> => ({ id: 'S', type: 'max_entry_notional', quote: 'USD', limit, ...dates })
const cooldown = (seconds: number, dates: object = EARLY) => ({ id: 'C', type: 'cooldown_after_loss', seconds, ...dates })
const set = (...rules: unknown[]) => ({ scope: 'submitted_book', version: '1', rules })
function rulesOf(value: unknown): RuleSet {
  const result = readRules(value, 'USD')
  assert.ok(result.ok, JSON.stringify(result))
  return result.value
}
function report(input: string, rules?: unknown, change: Partial<InvestigationInput> = {}): Investigation {
  const result = buildInvestigation({
    dataset: good(input), subject: { type: 'fictional' }, provenance: { type: 'simulated' }, report_id: 'TEST', generated_at: '2026-12-25T12:00:00Z', producer: { name: 'test', version: '1.0.0' },
    behavior: true, ...(rules === undefined ? {} : { rules: rulesOf(rules) }), ...change
  })
  assert.ok(result.ok, JSON.stringify(result))
  return result.value
}
type Named<Id extends Finding['id']> = Extract<Finding, { id: Id }>
const pick = <Id extends Finding['id']>({ findings }: Investigation, id: Id): Named<Id>[] => findings.filter((finding): finding is Named<Id> => finding.id === id)
/** "RESULT comparison reason: ids" for every group of the first rule. */
const groups = (made: Investigation, index = 0): string[] => pick(made, 'rules.check')[index]!.groups.map(({ result, comparison, reason, trade_ids }) => `${[result, comparison, reason].filter(Boolean).join(' ')}: ${trade_ids.join(' ')}`)
const at = (time: string): string => `2026-12-01T${time}Z`
/** A trade with this size, open for a time, that gains or loses 1. */
const trade = (trade_id: string, opened: string, closed: string, won: boolean, entry_price = '100'): Partial<Row> => ({ trade_id, opened_at: at(opened), closed_at: at(closed), quantity: '1', entry_price, exit_price: String(Number(entry_price) + (won ? 1 : -1)), entry_fee: '0', exit_fee: '0' })

test('without behavior or rules a report stays version 1.0', () => {
  assert.deepEqual([report(EIGHT, undefined, { behavior: false }).schema_version, report(EIGHT).schema_version, report(EIGHT, JSON.parse(RULES), { behavior: false }).schema_version], ['1.0', '1.1', '1.1'])
  assert.deepEqual([false, true].map((behavior) => report(EIGHT, undefined, { behavior }).findings.length), [8, 11])
  assert.equal(report(EIGHT, JSON.parse(RULES)).findings.length, 14)
  assert.ok(!('rules' in report(EIGHT)))
  assert.deepEqual(report(EIGHT, JSON.parse(RULES)).findings.slice(0, 11), report(EIGHT).findings, 'rules do not change what was observed')
})

test('the eight example trades', () => {
  const made = report(EIGHT, JSON.parse(RULES))
  assert.deepEqual(pick(made, 'behavior.holding_time')[0], { id: 'behavior.holding_time', winners: { trades: 4, median_seconds: '1800' }, losers: { trades: 4, median_seconds: '6300' }, flat: 0, ratio: '3.5', not_defined: [], rounded: [] })
  const sizes = pick(made, 'behavior.size_after_loss')[0]!
  assert.deepEqual([sizes.compared, sizes.larger, sizes.same, sizes.smaller], [4, [{ trade_id: 'T03', after: 'T02' }, { trade_id: 'T04', after: 'T03' }, { trade_id: 'T08', after: 'T07' }], [{ trade_id: 'T06', after: 'T05' }], []])
  assert.deepEqual(sizes.excluded, { no_earlier_close: ['T01'], earlier_trade_not_a_loss: ['T02', 'T05', 'T07'], ambiguous: [] })
  assert.deepEqual(pick(made, 'behavior.repeat_losses')[0]!.assets, [{ asset: 'BETA', trades: 4, losses: 3, net: '-230', outcome: 'loss', rounded: [] }])
  assert.deepEqual(groups(made, 0), ['PASS: T01 T02 T03 T05 T06 T07', 'VIOLATION: T04 T08'])
  assert.deepEqual(groups(made, 1), ['PASS: T05 T06 T07', 'VIOLATION: T03 T04 T08', 'NOT_APPLICABLE no_observed_loss: T01 T02'])
  assert.deepEqual(pick(made, 'rules.check').map(({ rule_id, violation_rate_pct }) => [rule_id, violation_rate_pct]), [['R1', '25'], ['R2', '50']])
  assert.deepEqual(pick(made, 'rules.summary')[0], { id: 'rules.summary', violations: 5, affected_trades: 3, trade_ids: ['T03', 'T04', 'T08'] })
})

test('a rule declared later is only compared, and one without dates judges nothing', () => {
  const change = (dates: Record<string, string | undefined>): unknown => {
    const rules = JSON.parse(RULES)
    for (const [key, value] of Object.entries(dates)) if (value === undefined) delete rules.rules[0][key]; else rules.rules[0][key] = value
    return rules
  }
  const late = report(EIGHT, change({ declared_at: at('10:00:00') }))
  assert.deepEqual(groups(late), ['PASS: T05 T06 T07', 'VIOLATION: T08', 'RETROSPECTIVE would_meet: T01 T02 T03', 'RETROSPECTIVE would_not_meet: T04'])
  assert.deepEqual(pick(late, 'rules.check')[0]!.counts, { pass: 3, violation: 1, not_applicable: 0, retrospective: 4, insufficient_evidence: 0 })
  assert.deepEqual([pick(late, 'rules.check')[0]!.violation_rate_pct, pick(late, 'rules.summary')[0]!.violations], ['25', 4])
  const all = 'T01 T02 T03 T04 T05 T06 T07 T08'
  for (const [dates, expected] of [
    [{ declared_at: undefined }, `INSUFFICIENT_EVIDENCE no_declared_at: ${all}`], [{ effective_from: undefined }, `INSUFFICIENT_EVIDENCE no_effective_from: ${all}`],
    [{ declared_at: undefined, effective_from: undefined }, `INSUFFICIENT_EVIDENCE no_dates: ${all}`], [{ effective_from: '2026-12-02T00:00:00Z' }, `NOT_APPLICABLE before_effective: ${all}`],
    [{ declared_at: undefined, effective_from: '2026-12-02T00:00:00Z' }, `NOT_APPLICABLE before_effective: ${all}`]
  ] as const) {
    const made = report(EIGHT, change(dates))
    assert.deepEqual(groups(made), [expected])
    const check = pick(made, 'rules.check')[0]!
    assert.ok(!('violation_rate_pct' in check))
    assert.deepEqual(check.not_defined, [{ field: 'violation_rate_pct', reason: 'nothing_judged' }])
  }
})

test('the moment of the entry itself still counts as in time', () => {
  const one = csv([trade('A', '10:00:00', '11:00:00', true)])
  for (const [declared_at, effective_from, expected] of [
    ['10:00:00', '10:00:00', 'PASS: A'], ['10:00:00.001', '10:00:00', 'RETROSPECTIVE would_meet: A'], ['10:00:00', '10:00:00.001', 'NOT_APPLICABLE before_effective: A']
  ] as const) assert.deepEqual(groups(report(one, set(size('100', { declared_at: at(declared_at), effective_from: at(effective_from) })))), [expected])
})

test('exactly the limit is allowed and the smallest step more is not, even where both look the same', () => {
  const answer = (row: Partial<Row>, limit: string) => groups(report(csv([{ trade_id: 'A', ...row }]), set(size(limit))))[0]
  assert.equal(answer({ quantity: '10', entry_price: '150' }, '1500'), 'PASS: A')
  assert.equal(answer({ quantity: '10', entry_price: '150.000000000000000001' }, '1500'), 'VIOLATION: A')
  const row = { quantity: '1.000000000000000001', entry_price: '1.000000000000000001' }
  assert.equal(answer(row, '1.000000000000000002'), 'VIOLATION: A', 'the exact size is larger by 10^-36')
  const [detail] = ruleDetails(good(csv([{ trade_id: 'A', ...row }])).trades, rulesOf(set(size('1.000000000000000002'))).rules[0]!)
  assert.deepEqual([detail!.entry_notional, detail!.rounded, detail!.result], ['1.000000000000000002', true, 'VIOLATION'])
  assert.equal(answer({ quantity: '1', entry_price: '100', entry_fee: '50' }, '100'), 'PASS: A', 'fees do not count')
})

test('the cooldown is exact to the millisecond, and a win does not end it', () => {
  const after = (opened: string) => groups(report(csv([trade('L', '00:00:00', '01:00:00', false), trade('W', '01:10:00', '01:20:00', true), trade('N', opened, '09:00:00', true)]), set(cooldown(7200))))
  assert.deepEqual(after('02:59:59'), ['VIOLATION: W N', 'NOT_APPLICABLE no_observed_loss: L'])
  assert.deepEqual(after('02:59:59.999'), ['VIOLATION: W N', 'NOT_APPLICABLE no_observed_loss: L'])
  for (const opened of ['03:00:00', '03:00:01']) assert.deepEqual(after(opened), ['PASS: N', 'VIOLATION: W', 'NOT_APPLICABLE no_observed_loss: L'])
})

test('what happened at the very same moment is not guessed', () => {
  const rows = [trade('L1', '00:00:00', '01:00:00', false), trade('L2', '00:00:00', '02:00:00', false), trade('N', '02:00:00', '09:00:00', true)]
  const made = report(csv(rows), set(cooldown(60)))
  assert.deepEqual(groups(made), ['NOT_APPLICABLE no_observed_loss: L1 L2', 'INSUFFICIENT_EVIDENCE loss_at_entry: N'])
  assert.deepEqual(pick(made, 'behavior.size_after_loss')[0]!.excluded.ambiguous, ['N'])
  assert.deepEqual(groups(report(csv(rows), set(cooldown(60, { ...EARLY, declared_at: at('05:00:00') })))), ['RETROSPECTIVE cannot_tell no_observed_loss: L1 L2', 'RETROSPECTIVE cannot_tell loss_at_entry: N'])
  const won = report(csv([trade('W', '00:00:00', '02:00:00', true), rows[0]!, rows[2]!]), set(cooldown(60)))
  assert.deepEqual([groups(won)[0], pick(won, 'behavior.size_after_loss')[0]!.excluded.ambiguous], ['PASS: N', ['N']], 'a win at the entry does not matter for the cooldown')
  const alone = report(csv([trade('W', '00:00:00', '02:00:00', true), rows[2]!]))
  assert.deepEqual(pick(alone, 'behavior.size_after_loss')[0]!.excluded, { no_earlier_close: ['W'], earlier_trade_not_a_loss: [], ambiguous: ['N'] })
})

test('several last losses at one moment share the cooldown but not the comparison of sizes', () => {
  const made = report(csv([trade('L1', '00:00:00', '01:00:00', false), trade('L2', '00:00:00', '01:00:00', false), trade('N', '01:30:00', '09:00:00', true)]), set(cooldown(3600)))
  assert.deepEqual(groups(made)[0], 'VIOLATION: N')
  assert.deepEqual(pick(made, 'behavior.size_after_loss')[0]!.excluded.ambiguous, ['N'])
  const detail = ruleDetails(made.trades, made.rules!.rules[0]!).find(({ trade_id }) => trade_id === 'N')!
  assert.deepEqual([detail.loss_ids, detail.loss_closed_at, detail.seconds_since_loss], [['L1', 'L2'], at('01:00:00'), '1800'])
})

test('one loss can come before several trades, and sizes are compared exactly', () => {
  const made = report(csv([trade('L', '00:00:00', '01:00:00', false), trade('A', '01:10:00', '05:00:00', true, '100.000000000000000001'), trade('B', '01:20:00', '06:00:00', true), trade('C', '01:30:00', '07:00:00', true, '99')]))
  const sizes = pick(made, 'behavior.size_after_loss')[0]!
  assert.deepEqual([sizes.larger, sizes.same, sizes.smaller], [[{ trade_id: 'A', after: 'L' }], [{ trade_id: 'B', after: 'L' }], [{ trade_id: 'C', after: 'L' }]])
  assert.deepEqual(sizeDetails(made.trades)[0], { trade_id: 'A', after: 'L', change: 'larger', entry_notional: '100.000000000000000001', earlier_entry_notional: '100', rounded: [] })
})

test('missing winners or losers leave the middle time and the ratio out', () => {
  const holding = (nets: string[]) => pick(report(csv(withNets(nets))), 'behavior.holding_time')[0]!
  assert.deepEqual(holding(['5']).not_defined, [{ field: 'losers.median_seconds', reason: 'no_losses' }, { field: 'ratio', reason: 'no_losses' }])
  assert.deepEqual(holding(['-5']).not_defined, [{ field: 'winners.median_seconds', reason: 'no_wins' }, { field: 'ratio', reason: 'no_wins' }])
  const flat = holding(['0', '0'])
  assert.deepEqual([flat.flat, flat.winners, flat.losers, flat.not_defined.length], [2, { trades: 0 }, { trades: 0 }, 3])
})

test('an asset that made money can still have repeat losses, and names decide the order', () => {
  const rows = withNets(['-1', '-1', '50', '-1', '-1', '-1']).map((row, index) => ({ ...row, asset: ['b', 'b', 'b', 'Z', 'Z', 'a'][index]! }))
  assert.deepEqual(pick(report(csv(rows)), 'behavior.repeat_losses')[0]!.assets.map(({ asset, losses, outcome }) => [asset, losses, outcome]), [['Z', 2, 'loss'], ['b', 2, 'win']])
})

test('random histories agree with a plain search through all trades', () => {
  let seed = 7
  const random = (below: number): number => { seed = (seed * 48271) % 2147483647; return seed % below }
  for (let round = 0; round < 300; round += 1) {
    const minute = (value: number) => at(`${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}:00`)
    const rows = Array.from({ length: 1 + random(12) }, (_, index) => {
      const opened = random(20)
      return { id: `T${index}`, opened, closed: opened + 1 + random(8), size: 1 + random(4), net: random(3) - 1 }
    })
    const input = csv(rows.map(({ id, opened, closed, size: units, net }) => ({ trade_id: id, opened_at: minute(opened), closed_at: minute(closed), quantity: String(units), entry_price: '10', exit_price: String(10 + net), entry_fee: '0', exit_fee: '0' })))
    const [wait, limit, declared, effective] = [1 + random(6), 10 * (1 + random(4)), random(12), random(6)]
    const dates = { declared_at: minute(declared), effective_from: minute(effective) }
    const made = report(input, set(size(String(limit), dates), cooldown(wait * 60, dates)))
    const label = (trade: typeof rows[number], answer: string): string => {
      if (trade.opened < effective) return 'NOT_APPLICABLE before_effective'
      if (declared <= trade.opened) return answer
      return { PASS: 'RETROSPECTIVE would_meet', VIOLATION: 'RETROSPECTIVE would_not_meet' }[answer] ?? `RETROSPECTIVE cannot_tell ${answer.split(' ')[1]}`
    }
    const cool = (trade: typeof rows[number]): string => {
      const losses = rows.filter(({ net }) => net < 0)
      if (losses.some(({ closed }) => closed === trade.opened)) return 'INSUFFICIENT_EVIDENCE loss_at_entry'
      const earlier = losses.filter(({ closed }) => closed < trade.opened)
      if (!earlier.length) return 'NOT_APPLICABLE no_observed_loss'
      return earlier.some(({ closed }) => trade.opened - closed < wait) ? 'VIOLATION' : 'PASS'
    }
    for (const [index, judge] of [(trade: typeof rows[number]) => (trade.size * 10 > limit ? 'VIOLATION' : 'PASS'), cool].entries()) {
      const found = new Map(groups(made, index).flatMap((group) => { const [answer, ids] = group.split(': '); return ids!.split(' ').map((id) => [id, answer] as const) }))
      for (const row of rows) assert.equal(found.get(row.id), label(row, judge(row)), `${round} ${index} ${row.id}\n${input}`)
      assert.equal(found.size, rows.length)
    }
    const sizes = pick(made, 'behavior.size_after_loss')[0]!
    for (const row of rows) {
      const earlier = rows.filter(({ closed }) => closed < row.opened)
      const last = earlier.filter(({ closed }) => earlier.every((other) => other.closed <= closed))
      const expected = rows.some(({ closed }) => closed === row.opened) || last.length > 1 ? 'ambiguous' : !last.length ? 'no_earlier_close' : last[0]!.net >= 0 ? 'earlier_trade_not_a_loss'
        : `${row.size > last[0]!.size ? 'larger' : row.size < last[0]!.size ? 'smaller' : 'same'} ${last[0]!.id}`
      const place = [...(['ambiguous', 'no_earlier_close', 'earlier_trade_not_a_loss'] as const).filter((key) => sizes.excluded[key].includes(row.id)), ...(['larger', 'same', 'smaller'] as const).flatMap((key) => sizes[key].filter(({ trade_id }) => trade_id === row.id).map(({ after }) => `${key} ${after}`))]
      assert.deepEqual(place, [expected], `${round} ${row.id}\n${input}`)
    }
  }
})

test('details agree with the groups of the report', () => {
  const made = report(EIGHT, JSON.parse(RULES))
  for (const [index, rule] of made.rules!.rules.entries()) for (const { result, reason, trade_ids } of pick(made, 'rules.check')[index]!.groups) {
    assert.deepEqual(ruleDetails(made.trades, rule).filter((detail) => detail.result === result && detail.reason === reason).map(({ trade_id }) => trade_id), trade_ids)
  }
  const t06 = ruleDetails(made.trades, made.rules!.rules[1]!)[5]!
  assert.deepEqual([t06.trade_id, t06.result, t06.seconds_since_loss, t06.loss_ids], ['T06', 'PASS', '7200', ['T05']])
})

test('wrong rules are refused with the place and what to do', () => {
  const codes = (value: unknown): string[] => { const result = readRules(value, 'USD'); return result.ok ? [] : result.issues.map(({ code, path, remedy }) => { assert.ok(remedy); return `${code} ${path}` }) }
  const { declared_at: _date, ...undated } = size('5')
  assert.deepEqual(codes(set(undated)), [], 'only a date may be missing')
  for (const [value, expected] of [
    [null, 'schema '], [[], 'schema '], ['text', 'schema '], [set(), 'no_rules /rules'], [{ ...set(size('5')), rules: 5 }, 'schema /rules'], [{ ...set(size('5')), scope: 'all' }, 'schema /scope'],
    [{ ...set(size('5')), version: 1 }, 'invalid_text /version'], [{ ...set(size('5')), note: 'x' }, 'unknown_field '], [set(size('5'), cooldown(1), cooldown(2)), 'too_many_rules /rules'],
    [set(5), 'schema /rules/0'], [set({ ...size('5'), type: 'stop_loss' }), 'unknown_rule_type /rules/0/type'], [set({ ...size('5'), type: 'toString' }), 'unknown_rule_type /rules/0/type'],
    [set(size('5'), { ...cooldown(5), id: 'S' }), 'duplicate_id /rules/1/id'], [set(size('5'), { ...size('6'), id: 'T' }), 'duplicate_rule_type /rules/1/type'],
    [set({ ...size('5'), seconds: 5 }), 'unknown_field /rules/0'], [set({ ...size('5'), quote: 'EUR' }), 'mixed_quote /rules/0/quote'], [set({ ...size('5'), quote: undefined }), 'missing_value /rules/0/quote'],
    [set(size('0')), 'not_positive /rules/0/limit'], [set(size('-5')), 'invalid_number /rules/0/limit'], [set({ ...size('5'), limit: 5 }), 'invalid_text /rules/0/limit'], [set(size('')), 'missing_value /rules/0/limit'],
    ...[0, -1, 1.5, 31_536_001, '7200', null, undefined, NaN].map((seconds) => [set({ ...cooldown(1), seconds }), 'out_of_range /rules/0/seconds']),
    [set(size('5', { declared_at: null })), 'invalid_text /rules/0/declared_at'], [set(size('5', { effective_from: '' })), 'missing_value /rules/0/effective_from'],
    [set(size('5', { declared_at: '2026-02-30T00:00:00Z' })), 'invalid_time /rules/0/declared_at'], [set(size('5', { declared_at: '2026-12-01' })), 'invalid_time /rules/0/declared_at']
  ] as [unknown, string][]) assert.deepEqual(codes(value), [expected], JSON.stringify(value))
  for (const seconds of [1, 31_536_000]) assert.deepEqual(codes(set(cooldown(seconds))), [])
  assert.equal(codes({ scope: 'x', version: '', rules: [] }).length, 3)
  assert.ok(!JSON.stringify(readRules(set({ id: 'SECRET!', type: 'SECRET', SECRET: 1 }), 'USD')).includes('SECRET'))
})

test('a rules file is read as text or bytes, with its own limit', () => {
  const bytes = new TextEncoder().encode(RULES)
  assert.deepEqual(parseRules(bytes, 'USD'), parseRules(RULES, 'USD'))
  const padded = (count: number): string => RULES + ' '.repeat(count - RULES.length)
  assert.ok(parseRules(padded(MAX_RULES_BYTES), 'USD').ok)
  for (const [input, code] of [[padded(MAX_RULES_BYTES + 1), 'too_large'], [new Uint8Array([255]), 'not_text'], ['{', 'not_json'], [RULES.replace('"id": "R1"', '"id": "R0", "id": "R1"'), 'duplicate_key']] as const) assert.deepEqual(problems(parseRules(input, 'USD')), [code])
  const spelled = parseRules(RULES.replace('"1500"', '"01500.00"').replaceAll('T00:00:00Z', 'T01:00:00+01:00'), 'USD')
  assert.deepEqual(spelled, parseRules(RULES, 'USD'))
})

test('a rule cannot be declared after a report about real trades, but it can take effect later', () => {
  const build = (declared_at: string, type: 'supplied' | 'simulated') => buildInvestigation({
    dataset: good(EIGHT), subject: { type: type === 'supplied' ? 'self' : 'fictional' }, provenance: { type }, report_id: 'TEST', generated_at: '2026-12-25T12:00:00Z', producer: { name: 'test', version: '1.0.0' },
    rules: rulesOf(set(size('1500', { declared_at, effective_from: '2027-06-01T00:00:00Z' })))
  })
  const late = build('2026-12-25T12:00:01Z', 'supplied')
  assert.ok(!late.ok)
  assert.deepEqual([late.issues[0]!.code, late.issues[0]!.path], ['future_evidence', '/rules/0/declared_at'])
  assert.ok(build('2026-12-25T12:00:00.999Z', 'supplied').ok)
  assert.ok(build('2026-12-26T00:00:00Z', 'simulated').ok)
  const made = build('2026-12-25T12:00:00Z', 'supplied')
  assert.ok(made.ok)
  const changed = structuredClone(made.value)
  changed.rules!.rules[0]!.declared_at = '2026-12-25T12:00:01Z'
  const again = validateInvestigation(changed)
  assert.ok(!again.ok && again.issues[0]!.code === 'future_evidence' && again.issues[0]!.path === '/rules/rules/0/declared_at')
})

test('no result about behavior or rules can be changed without being noticed', () => {
  const made = report(EIGHT, JSON.parse(RULES)) as any
  const walk = (holder: any, key: string): void => {
    const value = holder[key]
    if (typeof value === 'object') { for (const name of Object.keys(value)) walk(value, name); return }
    for (const other of typeof value === 'number' ? [value + 1, value - 1] : [`${value}1`, '0', 'T05', 'NOPE', 'PASS', 'VIOLATION']) {
      if (other === value) continue
      holder[key] = other
      assert.equal(validateInvestigation(made).ok, false, `${key} ${value} ${other}`)
    }
    holder[key] = value
  }
  for (const finding of made.findings.slice(8)) for (const key of Object.keys(finding)) walk(finding, key)
  assert.ok(validateInvestigation(made).ok)
  for (const change of [
    (r: any) => { r.findings[9].larger[0].after = 'GONE' }, (r: any) => { r.findings[9].excluded.no_earlier_close[0] = 'GONE' }, (r: any) => { r.findings[11].groups[0].trade_ids[0] = 'GONE' }, (r: any) => { r.findings[13].trade_ids[0] = 'GONE' }
  ]) { const copy = structuredClone(made); change(copy); assert.deepEqual(problems(validateInvestigation(copy)), ['unknown_trade']) }
})

test('the largest report with rules is written and opened again', { timeout: 60_000 }, (context) => {
  const amount = `${'9'.repeat(18)}.${'9'.repeat(18)}`
  const id = (index: number): string => String(index).padStart(4, '0')
  const base = (index: number) => ({ trade_id: `${id(index)}${'x'.repeat(60)}`, asset: `${id(index)}${'y'.repeat(60)}`, quote: 'ABCDEFGHIJKL', quantity: amount, entry_price: amount, exit_price: `1${'0'.repeat(17)}.${'0'.repeat(17)}1`, entry_fee: amount, exit_fee: amount })
  const time = (milliseconds: number): string => new Date(Date.UTC(2026, 11, 1) + milliseconds).toISOString()
  const rows = {
    'one after the other': Array.from({ length: MAX_TRADES }, (_, index) => ({ ...base(index), opened_at: time(index * 10 + 1), closed_at: time(index * 10 + 9) })),
    'one loss first': Array.from({ length: MAX_TRADES }, (_, index) => ({ ...base(index), opened_at: time(index ? 3 : 1), closed_at: time(index ? 9 : 2) })),
    'all at one moment': Array.from({ length: MAX_TRADES }, (_, index) => ({ ...base(index), opened_at: time(1), closed_at: time(2) }))
  }
  const rules = readRules(set({ ...size('1'), quote: 'ABCDEFGHIJKL' }, cooldown(60)), 'ABCDEFGHIJKL')
  assert.ok(rules.ok)
  for (const [name, list] of Object.entries(rows)) {
    const start = performance.now()
    const made = buildInvestigation({ dataset: good(csv(list)), subject: { type: 'fictional' }, provenance: { type: 'simulated' }, report_id: 'LARGE', generated_at: '2026-12-25T12:00:00Z', producer: { name: 'test', version: '1.0.0' }, rules: rules.value })
    assert.ok(made.ok, JSON.stringify(made).slice(0, 500))
    context.diagnostic(`${name}: ${JSON.stringify(made.value, null, 2).length} bytes of ${MAX_REPORT_BYTES}`)
    const text = serializeInvestigation(made.value)
    assert.ok(text.ok, name)
    const middle = performance.now()
    assert.ok(parseInvestigation(text.value).ok)
    context.diagnostic(`${name}: made in ${Math.round(middle - start)} ms, opened in ${Math.round(performance.now() - middle)} ms`)
  }
})
