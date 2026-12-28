import assert from 'node:assert/strict'
import { join } from 'node:path'
import { after, test } from 'node:test'
import * as sdk from '../packages/casefile/src/index.ts'
import { readJson } from '../scripts/files.ts'
import { installServer, talk } from './mcp-helpers.ts'
import { answersFrom, LINES, NAMES, readerAnswers, type Released } from './released-calls.ts'

const released = readJson(join(import.meta.dirname, 'released-answers.json')) as Released
const { bin, remove } = installServer()
after(remove)

/** Two tools also take trade reports now. Only these words and this limit may differ from the release. */
const CHANGED: Record<string, string[]> = {
  export_case: ['description', 'inputSchema.properties.case_id.description'],
  validate_case: ['description', 'inputSchema.properties.json.maxLength']
}
function without(tool: { name: string }): unknown {
  const copy = structuredClone(tool)
  for (const path of CHANGED[tool.name] ?? []) {
    const keys = path.split('.')
    const last = keys.pop()!
    const holder = keys.reduce<any>((value, key) => value[key], copy)
    assert.ok(last in holder, `${tool.name} ${path}`)
    delete holder[last]
  }
  return copy
}

test('every tool that was released still answers word for word the same', async () => {
  const now = answersFrom((await talk(bin, [], LINES, LINES.length + 1)).messages)
  for (const name of NAMES) assert.deepEqual(now.answers[name], released.answers[name], name)
  for (const tool of released.tools) assert.deepEqual(without(now.tools.find(({ name }) => name === tool.name)!), without(tool), tool.name)
})

test('the reader still gives every file the same result, and nothing it offered is gone', () => {
  assert.deepEqual(readerAnswers(sdk.parseCaseFile), released.reader)
  assert.deepEqual(released.exports.filter((name) => !(name in sdk)), [])
  assert.deepEqual([sdk.MAX_FILE_BYTES, sdk.SCHEMA_VERSIONS], [2 * 1024 * 1024, ['1.0', '1.1']])
})
