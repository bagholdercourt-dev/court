import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { build, type Metafile } from 'esbuild'
import { CASEFILE, digests, readJson, ROOT, SCHEMA_PATH } from './files.ts'
import { typesFromSchema } from './types.ts'

const require = createRequire(import.meta.url)
const Ajv = require('ajv').default as typeof import('ajv').default
const standaloneCode = require('ajv/dist/standalone').default as typeof import('ajv/dist/standalone/index.js').default

/** Turns the schema into plain functions now, so nothing has to generate code at run time. */
function validatorSource(): string {
  const schema = readJson(SCHEMA_PATH)
  const id: string = schema.$id
  const ajv = new Ajv({ schemas: [schema], discriminator: true, inlineRefs: false, strict: true, strictTypes: false, strictRequired: false, code: { source: true, esm: true } })
  const code = standaloneCode(ajv, {
    caseFile: id,
    paperhands: `${id}#/definitions/PaperhandsEvidence`,
    bagholder: `${id}#/definitions/BagholderEvidence`,
    exitLiquidity: `${id}#/definitions/ExitLiquidityEvidence`,
    portfolioStress: `${id}#/definitions/PortfolioStressEvidence`
  })
  return `// Written by scripts/build.ts\n${code}\nexport const evidence = { PAPERHANDS: paperhands, BAGHOLDER: bagholder, EXITLIQUIDITY: exitLiquidity, PORTFOLIO_STRESS: portfolioStress }\n`
}

const VALIDATOR_TYPES = `// Written by scripts/build.ts
export interface SchemaError { keyword: string; instancePath: string; params: Record<string, unknown> }
export interface SchemaCheck { (value: unknown): boolean; errors?: SchemaError[] | null }
export declare const caseFile: SchemaCheck
export declare const evidence: Record<'PAPERHANDS' | 'BAGHOLDER' | 'EXITLIQUIDITY' | 'PORTFOLIO_STRESS', SchemaCheck>
`

/** Names and licence texts of the outside code that really ended up inside a bundle. */
function notices(metafiles: Metafile[]): string {
  const used = metafiles.flatMap((metafile) => Object.values(metafile.outputs)).flatMap((output) => Object.entries(output.inputs)).filter(([, input]) => input.bytesInOutput > 0)
  const folders = new Set(used.flatMap(([path]) => /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(path)?.[1] ?? []))
  const parts = [...folders].sort().map((folder) => {
    const { name, version, license } = readJson(join(ROOT, folder, 'package.json'))
    const file = readdirSync(join(ROOT, folder)).find((entry) => /^licen[cs]e/i.test(entry))
    if (!file) throw new Error(`${name} has no licence file to pass on`)
    return `${name} ${version}\nLicence: ${license}\n\n${readFileSync(join(ROOT, folder, file), 'utf8').trim()}\n`
  })
  return `This package contains code from the projects below.\n\n${parts.join(`\n${'-'.repeat(72)}\n\n`)}`
}

async function bundle(folder: string, entry: string, options: { platform: 'neutral' | 'node'; banner?: string }): Promise<void> {
  const out = join(folder, 'dist')
  rmSync(out, { recursive: true, force: true })
  const result = await build({
    absWorkingDir: ROOT, entryPoints: [join(folder, 'src', entry)], outfile: join(out, entry.replace('.ts', '.js')), bundle: true, format: 'esm', platform: options.platform,
    mainFields: ['module', 'main'], target: options.platform === 'node' ? 'node22' : 'es2022', charset: 'utf8', legalComments: 'none', metafile: true, logLevel: 'warning',
    ...(options.banner ? { banner: { js: options.banner } } : {})
  })
  writeFileSync(join(folder, 'THIRD-PARTY-NOTICES.txt'), notices([validator.metafile, result.metafile]))
  copyFileSync(join(ROOT, 'LICENSE'), join(folder, 'LICENSE'))
}

const generated = join(CASEFILE, 'src/generated')
mkdirSync(generated, { recursive: true })
const validator = await build({
  absWorkingDir: ROOT, stdin: { contents: validatorSource(), resolveDir: ROOT, sourcefile: 'schema-validator.js' }, outfile: join(generated, 'schema-validator.js'),
  bundle: true, format: 'esm', platform: 'neutral', mainFields: ['main'], target: 'es2022', metafile: true, logLevel: 'warning'
})
writeFileSync(join(generated, 'schema-validator.d.ts'), VALIDATOR_TYPES)
writeFileSync(join(CASEFILE, 'src/types.ts'), typesFromSchema())

await bundle(CASEFILE, 'index.ts', { platform: 'neutral' })
execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', join(ROOT, 'scripts/tsconfig.types.json')], { stdio: 'inherit' })
mkdirSync(join(CASEFILE, 'dist/generated'))
copyFileSync(join(generated, 'schema-validator.d.ts'), join(CASEFILE, 'dist/generated/schema-validator.d.ts'))
for (const name of readdirSync(join(CASEFILE, 'dist')).filter((entry) => entry.endsWith('.d.ts'))) {
  const path = join(CASEFILE, 'dist', name)
  writeFileSync(path, readFileSync(path, 'utf8').replaceAll(/(from '\.\/[^']+)\.ts'/g, "$1.js'"))
}
if (existsSync(join(CASEFILE, 'fixtures/manifest.json'))) writeFileSync(join(CASEFILE, 'SHA256SUMS'), digests())

const mcp = join(ROOT, 'packages/mcp')
if (existsSync(join(mcp, 'src/server.ts'))) await bundle(mcp, 'server.ts', { platform: 'node', banner: '#!/usr/bin/env node' })
