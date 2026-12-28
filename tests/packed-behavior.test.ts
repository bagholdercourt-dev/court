import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { parseInvestigation, type Investigation } from '../packages/casefile/src/investigation/index.ts'
import { CASEFILE, readJson } from '../scripts/files.ts'
import { installServer } from './mcp-helpers.ts'
import { csv, EIGHT } from './trade-helpers.ts'

const { folder, bin, remove } = installServer()
after(remove)
const RULES = readJson(join(CASEFILE, 'fixtures/investigation/rules.json')) as any
const made = { evidence_type: 'simulated' }

async function connect(context: { after: (done: () => unknown) => void }, args: string[] = []) {
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(new StdioClientTransport({ command: bin, args, cwd: folder, stderr: 'ignore' }))
  context.after(() => client.close())
  const run = async (name: string, input: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: input }) as any
    return { failed: result.isError === true, data: result.structuredContent, text: result.content[0].text as string }
  }
  return { client, run }
}

test('behavior and rules of the eight example trades, saved and opened again', async (context) => {
  const exports = join(folder, 'cases')
  mkdirSync(exports)
  const { run } = await connect(context, ['--export-dir', exports])
  const { data, text } = await run('investigate_behavior', { csv: EIGHT, rules: RULES, ...made, alias: 'Example Trader' })
  assert.equal(data.summary, text)
  assert.equal(text.slice(text.indexOf('Middle holding time: 30'), text.indexOf('The trades are made up.')), [
    'Middle holding time: 30 minutes for 4 winners, 1 hour 45 minutes for 4 losers. Losers were held 3.5 times as long as winners.',
    'Size after a loss: 4 trades began with a loss as the last trade closed before. 3 larger (T03, T04, T08), 1 the same size (T06), 0 smaller. Not compared: 1 without an earlier close, 3 after a trade that did not lose, 0 where the order is unclear.',
    'At least two losing trades: BETA 3 of 4, -230 USD in total.',
    'Rule R1, at most 1500 USD for one trade. Declared 2026-11-30T00:00:00Z, in effect from 2026-12-01T00:00:00Z.',
    '- PASS: 6 (T01, T02, T03, T05, T06, T07)', '- VIOLATION: 2 (T04, T08)', '- Violations are 25% of the trades that could be judged.',
    'Rule R2, at least 2 hours between a loss and the next entry. Declared 2026-11-30T00:00:00Z, in effect from 2026-12-01T00:00:00Z.',
    '- PASS: 3 (T05, T06, T07)', '- VIOLATION: 3 (T03, T04, T08)', '- NOT_APPLICABLE, no earlier loss in these trades: 2 (T01, T02)', '- Violations are 50% of the trades that could be judged.',
    'Together 5 violations in 3 trades: T03, T04, T08.', ''
  ].join('\n'))
  const expected = readJson(join(CASEFILE, 'fixtures/investigation/eight-trades-rules.json')) as Investigation
  assert.deepEqual([data.findings, data.rules, data.left_out], [expected.findings, expected.rules, []])
  assert.deepEqual(data.rule_details[1].slice(0, 2), [
    { rule_id: 'R2', trade_id: 'T03', opened_at: '2026-12-01T06:00:00Z', result: 'VIOLATION', loss_closed_at: '2026-12-01T04:30:00Z', loss_ids: ['T02'], seconds_since_loss: '5400', rounded: false },
    { rule_id: 'R2', trade_id: 'T04', opened_at: '2026-12-01T09:00:00Z', result: 'VIOLATION', loss_closed_at: '2026-12-01T08:00:00Z', loss_ids: ['T03'], seconds_since_loss: '3600', rounded: false }
  ])
  const saved = await run('export_case', { case_id: data.report_id })
  const written = readFileSync(saved.data.path, 'utf8')
  const opened = parseInvestigation(written)
  assert.ok(opened.ok)
  assert.deepEqual([opened.value.schema_version, opened.value.findings], ['1.1', expected.findings])
  const checked = await run('validate_case', { json: written })
  assert.deepEqual([checked.data.valid, checked.data.findings, checked.data.rule_details], [true, expected.findings, data.rule_details])
})

test('without rules nothing is judged, and the older tool still writes version 1.0', async (context) => {
  const { client, run } = await connect(context)
  const { data, text } = await run('investigate_behavior', { csv: EIGHT, ...made })
  assert.match(text, /\nNo rules supplied, so nothing was judged\.\n/)
  assert.ok(!('rules' in data) && !('rule_details' in data) && !/VIOLATION|PASS/.test(text))
  assert.equal(data.findings.length, 11)
  const plain = await run('analyze_trade_history', { csv: EIGHT, ...made })
  assert.equal(plain.data.findings.length, 8)
  assert.ok(!/rule|loser/i.test(plain.text))
  for (const [{ data: { report_id } }, version] of [[{ data }, '1.1'], [plain, '1.0']] as const) {
    const { content } = await client.callTool({ name: 'export_case', arguments: { case_id: report_id } }) as any
    assert.equal(JSON.parse(content[1].text).schema_version, version)
  }
  assert.ok((await run('analyze_trade_history', { csv: EIGHT, rules: RULES, ...made })).failed, 'it takes no rules')
})

