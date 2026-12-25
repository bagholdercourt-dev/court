import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { call, exit, installServer, talk } from './mcp-helpers.ts'

const { folder, bin, remove } = installServer()
after(remove)

test('standard output holds only protocol messages and the server stops with its input', async () => {
  const { code, messages, err } = await talk(bin, [], [call(1, 'analyze_exit', exit()), call(2, 'nothing', {})], 3)
  assert.equal(code, 0)
  assert.deepEqual(messages.map(({ jsonrpc }) => jsonrpc), ['2.0', '2.0', '2.0'])
  assert.deepEqual(messages.map(({ id }) => id).sort(), [0, 1, 2])
  assert.match(err, /ready/)
})

test('broken lines and wrong shapes do not stop the server or leak into the log', async () => {
  const wrong = [exit({ quantity: 10 }), exit({ extra: 'SECRETVALUE' }), {}, exit({ asset: 'x'.repeat(65) })]
  const { messages, err } = await talk(bin, [], ['{SECRETVALUE', ...wrong.map((args, index) => call(index + 1, 'analyze_exit', args)), call(9, 'analyze_exit', exit())], 6)
  for (let id = 1; id <= wrong.length; id += 1) { const answer = messages.find((message) => message.id === id); assert.ok(answer.error || answer.result.isError, `${id}`) }
  assert.ok(messages.find((message) => message.id === 9).result.structuredContent.ok)
  assert.doesNotMatch(err, /SECRETVALUE/)
})

test('a file over the size limit is refused and the server keeps going', async () => {
  const { messages } = await talk(bin, [], [call(1, 'validate_case', { json: ' '.repeat(2 * 1024 * 1024 + 1) }), call(2, 'validate_case', { json: 'é'.repeat(1.5 * 1024 * 1024) }), call(3, 'validate_case', { json: '{}' })], 4)
  const answer = (id: number) => messages.find((message) => message.id === id)
  assert.ok(answer(1).error || answer(1).result.isError)
  assert.equal(answer(2).result.structuredContent.issues[0].code, 'too_large')
  assert.equal(answer(3).result.structuredContent.issues[0].code, 'not_a_case_file')
})

test('only the latest 100 cases are kept', async () => {
  const { messages } = await talk(bin, [], Array.from({ length: 101 }, (_, index) => call(index + 1, 'analyze_exit', exit())), 102)
  assert.equal(new Set(messages.slice(1).map(({ result }) => result.structuredContent.case_file.case_id)).size, 101)
})

test('it works with the network off', async (context) => {
  if (spawnSync('unshare', ['-rn', 'true']).status !== 0) return context.skip('this system cannot open a private network namespace')
  const { messages } = await talk('unshare', ['-rn', bin], [call(1, 'analyze_exit', exit())], 2)
  assert.ok(messages[1].result.structuredContent.ok)
})

test('command line mistakes go to standard error and stop the server', () => {
  for (const args of [['--export-dir', join(folder, 'missing')], ['--export-dir', join(folder, 'package.json')], ['--unknown'], ['extra']]) {
    const { status, stdout, stderr } = spawnSync(bin, args, { encoding: 'utf8', input: '' })
    assert.deepEqual([status, stdout], [2, ''], args.join(' '))
    assert.match(stderr, /^court-mcp: /)
  }
  assert.match(spawnSync(bin, ['--version'], { encoding: 'utf8' }).stdout, /^[0-9]+\.[0-9]+\.[0-9]+\n$/)
})
