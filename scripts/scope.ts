import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readJson, ROOT } from './files.ts'

/** The npm scope lives in package.json under config.scope. These files repeat it and are updated together. */
export const SCOPED_FILES = ['package.json', 'README.md', 'packages/casefile/package.json', 'packages/casefile/README.md', 'packages/mcp/package.json', 'packages/mcp/README.md']

if (process.argv[1] === import.meta.filename) {
  const next = process.argv[2]
  if (!next || !/^@[a-z0-9][a-z0-9-]*$/.test(next)) throw new Error('Usage: npm run scope -- @new-scope')
  const old = (readJson(join(ROOT, 'package.json')) as { config: { scope: string } }).config.scope
  for (const file of SCOPED_FILES) {
    const path = join(ROOT, file)
    const text = readFileSync(path, 'utf8')
    writeFileSync(path, text.replaceAll(`${old}/`, `${next}/`).replaceAll(`"${old}"`, `"${next}"`))
  }
  console.log(`${old} is now ${next}. Run npm test.`)
}
