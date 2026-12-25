/**
 * JSON.parse silently keeps the last of two equal keys, so one file could show two readers different amounts.
 * Finds the first repeated key. The text must already have passed JSON.parse.
 */
export function findDuplicateKey(json: string): boolean {
  const open: (Set<string> | null)[] = []
  const token = /"(?:[^"\\]|\\.)*"(\s*:)?|[{}[\]]/g
  for (let match = token.exec(json); match; match = token.exec(json)) {
    const text = match[0]
    if (text === '{') open.push(new Set())
    else if (text === '[') open.push(null)
    else if (text === '}' || text === ']') open.pop()
    else if (match[1] !== undefined) {
      const key = JSON.parse(text.slice(0, text.length - match[1].length)) as string
      const keys = open[open.length - 1]
      if (keys?.has(key)) return true
      keys?.add(key)
    }
  }
  return false
}
