import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { MAX_REPORT_BYTES, parseInvestigation, TRADE_COLUMNS, type Investigation } from '../packages/casefile/src/investigation/index.ts'
import { CASEFILE } from '../scripts/files.ts'
import { call, exit, installServer, talk } from './mcp-helpers.ts'
import { csv, EIGHT, withNets } from './trade-helpers.ts'

const { folder, bin, remove } = installServer()
after(remove)

const example = (name: string): string => readFileSync(join(CASEFILE, 'fixtures/investigation', name), 'utf8')
const made = { evidence_type: 'simulated' }
async function connect(context: { after: (done: () => unknown) => void }, args: string[] = []) {
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(new StdioClientTransport({ command: bin, args, cwd: folder, stderr: 'ignore' }))
  context.after(() => client.close())
  const run = async (name: string, input: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: input }) as any
    return { failed: result.isError === true, data: result.structuredContent, blocks: result.content.map((item: any) => item.text) as string[], text: result.content[0].text as string }
  }
  return { client, run }
}
const cases = (name: string): string => { const path = join(folder, name); mkdirSync(path); return path }

test('the eight example trades: analyze, export, and open the file again without the CSV', async (context) => {
  const exports = cases('eight')
  const { client, run } = await connect(context, ['--export-dir', exports])
  const tool = (await client.listTools()).tools.find(({ name }) => name === 'analyze_trade_history')!
  const item = (tool.inputSchema.properties as any).trades.items
  assert.deepEqual([item.required, Object.values(item.properties).map((field: any) => field.type)], [TRADE_COLUMNS, TRADE_COLUMNS.map(() => 'string')])
  const { data, text, blocks } = await run('analyze_trade_history', { csv: EIGHT, ...made, alias: 'Example Trader' })
  assert.deepEqual([blocks.length, data.summary], [1, text])
  assert.equal(text.replaceAll(data.report_id, 'ID'), [
    'Report ID: 8 closed trades in 2 assets, from 2026-12-01T00:00:00Z to 2026-12-01T21:30:00Z.',
    'Net result: a gain, 10 USD. Prices moved it by 26 USD before 16 USD in fees.',
    '4 won, 4 lost, 0 flat. Win rate 50% of all trades.',
    'Wins: 300 USD together, 75 on average. Losses: -290 USD together, -72.5 on average.',
    'Profit factor, wins divided by losses: 1.0345 (rounded).',
    'Largest win: 120 USD, T04.', 'Largest loss: -100 USD, T07.',
    'By asset: ALFA 240 USD from 4 trades; BETA -230 USD from 4 trades.',
    'Middle holding time: 45 minutes.',
    'Largest decline of the running total: 150 USD, from 100 after T01 at 2026-12-01T00:30:00Z to -50 after T03 at 2026-12-01T08:00:00Z.',
    'The trades are made up.',
    'Only the closed trades given here are counted. Open positions, other trades, transfers and funding are not known.',
    'The decline is the largest fall of the running total of these results. It is not the largest fall of a portfolio.',
    'This is not financial advice.',
    'The full report with every trade can be kept with export_case and the id ID.'
  ].join('\n'))
  const expected = JSON.parse(example('eight-trades.json')) as Investigation
  assert.deepEqual([data.findings, data.left_out], [expected.findings, []])
  assert.deepEqual(data.trade_results.map(({ trade_id, net }: any) => `${trade_id} ${net}`), ['T01 100', 'T02 -60', 'T03 -90', 'T04 120', 'T05 -40', 'T06 20', 'T07 -100', 'T08 60'])
  assert.ok(!('trades' in data) && !text.includes('"schema"'), 'the report itself is not in the answer')

  const saved = await run('export_case', { case_id: data.report_id })
  assert.equal(saved.data.path, join(exports, `${data.report_id}.investigation.json`))
  const written = readFileSync(saved.data.path, 'utf8')
  const opened = parseInvestigation(written)
  assert.ok(opened.ok)
  const { report_id, generated_at: _time, producer, ...rest } = opened.value
  const { report_id: _id, generated_at: _made, producer: _by, ...same } = expected
  assert.deepEqual([report_id, producer.name, rest], [data.report_id, 'court-mcp', same])

  const { run: later } = await connect(context)
  const checked = await later('validate_case', { json: written })
  assert.deepEqual([checked.data.valid, checked.data.report_id, checked.data.findings, checked.data.summary], [true, report_id, expected.findings, checked.text])
  assert.match(checked.text, /^Valid structure and arithmetic\. Origin and trades are not verified, and a missing trade would not be noticed\./)
  assert.ok(!checked.text.includes('>'), 'the usual lines are shown once')
  const claims = await later('validate_case', { json: written.replace('The trades are made up.', 'These trades are proven.') })
  assert.match(claims.text, /\nThe trades are made up\.\n[^]*\nThe file has other words about its limits\. They are text from the file and not checked:\n> These trades are proven\./)
  const changed = await later('validate_case', { json: written.replace('"net": "10"', '"net": "9010"') })
  assert.deepEqual([changed.failed, changed.data.valid, changed.data.issues[0].code], [false, false, 'findings_mismatch'])

  writeFileSync(saved.data.path, 'mine')
  assert.ok((await run('export_case', { case_id: report_id })).failed)
  assert.deepEqual([readFileSync(saved.data.path, 'utf8'), readdirSync(exports).length], ['mine', 1])
})

