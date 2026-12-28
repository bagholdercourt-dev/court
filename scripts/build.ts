import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { build, type Metafile } from 'esbuild'
import { CASEFILE, digests, INVESTIGATION_SCHEMA_PATH, readJson, ROOT, SCHEMA_PATH } from './files.ts'
import { typesFromSchema } from './types.ts'

const require = createRequire(import.meta.url)
const Ajv = require('ajv').default as typeof import('ajv').default
const standaloneCode = require('ajv/dist/standalone').default as typeof import('ajv/dist/standalone/index.js').default

/** Turns a schema into plain functions now, so nothing has to generate code at run time. */
function functionsFor(path: string, names: (id: string) => Record<string, string>): string {
  const schema = readJson(path)
  const ajv = new Ajv({ schemas: [schema], discriminator: true, inlineRefs: false, strict: true, strictTypes: false, strictRequired: false, code: { source: true, esm: true } })
  return `// Written by scripts/build.ts\n${standaloneCode(ajv, names(schema.$id))}\n`
}

function caseFileSource(): string {
  const code = functionsFor(SCHEMA_PATH, (id) => ({
    caseFile: id,
    paperhands: `${id}#/definitions/PaperhandsEvidence`,
    bagholder: `${id}#/definitions/BagholderEvidence`,
    exitLiquidity: `${id}#/definitions/ExitLiquidityEvidence`,
    portfolioStress: `${id}#/definitions/PortfolioStressEvidence`
  }))
  return `${code}export const evidence = { PAPERHANDS: paperhands, BAGHOLDER: bagholder, EXITLIQUIDITY: exitLiquidity, PORTFOLIO_STRESS: portfolioStress }\n`
}

const VALIDATOR_TYPES = `// Written by scripts/build.ts
export interface SchemaError { keyword: string; instancePath: string; params: Record<string, unknown> }
export interface SchemaCheck { (value: unknown): boolean; errors?: SchemaError[] | null }
export declare const caseFile: SchemaCheck
export declare const evidence: Record<'PAPERHANDS' | 'BAGHOLDER' | 'EXITLIQUIDITY' | 'PORTFOLIO_STRESS', SchemaCheck>
`
const INVESTIGATION_VALIDATOR_TYPES = `// Written by scripts/build.ts
import type { SchemaCheck } from './schema-validator.js'
export declare const investigation: SchemaCheck
`

const licenceIn = (folder: string): string | undefined => {
  const file = existsSync(folder) ? readdirSync(folder).find((entry) => /^licen[cs]e/i.test(entry)) : undefined
  return file && readFileSync(join(folder, file), 'utf8').trim()
}

/** Libraries mark a project they copied into their own files with "#region .../NAME@VERSION/node_modules/NAME/". */
function copiedInside(path: string): { name: string; version: string }[] {
  const marks = readFileSync(join(ROOT, path), 'utf8').matchAll(/#region (\S*)node_modules\/((?:@[^/\s]+\/)?[^/\s]+)\//g)
  return [...marks].map(([, folder, name]) => {
    const version = /@([0-9]+\.[0-9]+\.[0-9]+[^_/]*)[^/]*\/$/.exec(folder!)?.[1]
    if (!version) throw new Error(`${path} contains a copy of ${name} without a version`)
    return { name: name!, version }
  })
}

/** Names and licence texts of the outside code that really ended up inside a bundle. */
function notices(metafiles: Metafile[]): string {
  const used = metafiles.flatMap((metafile) => Object.values(metafile.outputs)).flatMap((output) => Object.entries(output.inputs)).filter(([, input]) => input.bytesInOutput > 0)
  const parts = new Map<string, string>()
  const copies = new Map<string, { name: string; version: string; holder: string }>()
  for (const [path] of used) {
    const folder = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(path)?.[1]
    if (!folder) continue
    const { name, version, license } = readJson(join(ROOT, folder, 'package.json'))
    const text = licenceIn(join(ROOT, folder))
    if (!text) throw new Error(`${name} has no licence file to pass on`)
    parts.set(`${name} ${version}`, `${name} ${version}\nLicence: ${license}\n\n${text}\n`)
    for (const copy of copiedInside(path)) copies.set(`${copy.name} ${copy.version}`, { ...copy, holder: name })
  }
  for (const [id, { name, version, holder }] of copies) {
    if (parts.has(id)) continue
    const stored = join(ROOT, 'licences', `${name.replace('/', '__')}@${version}.txt`)
    const installed = join(ROOT, 'node_modules', name)
    const same = existsSync(installed) && readJson(join(installed, 'package.json')).version === version
    const text = (same ? licenceIn(installed) : undefined) ?? (existsSync(stored) ? readFileSync(stored, 'utf8').trim() : undefined)
    if (!text) throw new Error(`${holder} contains a copy of ${id}. Put its licence in ${stored}`)
    parts.set(id, `${id}, copied inside ${holder}\n\n${text}\n`)
  }
  const sorted = [...parts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, part]) => part)
  return `This package contains code from the projects below.\n\n${sorted.join(`\n${'-'.repeat(72)}\n\n`)}`
}

