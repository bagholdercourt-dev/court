import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { parseCaseFile } from '../packages/casefile/src/index.ts'
import { CASEFILE } from '../scripts/files.ts'
import { exit, installServer } from './mcp-helpers.ts'

const { folder, bin, remove } = installServer()
const client = new Client({ name: 'test', version: '1.0.0' })
before(() => client.connect(new StdioClientTransport({ command: bin, args: ['--export-dir', folder], cwd: folder, stderr: 'ignore' })))
after(async () => { await client.close(); remove() })

type Input = Record<string, unknown>
const run = async (name: string, args: Input) => {
  const result = await client.callTool({ name, arguments: args }) as any
  return { failed: result.isError === true, data: result.structuredContent, text: result.content.map((item: any) => item.text).join('\n') }
}
const T0 = '2026-12-23T12:00:00Z'
const T1 = '2026-12-24T12:00:00Z'
const T2 = '2026-12-25T12:00:00Z'
const made = { evidence_type: 'simulated', alias: 'Example Trader' }
const holding = (change: Input = {}): Input => ({ ...made, asset: 'EXAMPLE', quantity: '10', currency: 'USD', purchase: { cost: '1000', fees_included: '0', at: T0 }, now: { value: '400', at: T2 }, ...change })
const entry = (change: Input = {}): Input => ({ ...made, asset: 'EXAMPLE', currency: 'USD', before: { price: '2', at: T0 }, entry: { price: '10', at: T1 }, after: { price: '6', at: '2026-12-24T18:00:00Z' }, ...change })
const stress = (change: Input = {}): Input => ({ ...made, currency: 'USD', at: T2, positions: [{ asset: 'A', value: '6000' }, { asset: 'B', value: '4000' }], shocks: [{ asset: 'A', change_pct: '-100' }], ...change })

/** The same evidence must give the same findings as the released fixture, apart from evidence names. */
const plain = (file: any) => ({ department: file.department, methodology: file.methodology, findings: file.findings.map(({ evidence_refs: _, ...rest }: any) => rest), decision: file.verdict.decision, limitations: file.limitations })
const SAME: [string, string, Input][] = [
  ['analyze_holding', 'bagholder-loss', holding()],
  ['analyze_holding', 'bagholder-repeating-percent', holding({ now: { value: '300', at: T2 } })],
  ['analyze_holding', 'bagholder-total-loss', holding({ quantity: '1000', currency: 'CREDITS', purchase: { cost: '12000', fees_included: '0', at: T0 }, now: { value: '0', at: T2 } })],
  ['analyze_holding', 'bagholder-in-profit', holding({ now: { value: '1100', at: T2 } })],
  ['analyze_holding', 'bagholder-no-valuation', holding({ now: undefined })],
  ['analyze_holding', 'bagholder-rule-broken', holding({ rule: { max_loss_pct: '20', declared_at: T0 } })],
  ['analyze_entry', 'exitliquidity-after-run-up', entry()],
  ['analyze_entry', 'exitliquidity-no-earlier-price', entry({ before: undefined })],
  ['analyze_entry', 'exitliquidity-no-later-price', entry({ after: undefined })],
  ['analyze_entry', 'exitliquidity-rule-broken', entry({ rule: { max_prior_rise_pct: '100', declared_at: T0 } })],
  ['stress_test_portfolio', 'portfolio-stress-one-to-zero', stress()],
  ['stress_test_portfolio', 'portfolio-stress-no-shocks', stress({ currency: 'CREDITS', positions: [{ asset: 'CREDITS', value: '12000' }], shocks: [] })],
  ['stress_test_portfolio', 'portfolio-stress-rule-kept', stress({ rule: { max_stress_loss_pct: '60', declared_at: T0 } })]
]
for (const [tool, fixture, input] of SAME) {
  test(`${tool} agrees with ${fixture} and exports it`, async () => {
    const { data } = await run(tool, input)
    const wanted = JSON.parse(readFileSync(join(CASEFILE, 'fixtures/valid', `${fixture}.json`), 'utf8'))
    assert.deepEqual(plain(data.case_file), plain(wanted))
    const saved = await run('export_case', { case_id: data.case_file.case_id })
    assert.deepEqual(parseCaseFile(readFileSync(saved.data.path)), { ok: true, value: data.case_file })
    assert.equal((await run('validate_case', { json: readFileSync(saved.data.path, 'utf8') })).data.valid, true)
  })
}

