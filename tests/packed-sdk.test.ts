import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { CASEFILE, readJson } from '../scripts/files.ts'
import { pack } from '../scripts/pack.ts'

/** Installs the packed SDK in an empty folder far from this repository and uses it from there. */
const folder = mkdtempSync(join(tmpdir(), 'casefile-'))
const { name } = readJson(join(CASEFILE, 'package.json')) as { name: string }
const run = (args: string[]) => execFileSync(process.execPath, args, { cwd: folder, encoding: 'utf8', env: { PATH: process.env['PATH'] ?? '' } })

before(() => {
  const [sdk] = pack(join(folder, 'pack'))
  writeFileSync(join(folder, 'package.json'), '{"private":true,"type":"module"}')
  execFileSync('npm', ['install', '--offline', '--no-audit', '--no-fund', sdk!.path], { cwd: folder, stdio: 'pipe' })
  writeFileSync(join(folder, 'use.js'), `
    import { readFileSync } from 'node:fs'
    import { fileURLToPath } from 'node:url'
    import { parseCaseFile, serializeCaseFile } from '${name}'
    const read = (file) => readFileSync(fileURLToPath(import.meta.resolve('${name}/fixtures/' + file)))
    const manifest = JSON.parse(read('manifest.json'))
    for (const { file } of manifest.valid) { const result = parseCaseFile(read(file)); if (!result.ok || serializeCaseFile(result.value).value !== read(file).toString()) throw new Error(file) }
    for (const { file, code } of manifest.invalid) { const result = parseCaseFile(read(file)); if (result.ok || result.issues[0].code !== code) throw new Error(file) }
    console.log(manifest.valid.length + manifest.invalid.length)
  `)
  writeFileSync(join(folder, 'use-trades.js'), `
    import { readFileSync } from 'node:fs'
    import { fileURLToPath } from 'node:url'
    const read = (file) => readFileSync(fileURLToPath(import.meta.resolve('${name}/fixtures/investigation/' + file)))
    const manifest = JSON.parse(read('manifest.json'))
    const files = new Map([...manifest.csv.valid, ...manifest.csv.invalid, ...manifest.valid, ...manifest.invalid].map(({ file }) => [file, new Uint8Array(read(file))]))
    delete globalThis.Buffer
    delete globalThis.process
    const { parseInvestigation, readTradesCsv, serializeInvestigation } = await import('${name}/investigation')
    const same = (a, b) => a.length === b.length && a.every((byte, index) => byte === b[index])
    for (const { file } of manifest.csv.valid) if (!readTradesCsv(files.get(file)).ok) throw new Error(file)
    for (const { file } of manifest.valid) { const result = parseInvestigation(files.get(file)); if (!result.ok || !same(new TextEncoder().encode(serializeInvestigation(result.value).value), files.get(file))) throw new Error(file) }
    for (const [list, open] of [[manifest.csv.invalid, readTradesCsv], [manifest.invalid, parseInvestigation]]) for (const { file, code } of list) { const result = open(files.get(file)); if (result.ok || result.issues[0].code !== code) throw new Error(file) }
    console.log(files.size)
  `)
})
after(() => rmSync(folder, { recursive: true, force: true }))

const total = (): string => { const { valid, invalid } = readJson(join(CASEFILE, 'fixtures/manifest.json')); return `${valid.length + invalid.length}\n` }

const trades = (): string => { const { csv, valid, invalid } = readJson(join(CASEFILE, 'fixtures/investigation/manifest.json')); return `${csv.valid.length + csv.invalid.length + valid.length + invalid.length}\n` }

test('the packed SDK handles every fixture in a clean folder', () => assert.equal(run(['use.js']), total()))
test('trades and their reports work without anything that only Node has', () => assert.equal(run(['use-trades.js']), trades()))

