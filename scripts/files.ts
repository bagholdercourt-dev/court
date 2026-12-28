import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const ROOT = resolve(import.meta.dirname, '..')
export const CASEFILE = join(ROOT, 'packages/casefile')
export const SCHEMA_PATH = join(CASEFILE, 'schema/case-file.schema.json')
export const INVESTIGATION_SCHEMA_PATH = join(CASEFILE, 'schema/investigation.schema.json')
export const readJson = (path: string): any => JSON.parse(readFileSync(path, 'utf8'))
export const sha256 = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex')

/** Digests of the schemas and every fixture, in the format sha256sum -c reads. */
export function digests(): string {
  const list = (folder: string): string[] => readdirSync(join(CASEFILE, folder)).sort().map((name) => `${folder}/${name}`)
  const files = ['schema/case-file.schema.json', 'schema/investigation.schema.json', 'fixtures/manifest.json', ...list('fixtures/invalid'), ...list('fixtures/investigation'), ...list('fixtures/valid')]
  return files.map((file) => `${sha256(join(CASEFILE, file))}  ${file}\n`).join('')
}