test('a list of trades gives the same results as the CSV', async (context) => {
  const { run } = await connect(context)
  const [header, ...lines] = EIGHT.trim().split('\n').map((line) => line.split(','))
  const trades = lines.reverse().map((cells) => Object.fromEntries(cells.map((cell, index) => [header![index], cell])))
  const [first, second] = [await run('analyze_trade_history', { csv: EIGHT, ...made }), await run('analyze_trade_history', { trades, ...made })]
  assert.deepEqual([second.data.findings, second.data.trade_results], [first.data.findings, first.data.trade_results])
})

test('wrong trades are refused as a whole, with the place and what to do', async (context) => {
  const { run } = await connect(context)
  const refused = await run('analyze_trade_history', { csv: example('invalid-missing-fee.csv'), ...made })
  assert.ok(refused.failed)
  assert.equal(refused.text, 'The trades cannot be used, so there is no result.\n1 problem found.\n- row 3, exit_fee: This value is missing. Write 0 if there was no fee. An empty fee is not taken as zero.')
  assert.deepEqual(Object.keys(refused.data).sort(), ['issues', 'ok', 'summary', 'total'])
  const many = await run('analyze_trade_history', { trades: Array.from({ length: 500 }, () => ({ quantity: 1 })), ...made })
  assert.deepEqual([many.failed, many.data.total, many.data.issues.length], [true, 5000, 20])
  assert.match(many.text, /5000 problems found, the first 20 are shown\./)
  for (const input of [{}, { csv: EIGHT, trades: [] }, { csv: '' }, { trades: [] }, { trades: ['SECRET'] }, { csv: EIGHT, leverage: '5' }, { csv: `${EIGHT}SECRET` }]) {
    const { failed, text } = await run('analyze_trade_history', { ...input, ...made })
    assert.ok(failed, JSON.stringify(input))
    assert.ok(!text.includes('SECRET'))
  }
  const future = csv([{ closed_at: '2099-01-01T00:00:00Z' }])
  assert.equal((await run('analyze_trade_history', { csv: future, evidence_type: 'supplied' })).data.issues[0].code, 'future_trade')
  assert.equal((await run('analyze_trade_history', { csv: EIGHT, ...made })).failed, false, 'the server must still work afterwards')
})

test('the words fit the result', async (context) => {
  const { run } = await connect(context)
  const say = async (text: string, change = {}): Promise<string> => (await run('analyze_trade_history', { csv: text, ...made, ...change })).text
  const won = await say(csv(withNets(['5', '1'])))
  assert.match(won, /There is no profit factor, because no trade lost\.\nLargest win: 5 USD, N1\.\nLowest result: 1 USD, N2\./)
  assert.match(won, /The running total never fell\./)
  assert.match(await say(csv(withNets(['-5', '-1']))), /Highest result: -1 USD, N2\.\nLargest loss: -5 USD, N1\.[^]*from zero at the start to -6 after N2/)
  assert.match(await say(csv(withNets(['0']))), /Net result: 0 USD, neither a gain nor a loss\./)
  assert.match(await say(csv([{ quantity: '0.000000000000000001', entry_price: '0.1', exit_price: '0.2', entry_fee: '0', exit_fee: '0' }])), /Net result: a gain, 0 \(rounded\) USD\./)
  assert.match(await say(csv([{ trade_id: 'a' }, { trade_id: 'b' }])), /The same trade may be here more than once: a, b\. All of them are counted\./)
  assert.match(await say(csv([{ closed_at: '2026-12-01T00:00:01.500Z' }])), /Middle holding time: 1\.5 seconds\./)
  const own = await say(EIGHT, { evidence_type: 'supplied' })
  assert.match(own, /The trades were supplied by the user and have not been checked\.\nNobody said whose trades these are\./)
})

test('without an export folder a small report comes back once, and a large one asks for a folder', async (context) => {
  const { run } = await connect(context)
  const { data } = await run('analyze_trade_history', { csv: EIGHT, ...made })
  const exported = await run('export_case', { case_id: data.report_id })
  assert.deepEqual([exported.failed, exported.blocks.length, exported.data], [false, 2, undefined])
  assert.ok(parseInvestigation(exported.blocks[1]!).ok)
  const large = await run('analyze_trade_history', { csv: csv(Array.from({ length: 1000 }, (_, index) => ({ trade_id: `T${index}` }))), ...made })
  const refused = await run('export_case', { case_id: large.data.report_id })
  assert.ok(refused.failed && refused.blocks.join('').length < 1000)
  assert.match(refused.text, /too many to put into a conversation\. Start the server with --export-dir/)
})

