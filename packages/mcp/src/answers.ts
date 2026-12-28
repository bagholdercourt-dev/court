import type { CallToolResult } from '@modelcontextprotocol/server'

/** What every kind of problem has in common. */
interface Problem { path: string; message: string }

export const text = (value: string) => ({ type: 'text' as const, text: value })
/** Some assistants only see the text and others only the structured part, so the summary is in both. */
export const answer = (summary: string, data: Record<string, unknown>): CallToolResult => ({ content: [text(summary)], structuredContent: { summary, ...data } })
export const listed = (message: string, issues: readonly Problem[]): string => [message, ...issues.map(({ path, message: detail }) => `- ${path || '/'}: ${detail}`)].join('\n')
export const refuse = (message: string, issues: readonly Problem[] = []): CallToolResult => ({ ...answer(listed(message, issues), { ok: false, issues }), isError: true })

const UNITS = [['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]] as const
/** Exact, so 216000 seconds reads as 2 days 12 hours. */
export function duration(seconds: number): string {
  const parts: string[] = []
  for (const [name, size] of UNITS) {
    const count = Math.floor(seconds / size)
    seconds -= count * size
    if (count) parts.push(`${count} ${name}${count === 1 ? '' : 's'}`)
  }
  return parts.join(' ') || 'the same moment'
}