test('the same input always gives the same case, apart from its id and time', async () => {
  for (const [tool, input] of [['analyze_exit', exit()], ['analyze_holding', holding()], ['analyze_entry', entry()], ['stress_test_portfolio', stress()]] as const) {
    const [first, second] = [(await run(tool, input)).data.case_file, (await run(tool, input)).data.case_file]
    assert.notEqual(first.case_id, second.case_id)
    assert.deepEqual({ ...first, case_id: '', generated_at: '' }, { ...second, case_id: '', generated_at: '' })
  }
})

test('verdicts turn exactly at the limit', async () => {
  const decide = async (tool: string, input: Input): Promise<string> => (await run(tool, input)).data.case_file.verdict.decision
  assert.equal(await decide('analyze_holding', holding({ rule: { max_loss_pct: '60', declared_at: T0 } })), 'ACQUITTED')
  assert.equal(await decide('analyze_holding', holding({ rule: { max_loss_pct: '59.9999', declared_at: T0 } })), 'GUILTY')
  assert.equal(await decide('analyze_entry', entry({ rule: { max_prior_rise_pct: '400', declared_at: T0 } })), 'ACQUITTED')
  assert.equal(await decide('analyze_entry', entry({ rule: { max_prior_rise_pct: '399.9999', declared_at: T0 } })), 'GUILTY')
  assert.equal(await decide('stress_test_portfolio', stress({ rule: { max_stress_loss_pct: '59.9999', declared_at: T0 } })), 'GUILTY')
  assert.equal(await decide('analyze_holding', holding({ now: undefined, rule: { max_loss_pct: '0', declared_at: T0 } })), 'INSUFFICIENT_EVIDENCE')
  assert.equal(await decide('analyze_entry', entry({ after: undefined, rule: { max_prior_rise_pct: '0', declared_at: T0 } })), 'INSUFFICIENT_EVIDENCE')
})

test('mixed rises and falls add up exactly', async () => {
  const { data } = await run('stress_test_portfolio', stress({ positions: [{ asset: 'A', value: '0.1' }, { asset: 'B', value: '0.2' }, { asset: 'C', value: '1000.50' }], shocks: [{ asset: 'A', change_pct: '-33.3333' }, { asset: 'C', change_pct: '12.5' }] }))
  const [total] = data.case_file.findings
  assert.deepEqual([total.before, total.after, total.change], ['1000.8', '1125.8291667', '125.0291667'])
})

test('a portfolio takes 100 positions with 100 shocks and no more', async () => {
  const positions = Array.from({ length: 101 }, (_, index) => ({ asset: `A${index}`, value: '1' }))
  const shocks = positions.map(({ asset }) => ({ asset, change_pct: '-50' }))
  const rule = { max_stress_loss_pct: '50', declared_at: T0 }
  const full = await run('stress_test_portfolio', stress({ positions: positions.slice(0, 100), shocks: shocks.slice(0, 100), rule }))
  assert.deepEqual([full.data.case_file.findings[0].after, full.data.case_file.verdict.decision], ['50', 'ACQUITTED'])
  assert.ok((await run('stress_test_portfolio', stress({ positions, shocks: [] }))).failed)
})