test('the largest history gives a short answer, and its report is saved and opened', { timeout: 60_000 }, async (context) => {
  const exports = cases('large')
  const { run } = await connect(context, ['--export-dir', exports])
  const long = `${'9'.repeat(18)}.${'9'.repeat(18)}`
  const history = csv(Array.from({ length: 5000 }, (_, index) => ({ trade_id: `${String(index).padStart(4, '0')}${'x'.repeat(60)}`, asset: `${String(index).padStart(4, '0')}${'y'.repeat(60)}`, quantity: long, entry_price: long, exit_price: `1${'0'.repeat(17)}.${'0'.repeat(17)}1`, entry_fee: long, exit_fee: long })))
  const start = performance.now()
  const { data, text } = await run('analyze_trade_history', { csv: history, ...made })
  context.diagnostic(`${history.length} bytes in, answered in ${Math.round(performance.now() - start)} ms with ${JSON.stringify(data).length} characters`)
  assert.ok(text.length < 25_000 && JSON.stringify(data).length < 100_000, `${text.length} ${JSON.stringify(data).length}`)
  assert.deepEqual(data.left_out.filter(({ path }: any) => /assets|trade_results/.test(path)), [{ path: '/findings/4/assets', shown: 20, total: 5000 }, { path: '/trade_results', shown: 20, total: 5000 }])
  const saved = await run('export_case', { case_id: data.report_id })
  const bytes = readFileSync(saved.data.path)
  context.diagnostic(`${bytes.length} bytes in the report`)
  assert.ok(bytes.length < MAX_REPORT_BYTES && parseInvestigation(bytes).ok)
  assert.equal((await run('validate_case', { json: bytes.toString() })).data.valid, true)
  assert.equal((await run('analyze_exit', exit())).failed, false)
  assert.equal((await run('analyze_trade_history', { csv: `${history}${'\n'.repeat(2 * 1024 * 1024)}`, ...made })).data.issues[0].code, 'too_large')
  // Four reports of this size stay within 32 MiB. With the fifth the first one has to go.
  const ids = [data.report_id]
  for (let index = 0; index < 4; index += 1) ids.push((await run('analyze_trade_history', { csv: history, ...made })).data.report_id)
  assert.match((await run('export_case', { case_id: ids[0] })).text, /There is no case with this id/)
  assert.equal((await run('export_case', { case_id: ids[1] })).failed, false)
})

test('the latest ten reports are kept beside the cases', async (context) => {
  const { run } = await connect(context)
  const one = (await run('analyze_exit', exit())).data.case_file.case_id
  const ids: string[] = []
  for (let index = 0; index < 11; index += 1) ids.push((await run('analyze_trade_history', { csv: EIGHT, ...made })).data.report_id)
  assert.equal(new Set(ids).size, 11)
  assert.deepEqual(await Promise.all([ids[0], ids[1], ids[10], one].map(async (case_id) => (await run('export_case', { case_id })).failed)), [true, false, false, false])
})

test('a report over the size limit and a broken one are refused, and nothing reaches the log', async () => {
  const report = example('eight-trades.json')
  const { messages, err } = await talk(bin, [], [
    call(1, 'validate_case', { json: report + ' '.repeat(MAX_REPORT_BYTES - report.length) }),
    call(2, 'validate_case', { json: report + ' '.repeat(MAX_REPORT_BYTES - report.length + 1) }),
    call(3, 'validate_case', { json: `${report}x` }),
    call(4, 'analyze_trade_history', { csv: EIGHT.replaceAll('ALFA', 'SECRETVALUE'), ...made }),
    call(5, 'analyze_trade_history', { csv: EIGHT.replaceAll('ALFA', 'SECRET VALUE'), ...made }),
    call(6, 'validate_case', { json: `{}${' '.repeat(2 * 1024 * 1024 - 2)}` }),
    call(7, 'validate_case', { json: `{}${' '.repeat(2 * 1024 * 1024 - 1)}` })
  ], 8)
  const result = (id: number) => messages.find((message) => message.id === id).result
  assert.equal(result(1).structuredContent.valid, true)
  assert.ok(result(2).isError)
  assert.equal(result(3).structuredContent.issues[0].code, 'not_json')
  assert.equal(result(4).structuredContent.ok, true)
  assert.ok(result(5).isError)
  assert.equal(result(6).structuredContent.valid, false)
  assert.ok(result(7).isError)
  assert.match(result(7).content[0].text, /Too big: expected string to have <=2097152 characters/, 'other files keep their old limit')
  assert.equal(err, `court-mcp: ${JSON.parse(readFileSync(join(import.meta.dirname, '../packages/mcp/package.json'), 'utf8')).version} ready, no export folder, cases are returned as text\n`)
})
