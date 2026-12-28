import { realpathSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The one folder the user chose when starting the server. Tools can never name another place. */
export function openExportFolder(path: string): string {
  let folder: string
  try { folder = realpathSync(path) } catch (error) {
    throw new Error((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'The export folder does not exist. Create it first, or start without --export-dir.' : 'The export folder cannot be opened.')
  }
  if (!statSync(folder).isDirectory()) throw new Error('The export path is not a folder')
  return folder
}

export type Saved = { saved: true; path: string } | { saved: false; reason: 'exists' | 'failed' }

/** The name is made from an id this server gave out, which only holds capital letters, digits and hyphens. An existing file is never replaced. */
export function saveFile(folder: string, name: string, text: string): Saved {
  const path = join(folder, name)
  try {
    writeFileSync(path, text, { flag: 'wx', mode: 0o600 })
    return { saved: true, path }
  } catch (error) {
    return { saved: false, reason: (error as NodeJS.ErrnoException).code === 'EEXIST' ? 'exists' : 'failed' }
  }
}
