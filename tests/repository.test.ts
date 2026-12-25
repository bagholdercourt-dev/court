import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { readJson, ROOT } from '../scripts/files.ts'
import { LICENCES_PATH, licenceTable } from '../scripts/licences.ts'
import { SCOPED_FILES } from '../scripts/scope.ts'

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((file) => file && existsSync(join(ROOT, file)))
const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8')

test('the npm scope is only written where the scope script can change it', () => {
  const { scope } = (readJson(join(ROOT, 'package.json')) as { config: { scope: string } }).config
  assert.deepEqual(files.filter((file) => read(file).includes(scope) && !SCOPED_FILES.includes(file)), [])
  for (const file of SCOPED_FILES.filter((path) => path.startsWith('packages/') && path.endsWith('package.json') && existsSync(join(ROOT, path)))) assert.ok(readJson(join(ROOT, file)).name.startsWith(`${scope}/`), file)
})

test('no home folder paths are committed', () => {
  assert.deepEqual(files.filter((file) => file !== 'tests/repository.test.ts' && /\/home\/[a-z]|\/Users\/[a-z]/i.test(read(file))), [])
})

test('every dependency licence is recorded and permissive', () => {
  const table = licenceTable()
  assert.equal(readFileSync(LICENCES_PATH, 'utf8'), table)
  const { packages } = readJson(join(ROOT, 'package-lock.json')) as { packages: Record<string, { license?: string }> }
  for (const [path, { license }] of Object.entries(packages)) assert.match(license ?? '', /^(MIT|Apache-2\.0|BSD-[23]-Clause|ISC|0BSD)$/, path)
})