test('bad evidence is refused with the field the caller must fix', async () => {
  const bought = { cost: '1000', fees_included: '0', at: T0 }
  const cases: [string, Input, string, string][] = [
    ['analyze_holding', holding({ quantity: '0' }), 'schema', '/quantity'],
    ['analyze_holding', holding({ alias: 'A\u202EB' }), 'schema', '/alias'],
    ['analyze_holding', holding({ purchase: { ...bought, cost: '0' } }), 'schema', '/purchase/cost'],
    ['analyze_holding', holding({ now: { value: '-1', at: T2 } }), 'schema', '/now/value'],
    ['analyze_holding', holding({ now: { value: '1', at: '2026-12-22T12:00:00Z' } }), 'out_of_order', '/now/at'],
    ['analyze_holding', holding({ rule: { max_loss_pct: '-20', declared_at: T0 } }), 'out_of_range', '/rule/max_loss_pct'],
    ['analyze_holding', holding({ rule: { max_loss_pct: '1000000', declared_at: T0 } }), 'schema', '/rule/max_loss_pct'],
    ['analyze_holding', holding({ rule: { max_loss_pct: '20', declared_at: '2026-12-26T00:00:00Z' } }), 'out_of_order', '/rule/declared_at'],
    ['analyze_entry', entry({ currency: 'usd' }), 'schema', '/currency'],
    ['analyze_entry', entry({ before: { price: '0', at: T0 } }), 'zero_basis', '/before/price'],
    ['analyze_entry', entry({ entry: { price: '0', at: T1 } }), 'zero_basis', '/entry/price'],
    ['analyze_entry', entry({ before: { price: '2', at: T2 } }), 'out_of_order', '/before/at'],
    ['analyze_entry', entry({ before: undefined, after: { price: '6', at: T0 } }), 'out_of_order', '/after/at'],
    ['analyze_entry', entry({ rule: { max_prior_rise_pct: '5.00001', declared_at: T0 } }), 'schema', '/rule/max_prior_rise_pct'],
    ['stress_test_portfolio', stress({ at: '2026-02-30T12:00:00Z' }), 'invalid_time', '/at'],
    ['stress_test_portfolio', stress({ currency: 'dollars' }), 'schema', '/currency'],
    ['stress_test_portfolio', stress({ positions: [{ asset: 'A', value: '1' }, { asset: 'A', value: '2' }] }), 'duplicate_asset', '/positions/1/asset'],
    ['stress_test_portfolio', stress({ positions: [{ asset: 'A', value: '0' }] }), 'zero_basis', '/positions'],
    ['stress_test_portfolio', stress({ shocks: [{ asset: 'C', change_pct: '-1' }] }), 'unknown_asset', '/shocks/0/asset'],
    ['stress_test_portfolio', stress({ shocks: [{ asset: 'A', change_pct: '-1' }, { asset: 'A', change_pct: '-2' }] }), 'duplicate_asset', '/shocks/1/asset'],
    ['stress_test_portfolio', stress({ shocks: [{ asset: 'A', change_pct: '-100.1' }] }), 'out_of_range', '/shocks/0/change_pct'],
    ['stress_test_portfolio', stress({ rule: { max_stress_loss_pct: '-1', declared_at: T0 } }), 'out_of_range', '/rule/max_stress_loss_pct']
  ]
  for (const [tool, input, code, path] of cases) {
    const { failed, data } = await run(tool, input)
    assert.ok(failed, `${tool} ${path}`)
    assert.deepEqual([data.issues[0].code, data.issues[0].path], [code, path])
  }
  assert.ok((await run('stress_test_portfolio', stress({ positions: [{ asset: 'A', value: '1', leverage: '3' }] }))).failed)
})

test('every rule states its limits and accepts exactly those', async () => {
  const { tools } = await client.listTools()
  const tries: [string, string, (rule: Input) => Input][] = [
    ['analyze_exit', 'min_gain_pct', (rule) => exit({ rule })], ['analyze_holding', 'max_loss_pct', (rule) => holding({ rule })],
    ['analyze_entry', 'max_prior_rise_pct', (rule) => entry({ rule })], ['stress_test_portfolio', 'max_stress_loss_pct', (rule) => stress({ rule })]
  ]
  for (const [name, field, input] of tries) {
    const schema = tools.find((tool) => tool.name === name)!.inputSchema as any
    assert.match(schema.properties.rule.properties[field].description, /From 0 to 999999\.9999 percent/)
    for (const value of ['0', '999999.9999']) assert.equal((await run(name, input({ [field]: value, declared_at: T0 }))).failed, false, `${name} ${value}`)
    for (const value of ['-0.0001', '1000000']) assert.equal((await run(name, input({ [field]: value, declared_at: T0 }))).failed, true, `${name} ${value}`)
  }
})

