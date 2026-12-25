import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT, sha256 } from './files.ts'

/** Packs each package into a folder and returns the files. Nothing is published. */
export function pack(out: string): { name: string; path: string; sha256: string }[] {
  mkdirSync(out, { recursive: true })
  return ['casefile', 'mcp'].flatMap((name) => {
    const folder = join(ROOT, 'packages', name)
    if (!existsSync(join(folder, 'dist'))) return []
    const [result] = JSON.parse(execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', out], { cwd: folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) as [{ filename: string }]
    const path = join(out, result.filename)
    return [{ name, path, sha256: sha256(path) }]
  })
}

if (process.argv[1] === import.meta.filename) for (const file of pack(join(ROOT, 'artifacts'))) console.log(`${file.sha256}  ${file.path}`)
