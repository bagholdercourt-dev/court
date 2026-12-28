import { basename } from 'node:path'
import { readJson } from './files.ts'

interface Node { $ref?: string; const?: unknown; enum?: unknown[]; oneOf?: Node[]; type?: string; items?: Node; properties?: Record<string, Node>; required?: string[]; description?: string }

const doc = (text: string | undefined, indent = ''): string => (text ? `${indent}/** ${text} */\n` : '')

function type(node: Node): string {
  if (node.$ref) return node.$ref.replace('#/definitions/', '')
  if ('const' in node) return JSON.stringify(node.const)
  if (node.enum) return node.enum.map((value) => JSON.stringify(value)).join(' | ')
  if (node.oneOf) return node.oneOf.map(type).join(' | ')
  if (node.type === 'array') return `(${type(node.items!)})[]`
  if (node.type === 'integer') return 'number'
  if (node.type === 'string') return 'string'
  throw new Error(`No TypeScript type for ${JSON.stringify(node).slice(0, 80)}`)
}

/** TypeScript types written straight from the schema, so the two cannot drift apart. */
export function typesFromSchema(path: string): string {
  const schema = readJson(path) as Node & { definitions: Record<string, Node> }
  const parts = Object.entries(schema.definitions).map(([name, node]) => {
    if (!node.properties) return `${doc(node.description)}export type ${name} = ${type(node)}\n`
    const fields = Object.entries(node.properties).map(([key, value]) => `  ${key}${node.required?.includes(key) ? '' : '?'}: ${type(value)}\n`)
    return `${doc(node.description)}export interface ${name} {\n${fields.join('')}}\n`
  })
  return `// Written by scripts/build.ts from schema/${basename(path)}. Change the schema, not this file.\n\n${parts.join('\n')}${schema.oneOf ? `\n${doc(schema.description)}export type CaseFile = ${type({ oneOf: schema.oneOf })}\n` : ''}`
}
