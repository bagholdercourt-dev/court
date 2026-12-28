import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { parseCaseFile } from '../packages/casefile/src/index.ts'
import { CASEFILE } from '../scripts/files.ts'
import { exit, installServer } from './mcp-helpers.ts'

const { folder, bin, remove } = installServer()
after(remove)

async function connect(args: string[] = []): Promise<Client> {
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(new StdioClientTransport({ command: bin, args, cwd: folder, stderr: 'ignore' }))
  return client
}
const run = async (client: Client, name: string, args: Record<string, unknown>): Promise<{ failed: boolean; data: any; text: string }> => {
  const result = await client.callTool({ name, arguments: args }) as any
  return { failed: result.isError === true, data: result.structuredContent, text: result.content.map((item: any) => item.text).join('\n') }
}

test('analyze, export and validate one real case', async (context) => {
  const exports = join(folder, 'cases')
  mkdirSync(exports)
  const client = await connect(['--export-dir', exports])
  context.after(() => client.close())
  assert.deepEqual((await client.listTools()).tools.map(({ name }) => name).sort(), ['analyze_entry', 'analyze_exit', 'analyze_holding', 'analyze_trade_history', 'export_case', 'investigate_behavior', 'stress_test_portfolio', 'validate_case'])

  const { data } = await run(client, 'analyze_exit', exit())
  const file = data.case_file
  assert.deepEqual([file.findings[0].profit, file.findings[0].profit_pct, file.findings[1].difference, file.verdict.decision], ['250', '25', '550', 'UNRATED'])

  const saved = await run(client, 'export_case', { case_id: file.case_id })
  assert.equal(saved.data.path, join(exports, `${file.case_id}.bhc.json`))
  const bytes = readFileSync(saved.data.path)
  assert.ok(!('json' in saved.data), 'a saved file is not repeated in the answer')
  assert.deepEqual(parseCaseFile(bytes), { ok: true, value: file })
  const fixture = JSON.parse(readFileSync(join(CASEFILE, 'fixtures/valid/paperhands-later-higher.json'), 'utf8'))
  assert.deepEqual(file.findings.map(({ evidence_refs: _, ...rest }: any) => rest), fixture.findings.map(({ evidence_refs: _, ...rest }: any) => rest))

  const checked = await run(client, 'validate_case', { json: bytes.toString() })
  assert.deepEqual([checked.data.valid, checked.data.case_id, checked.data.decision], [true, file.case_id, 'UNRATED'])
  assert.match(checked.text, /not verified/)
  const edited = await run(client, 'validate_case', { json: bytes.toString().replace('"profit": "250"', '"profit": "9250"') })
  assert.deepEqual([edited.data.valid, edited.data.issues[0].code], [false, 'findings_mismatch'])

  writeFileSync(saved.data.path, 'mine')
  const again = await run(client, 'export_case', { case_id: file.case_id })
  assert.ok(again.failed)
  assert.equal(readFileSync(saved.data.path, 'utf8'), 'mine')
  assert.equal(readdirSync(exports).length, 1)
})

test('every answer says the same in its text and in its structured part, and carries the file once', async (context) => {
  const client = await connect()
  context.after(() => client.close())
  const analyzed = await client.callTool({ name: 'analyze_exit', arguments: exit() }) as any
  const { case_file, summary, rule_review } = analyzed.structuredContent
  assert.deepEqual(analyzed.content, [{ type: 'text', text: summary }])
  assert.ok(!summary.includes('"schema"'))
  assert.deepEqual(rule_review, { outcome: 'no_rule' })
  const json = JSON.stringify(case_file)
  for (const args of [{ json }, { json: '{}' }]) {
    const { content, structuredContent } = await client.callTool({ name: 'validate_case', arguments: args }) as any
    assert.deepEqual(content, [{ type: 'text', text: structuredContent.summary }])
  }
  const refused = await client.callTool({ name: 'analyze_exit', arguments: exit({ quantity: '1,000' }) }) as any
  assert.ok(refused.isError)
  assert.match(refused.structuredContent.summary, /^The evidence cannot be used\. No case was made\.\n- \/quantity: Use plain digits/)
  assert.deepEqual(refused.content, [{ type: 'text', text: refused.structuredContent.summary }])
})