test('a rule from later is only compared, and the reason is in words', async (context) => {
  const { run } = await connect(context)
  const change = (dates: object) => ({ ...RULES, rules: [{ ...RULES.rules[0], ...dates }] })
  const late = await run('investigate_behavior', { csv: EIGHT, rules: change({ declared_at: '2026-12-01T10:00:00Z' }), ...made })
  assert.match(late.text, /- RETROSPECTIVE, set after the entry, would not have met it: 1 \(T04\)/)
  assert.match(late.text, /Together 1 violation in 1 trade: T08\./)
  assert.deepEqual(late.data.rule_details[0].slice(0, 2).map(({ trade_id }: any) => trade_id), ['T08', 'T04'])
  const { declared_at: _date, ...undated } = RULES.rules[0]
  const missing = await run('investigate_behavior', { csv: EIGHT, rules: { ...RULES, rules: [undated] }, ...made })
  assert.match(missing.text, /Declared at an unknown time, in effect from 2026-12-01T00:00:00Z\.\n- INSUFFICIENT_EVIDENCE, nobody said when the rule was declared: 8 \(.*\)\n- There is no violation rate, because nothing could be judged\.\nNo violation was found in the trades that could be judged\./)
})

test('wrong rules are refused, and an empty list is not the same as none', async (context) => {
  const { client, run } = await connect(context)
  for (const rules of [null, 'text', [], {}, { ...RULES, rules: [] }, { ...RULES, rules: [{ ...RULES.rules[0], quote: 'EUR' }] }, { ...RULES, rules: [{ ...RULES.rules[1], seconds: 0 }] }, { ...RULES, rules: [{ type: 'SECRET' }] }]) {
    const { failed, data, text } = await run('investigate_behavior', { csv: EIGHT, rules, ...made })
    assert.ok(failed, JSON.stringify(rules))
    assert.match(text, /^The rules cannot be used, so there is no result\.\n/)
    assert.ok(!('findings' in data) && !text.includes('SECRET'))
  }
  const future = await run('investigate_behavior', { csv: EIGHT.replaceAll('2026-12', '2020-12'), rules: { ...RULES, rules: [{ ...RULES.rules[0], declared_at: '2099-01-01T00:00:00Z' }] }, evidence_type: 'supplied' })
  assert.deepEqual([future.failed, future.data.issues[0].code], [true, 'future_evidence'])
  assert.match(future.text, /^The rules cannot be used/)
  const tool = (await client.listTools()).tools.find(({ name }) => name === 'investigate_behavior')!
  const { rules } = tool.inputSchema.properties as any
  assert.deepEqual(rules.properties.rules.items.oneOf.map((item: any) => [item.properties.type.const, item.required]), [['max_entry_notional', ['id', 'type', 'quote', 'limit']], ['cooldown_after_loss', ['id', 'type', 'seconds']]])
  assert.ok(!(tool.inputSchema.required ?? []).includes('rules'))
})

test('5,000 trades with long names after 2,500 losses at one moment still give a short answer', { timeout: 60_000 }, async (context) => {
  const { run } = await connect(context)
  const history = csv(Array.from({ length: 5000 }, (_, index) => {
    const id = `${String(index).padStart(4, '0')}${'x'.repeat(60)}`
    return { trade_id: id, asset: `A${index % 40}`, exit_price: index < 2500 ? '1' : '200', ...(index < 2500 ? {} : { opened_at: '2026-12-01T01:30:00Z', closed_at: '2026-12-01T03:00:00Z' }) }
  }))
  const start = performance.now()
  const { data, text } = await run('investigate_behavior', { csv: history, rules: RULES, ...made })
  context.diagnostic(`answered in ${Math.round(performance.now() - start)} ms with ${JSON.stringify(data).length} characters, ${text.length} of them text`)
  assert.equal(data.findings.at(-1).violations, 2500)
  const usual = csv(Array.from({ length: 1000 }, (_, index) => {
    const time = (minutes: number) => new Date(Date.UTC(2026, 11, 1) + (index * 30 + minutes) * 60_000).toISOString()
    return { trade_id: `T${index}`, asset: ['ALFA', 'BETA', 'GAMMA'][index % 3]!, opened_at: time(0), closed_at: time(25), exit_price: String(95 + (index * 7) % 11), quantity: String(1 + index % 20) }
  }))
  const answer = (await run('investigate_behavior', { csv: usual, rules: RULES, ...made }))
  context.diagnostic(`1,000 usual trades: ${JSON.stringify(answer.data).length} characters, ${answer.text.length} of them text`)
  assert.ok(JSON.stringify(data).length < 150_000 && text.length < 30_000, `${JSON.stringify(data).length} ${text.length}`)
})