test('a wrong format is answered with the right one', async () => {
  const bought = { cost: '1000', fees_included: '0', at: T0 }
  const digits = /^Use plain digits such as "1250\.5"/
  const utc = /^Use UTC to the second/
  const cases: [string, Input, string, RegExp][] = [
    ['analyze_holding', holding({ quantity: '1,000' }), '/quantity', digits],
    ['analyze_holding', holding({ quantity: '0.00' }), '/quantity', /^This must be more than zero\.$/],
    ['analyze_holding', holding({ purchase: { ...bought, cost: '$1000' } }), '/purchase/cost', digits],
    ['analyze_holding', holding({ purchase: { ...bought, cost: '0' } }), '/purchase/cost', /^This must be more than zero\.$/],
    ['analyze_holding', holding({ now: { value: '0.1234567890123456789', at: T2 } }), '/now/value', digits],
    ['analyze_holding', holding({ purchase: { ...bought, at: '2026-12-23' } }), '/purchase/at', utc],
    ['analyze_holding', holding({ purchase: { ...bought, at: '2026-12-23T12:00:00-05:00' } }), '/purchase/at', utc],
    ['analyze_holding', holding({ purchase: { ...bought, at: '2026-12-23T12:00:00.000Z' } }), '/purchase/at', utc],
    ['analyze_holding', holding({ rule: { max_loss_pct: '20%', declared_at: T0 } }), '/rule/max_loss_pct', /^Use plain digits such as "12\.5"/],
    ['analyze_holding', holding({ rule: { max_loss_pct: '20', declared_at: 'today' } }), '/rule/declared_at', utc],
    ['analyze_holding', holding({ alias: 'A\u202EB' }), '/alias', /^Use plain text/],
    ['analyze_holding', holding({ reanalysis_of: 'last one' }), '/reanalysis_of', /^Use the case_id/],
    ['analyze_entry', entry({ currency: 'usd' }), '/currency', /^Use 2 to 12 capital letters/],
    ['analyze_entry', entry({ currency: 'USDC.e' }), '/currency', /^Use 2 to 12 capital letters/],
    ['stress_test_portfolio', stress({ shocks: [{ asset: 'A', change_pct: '1e2' }] }), '/shocks/0/change_pct', /^Use plain digits such as "12\.5"/]
  ]
  for (const [tool, input, path, message] of cases) {
    const { failed, data, text } = await run(tool, input)
    assert.ok(failed, path)
    assert.deepEqual([data.issues[0].code, data.issues[0].path], ['schema', path])
    assert.match(data.issues[0].message, message)
    assert.ok(text.includes(`- ${path}: ${data.issues[0].message}`))
  }
})

test('the summary gives lengths of time in words', async () => {
  const { text } = await run('analyze_entry', entry({ before: { price: '2', at: '2026-12-22T10:59:59Z' } }))
  assert.match(text, /entry\.prior_change: change_pct 400, measured over 2 days 1 hour 1 second/)
  assert.match(text, /entry\.later_change: change_pct -40, measured over 6 hours/)
})

test('limitations written into a file are shown as its own words', async () => {
  const { data } = await run('analyze_holding', holding())
  const claim = 'The largest fall along the way was 60%.'
  const checked = await run('validate_case', { json: JSON.stringify({ ...data.case_file, limitations: [claim] }) })
  assert.equal(checked.data.valid, true)
  assert.ok(checked.text.endsWith(`In the file's own words, not checked:\n> ${claim}`))
})

test('whose trades these are is taken from the user and never assumed', async () => {
  const subject = async (change: Input) => {
    const { schema_version, subject } = (await run('analyze_holding', holding(change))).data.case_file
    return [schema_version, subject.type]
  }
  const supplied = { evidence_type: 'supplied', alias: undefined }
  assert.deepEqual(await subject(supplied), ['1.1', 'unstated'])
  assert.deepEqual(await subject({ ...supplied, whose_trades: 'unstated' }), ['1.1', 'unstated'])
  assert.deepEqual(await subject({ ...supplied, whose_trades: 'self' }), ['1.0', 'self'])
  assert.deepEqual(await subject({ ...supplied, whose_trades: 'other' }), ['1.0', 'other'])
  assert.deepEqual(await subject({ whose_trades: 'self' }), ['1.0', 'fictional'])
  assert.ok((await run('analyze_holding', holding({ whose_trades: 'my boss' }))).failed)
})

test('the tools explain ownership, part sales, fees and currencies', async () => {
  const { tools } = await client.listTools()
  for (const name of ['analyze_exit', 'analyze_holding']) {
    const { alias, whose_trades, currency, purchase } = (tools.find((tool) => tool.name === name)!.inputSchema as any).properties
    assert.match(alias.description, /Never copy a person's real name/)
    assert.match(whose_trades.description, /if they did not say, and do not assume/)
    assert.match(currency.description, /2 to 12 capital letters or digits/)
    assert.match(purchase.properties.cost.description, /several buys or a part sale.*so ask\. The court does not choose a method/)
    assert.match(purchase.properties.fees_included.description, /Do not enter 0 as a guess/)
  }
})
