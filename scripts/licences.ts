import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readJson, ROOT } from './files.ts'

export const LICENCES_PATH = join(ROOT, 'docs/dependencies.md')

/** Every package in the lockfile with its licence. */
export function licenceTable(): string {
  const { packages } = readJson(join(ROOT, 'package-lock.json')) as { packages: Record<string, { version: string; license?: string; optional?: boolean }> }
  const rows = Object.entries(packages).filter(([path]) => path).map(([path, { version, license, optional }]) => {
    if (!license) throw new Error(`${path} does not state a licence`)
    return `| ${path.replace(/^.*node_modules\//, '')} | ${version} | ${license} | ${optional ? 'Only on some systems' : ''} |`
  })
  return `# Dependencies and licences

Written by \`npm run licences\` from package-lock.json. These packages build and test the project. The published packages have no dependencies of their own. Outside code that is copied into them is listed with its full licence text in THIRD-PARTY-NOTICES.txt inside each package.

| Package | Version | Licence | Note |
|---|---|---|---|
${rows.sort().join('\n')}
`
}

if (process.argv[1] === import.meta.filename) writeFileSync(LICENCES_PATH, licenceTable())