test('it works where turning text into code is forbidden', () => {
  assert.equal(run(['--disallow-code-generation-from-strings', 'use.js']), total())
  assert.equal(run(['--disallow-code-generation-from-strings', 'use-trades.js']), trades())
  assert.throws(() => execFileSync(process.execPath, ['--disallow-code-generation-from-strings', '-e', 'new Function("return 1")'], { stdio: 'pipe' }), 'the flag must really block code generation')
})

test('it works with the network off', (context) => {
  const probe = spawnSync('unshare', ['-rn', 'true'])
  if (probe.status !== 0) return context.skip('this system cannot open a private network namespace')
  assert.equal(execFileSync('unshare', ['-rn', process.execPath, 'use.js'], { cwd: folder, encoding: 'utf8' }), total())
  assert.equal(execFileSync('unshare', ['-rn', process.execPath, 'use-trades.js'], { cwd: folder, encoding: 'utf8' }), trades())
})

test('its types work for a strict TypeScript project', () => {
  writeFileSync(join(folder, 'use.ts'), `
    import { parseCaseFile, type CaseFile } from '${name}'
    import { buildInvestigation, readTradesCsv, type Investigation } from '${name}/investigation'
    const dataset = readTradesCsv('')
    if (dataset.ok) { const report = buildInvestigation({ dataset: dataset.value, subject: { type: 'self' }, provenance: { type: 'supplied' }, report_id: 'ONE', generated_at: '', producer: { name: '', version: '' } }); if (report.ok) for (const finding of report.value.findings) if (finding.id === 'trades.result') finding.net.toUpperCase() }
    else dataset.issues[0]?.remedy?.toUpperCase()
    // @ts-expect-error the types must be real and not any
    const other: Investigation = dataset
    export { other }
    const result = parseCaseFile('{}')
    if (result.ok) { const file: CaseFile = result.value; if (file.department === 'PAPERHANDS') for (const item of file.evidence) if (item.kind === 'sale') item.proceeds.toUpperCase() }
    else result.issues[0]?.message.toUpperCase()
    // @ts-expect-error the types must be real and not any
    const wrong: number = result.ok
    export { wrong }
  `)
  const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc')
  for (const kind of [['NodeNext', 'NodeNext'], ['ESNext', 'Bundler']]) run([tsc, '--noEmit', '--strict', '--target', 'ES2022', '--lib', 'ES2022,DOM', '--module', kind[0]!, '--moduleResolution', kind[1]!, 'use.ts'])
})

test('the package holds only what it should', () => {
  const packed = join(folder, 'node_modules', name)
  const manifest = readJson(join(packed, 'package.json')) as Record<string, unknown>
  assert.equal(manifest['dependencies'], undefined)
  for (const file of ['LICENSE', 'THIRD-PARTY-NOTICES.txt', 'SHA256SUMS', 'README.md', 'schema/case-file.schema.json', 'schema/investigation.schema.json']) assert.ok(readFileSync(join(packed, file)).length > 0, file)
  const [cases, investigations] = ['dist/index.js', 'dist/investigation/index.js'].map((file) => readFileSync(join(packed, file), 'utf8').replaceAll(/^\s*\/\/.*$/gm, '')) as [string, string]
  for (const code of [cases, investigations]) {
    assert.doesNotMatch(code, /\beval\(|new Function|\bfetch\(|XMLHttpRequest|WebSocket|https?:\/\/(?!json-schema\.org)/)
    assert.doesNotMatch(code, /^import |\bimport\(|= require\(/m, 'it must stand alone')
  }
  assert.ok(!cases.includes('bagholdercourt.investigation'), 'a page that only opens Case Files does not load the rest')
  const listed = [...readFileSync(join(packed, 'THIRD-PARTY-NOTICES.txt'), 'utf8').matchAll(/^(\S+ [0-9]+\.[0-9]+\.[0-9]+)$/gm)].map((match) => match[1])
  assert.deepEqual(listed, ['ajv 8.20.0', 'base64-js 1.5.1', 'buffer 6.0.3', 'csv-parse 7.0.3', 'fast-deep-equal 3.1.3', 'ieee754 1.2.1'], 'something new is inside the package, so check its licence before adding it here')
})
