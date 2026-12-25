import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { MAX_FILE_BYTES, parseCaseFile } from '../packages/casefile/src/index.ts'
import { CASEFILE, readJson } from '../scripts/files.ts'

const path = join(CASEFILE, 'fixtures/valid/portfolio-stress-one-to-zero.json')
const text = readFileSync(path, 'utf8')
const code = (input: string | Uint8Array): string => { const result = parseCaseFile(input); return result.ok ? 'ok' : result.issues[0]!.code }

test('the size limit counts bytes and is exact', () => {
  assert.equal(code(text + ' '.repeat(MAX_FILE_BYTES - text.length)), 'ok')
  assert.equal(code(text + ' '.repeat(MAX_FILE_BYTES - text.length + 1)), 'too_large')
  assert.equal(code(new Uint8Array(MAX_FILE_BYTES + 1)), 'too_large')
  assert.equal(code(`"${'é'.repeat(MAX_FILE_BYTES / 2)}"`), 'too_large')
})

test('bytes that are not UTF-8 are refused, and a byte order mark is accepted', () => {
  assert.equal(code(new Uint8Array([0xff, 0xfe, 0x7b])), 'not_text')
  assert.equal(code(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)])), 'ok')
})

test('hostile files at the size limit are refused quickly', { timeout: 20_000 }, () => {
  const fill = (piece: string, start = '', end = '') => start + piece.repeat(Math.floor((MAX_FILE_BYTES - start.length - end.length) / piece.length)) + end
  const nested = Math.floor(MAX_FILE_BYTES / 2)
  const head = '{"schema":"bagholdercourt.case","schema_version":"1.0","department":"PORTFOLIO_STRESS","evidence":['
  const files = ['['.repeat(MAX_FILE_BYTES), '['.repeat(nested) + ']'.repeat(nested), fill('\\\\', '"', '"'), fill('a', '"', '"'), fill('{},', head, '{}]}'), fill('"\\"",', '[', '0]'), fill('"', '', '')]
  for (const file of files) {
    const start = performance.now()
    assert.notEqual(code(file), 'ok')
    assert.ok(performance.now() - start < 2000, `${file.slice(0, 20)} took ${Math.round(performance.now() - start)} ms`)
  }
})

test('the largest allowed portfolio works and one more position does not', () => {
  const file = readJson(path)
  const [position] = file.evidence
  const many = (count: number) => ({ ...file, evidence: Array.from({ length: count }, (_, index) => ({ ...position, id: `p${index}`, asset: `A${index}` })) })
  assert.equal(code(JSON.stringify(many(201))), 'findings_mismatch')
  assert.equal(code(JSON.stringify(many(202))), 'schema')
})

test('special property names do not slip through', () => {
  for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) assert.equal(code(text.replace('{', `{"${name}": {"polluted": true},`)), 'schema', name)
  assert.equal(({} as Record<string, unknown>)['polluted'], undefined)
  assert.equal(code(text.replace('"PORTFOLIO_STRESS"', '"constructor"')), 'schema')
})

test('messages never repeat what the file said', () => {
  for (const change of [(t: string) => t.replace('"USD"', '"SECRETVALUE!"'), (t: string) => t.replace('"kind": "position"', '"kind": "SECRETVALUE"'), (t: string) => t.replace('"schema":', '"SECRETVALUE": 1, "schema":')]) {
    const result = parseCaseFile(change(text))
    assert.ok(!result.ok)
    assert.ok(!JSON.stringify(result.issues).includes('SECRETVALUE'))
  }
})