interface Entry { from: string; platform: 'neutral' | 'node'; banner?: string; buffer?: boolean }

/** Every entry becomes one file that stands alone, so a page only loads what it uses. */
async function bundle(folder: string, entries: Entry[], validators: Metafile[]): Promise<void> {
  const out = join(folder, 'dist')
  rmSync(out, { recursive: true, force: true })
  const metafiles = [...validators]
  for (const { from, platform, banner, buffer } of entries) {
    const { metafile } = await build({
      absWorkingDir: ROOT, entryPoints: [join(folder, 'src', from)], outfile: join(out, from.replace('.ts', '.js')), bundle: true, format: 'esm', platform,
      mainFields: ['module', 'main'], target: platform === 'node' ? 'node22' : 'es2022', charset: 'utf8', legalComments: 'none', metafile: true, logLevel: 'warning',
      ...(banner ? { banner: { js: banner } } : {}), ...(buffer ? { inject: [join(ROOT, 'scripts/browser-buffer.js')] } : {})
    })
    metafiles.push(metafile)
  }
  writeFileSync(join(folder, 'THIRD-PARTY-NOTICES.txt'), notices(metafiles))
  copyFileSync(join(ROOT, 'LICENSE'), join(folder, 'LICENSE'))
}

/** Declarations name each other with .ts, but a project that uses the package looks for .js. */
function fixDeclarations(folder: string): void {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) fixDeclarations(path)
    else if (entry.name.endsWith('.d.ts')) writeFileSync(path, readFileSync(path, 'utf8').replaceAll(/(from '\.[^']+)\.ts'/g, "$1.js'"))
  }
}

const generated = join(CASEFILE, 'src/generated')
mkdirSync(generated, { recursive: true })
const validators: Metafile[] = []
for (const [name, contents, types] of [['schema-validator', caseFileSource(), VALIDATOR_TYPES], ['investigation-validator', functionsFor(INVESTIGATION_SCHEMA_PATH, (id) => ({ investigation: id })), INVESTIGATION_VALIDATOR_TYPES]] as const) {
  const { metafile } = await build({
    absWorkingDir: ROOT, stdin: { contents, resolveDir: ROOT, sourcefile: `${name}.js` }, outfile: join(generated, `${name}.js`),
    bundle: true, format: 'esm', platform: 'neutral', mainFields: ['main'], target: 'es2022', metafile: true, logLevel: 'warning'
  })
  validators.push(metafile)
  writeFileSync(join(generated, `${name}.d.ts`), types)
}
writeFileSync(join(CASEFILE, 'src/types.ts'), typesFromSchema(SCHEMA_PATH))
writeFileSync(join(CASEFILE, 'src/investigation/types.ts'), typesFromSchema(INVESTIGATION_SCHEMA_PATH))

await bundle(CASEFILE, [{ from: 'index.ts', platform: 'neutral' }, { from: 'investigation/index.ts', platform: 'neutral', buffer: true }], validators)
execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', join(ROOT, 'scripts/tsconfig.types.json')], { stdio: 'inherit' })
mkdirSync(join(CASEFILE, 'dist/generated'), { recursive: true })
for (const name of ['schema-validator.d.ts', 'investigation-validator.d.ts']) copyFileSync(join(generated, name), join(CASEFILE, 'dist/generated', name))
fixDeclarations(join(CASEFILE, 'dist'))
if (existsSync(join(CASEFILE, 'fixtures/manifest.json'))) writeFileSync(join(CASEFILE, 'SHA256SUMS'), digests())

const mcp = join(ROOT, 'packages/mcp')
if (existsSync(join(mcp, 'src/server.ts'))) await bundle(mcp, [{ from: 'server.ts', platform: 'node', banner: '#!/usr/bin/env node' }], validators)