test('a rule is judged without a later price, and a later rule is never called the original plan', async (context) => {
  const client = await connect()
  context.after(() => client.close())
  const T0 = '2026-12-23T12:00:00Z'
  const open = await run(client, 'analyze_exit', exit({ later: undefined, rule: { min_gain_pct: '50', declared_at: T0 } }))
  assert.deepEqual([open.data.case_file.verdict.decision, open.data.rule_review.outcome, open.data.rule_review.timing], ['INSUFFICIENT_EVIDENCE', 'broken', 'original'])
  assert.match(open.text, /Declared rule: broken\. The rule was to sell only at a gain of at least 50%\. It was declared at or before the purchase/)
  assert.match(open.text, /exit\.later_value: not calculated without a later value and its time/)
  const late = await run(client, 'analyze_exit', exit({ evidence_type: 'supplied', sale: { proceeds: '1250', fees_deducted: '0', at: '2026-12-24T12:00:00Z' }, later: undefined, rule: { min_gain_pct: '20', declared_at: '2026-12-24T00:00:00Z' } }))
  assert.deepEqual([late.data.rule_review.outcome, late.data.rule_review.timing, late.data.rule_review.dates], ['kept', 'retrospective', 'user_declared'])
  assert.match(late.text, /It is not the original plan/)
  assert.match(late.text, /come from the user and were not checked/)
  assert.doesNotMatch(late.text, /in advance|verified/)
  const judged = await run(client, 'analyze_exit', exit({ rule: { min_gain_pct: '20', declared_at: '2026-12-24T00:00:00Z' } }))
  assert.equal(judged.data.case_file.verdict.decision, 'ACQUITTED')
  assert.match(judged.text, /Verdict: Acquitted, but only on a rule declared after the purchase\. This is no answer to whether the original plan was followed\./)
  const planned = await run(client, 'analyze_exit', exit({ rule: { min_gain_pct: '20', declared_at: T0 } }))
  assert.match(planned.text, /Verdict: Acquitted\. The declared rule was kept\./)
  const checked = await run(client, 'validate_case', { json: JSON.stringify(late.data.case_file) })
  assert.deepEqual(checked.data.rule_review, late.data.rule_review)
})

test('without an export folder the case comes back as text and nothing is written', async (context) => {
  const client = await connect()
  context.after(() => client.close())
  const before = readdirSync(folder, { recursive: true }).length
  const { data } = await run(client, 'analyze_exit', exit())
  const exported = await run(client, 'export_case', { case_id: data.case_file.case_id })
  assert.equal(exported.data.saved, false)
  assert.ok(parseCaseFile(exported.data.json).ok)
  assert.equal(readdirSync(folder, { recursive: true }).length, before)
})

test('verdicts, missing evidence and number spelling', async (context) => {
  const client = await connect()
  context.after(() => client.close())
  const decide = async (change: Record<string, unknown>) => (await run(client, 'analyze_exit', exit(change))).data.case_file
  const declared_at = '2026-12-23T12:00:00Z'
  assert.equal((await decide({ rule: { min_gain_pct: '50', declared_at } })).verdict.decision, 'GUILTY')
  assert.equal((await decide({ rule: { min_gain_pct: '25.0', declared_at } })).verdict.decision, 'ACQUITTED')
  assert.equal((await decide({ later: undefined })).verdict.decision, 'INSUFFICIENT_EVIDENCE')
  assert.equal((await decide({ quantity: '010.500' })).evidence[0].quantity, '10.5')
  const lower = await decide({ later: { value: '900', at: '2026-12-25T12:00:00Z' } })
  assert.deepEqual([lower.findings[1].difference, lower.verdict.decision], ['-350', 'UNRATED'])
})

test('bad evidence is refused with the field the caller must fix', async (context) => {
  const client = await connect()
  context.after(() => client.close())
  const sale = { proceeds: '1250', fees_deducted: '0', at: '2026-12-24T12:00:00Z' }
  const cases: [Record<string, unknown>, string, string][] = [
    [{ quantity: '-1' }, 'schema', '/quantity'],
    [{ quantity: '1,000' }, 'schema', '/quantity'],
    [{ currency: 'usd' }, 'schema', '/currency'],
    [{ asset: 'A\u202EB' }, 'schema', '/asset'],
    [{ purchase: { cost: '0', fees_included: '0', at: '2026-12-23T12:00:00Z' } }, 'schema', '/purchase/cost'],
    [{ purchase: { cost: '1e3', fees_included: '0', at: '2026-12-23T12:00:00Z' } }, 'schema', '/purchase/cost'],
    [{ purchase: { cost: '1', fees_included: '2', at: '2026-12-23T12:00:00Z' } }, 'fees_exceed_cost', '/purchase/fees_included'],
    [{ sale: { ...sale, at: '2026-12-22T12:00:00Z' } }, 'out_of_order', '/sale/at'],
    [{ sale: { ...sale, at: '2026-02-30T12:00:00Z' } }, 'invalid_time', '/sale/at'],
    [{ sale: { ...sale, at: 'yesterday' } }, 'schema', '/sale/at'],
    [{ evidence_type: 'supplied', later: { value: '1', at: '2099-01-01T00:00:00Z' } }, 'future_evidence', '/later/at'],
    [{ evidence_type: 'supplied', rule: { min_gain_pct: '5', declared_at: '2099-01-01T00:00:00Z' } }, 'future_evidence', '/rule/declared_at'],
    [{ rule: { min_gain_pct: '-5', declared_at: '2026-12-23T12:00:00Z' } }, 'out_of_range', '/rule/min_gain_pct']
  ]
  for (const [change, code, path] of cases) {
    const { failed, data } = await run(client, 'analyze_exit', exit(change))
    assert.ok(failed, path)
    assert.deepEqual([data.issues[0].code, data.issues[0].path], [code, path])
  }
  assert.ok((await run(client, 'export_case', { case_id: '../../etc/passwd' })).failed)
  assert.ok((await run(client, 'export_case', { case_id: 'BHC-UNKNOWN' })).failed)
  assert.equal((await run(client, 'analyze_exit', exit())).failed, false, 'the server must still work afterwards')
})
