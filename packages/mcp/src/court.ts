import { randomUUID } from 'node:crypto'
import { McpServer, type CallToolResult } from '@modelcontextprotocol/server'
import { z } from 'zod'
import {
  buildCaseFile, MAX_FILE_BYTES, normalizeDecimal, parseCaseFile, serializeCaseFile,
  type CaseFile, type EvidenceByDepartment, type Issue, type Producer
} from '../../casefile/src/index.ts'
import { saveCase } from './export.ts'

export interface CourtOptions {
  version: string
  /** Folder chosen by the user at start. Without it, cases are returned as text and nothing is written. */
  exportFolder?: string
  now?: () => Date
  newId?: () => string
}

/** Cases kept in memory so they can be exported by id. They are gone when the server stops. */
const MAX_OPEN_CASES = 100

const decimal = (description: string) => z.string().max(82).describe(`${description} Plain decimal text such as "1250.5".`)
const time = (description: string) => z.string().max(40).describe(`${description} UTC, such as 2026-12-25T12:00:00Z.`)
const label = (description: string) => z.string().min(1).max(64).describe(description)

const EXIT_INPUT = z.strictObject({
  asset: label('Name of the asset, such as a ticker.'),
  quantity: decimal('How much was bought and later sold. The whole lot.'),
  currency: z.string().max(12).describe('Currency of every amount here, such as USD. Nothing is converted.'),
  purchase: z.strictObject({
    cost: decimal('Everything paid for the lot, fees included.'),
    fees_included: decimal('Fees already inside cost. Use "0" only if there were none.'),
    at: time('When it was bought.')
  }),
  sale: z.strictObject({
    proceeds: decimal('What was received for the lot after fees.'),
    fees_deducted: decimal('Fees already taken off proceeds. Use "0" only if there were none.'),
    at: time('When it was sold.')
  }),
  later: z.strictObject({
    value: decimal('What the same lot would have been worth later.'),
    at: time('When it had that value.')
  }).optional().describe('Leave out if unknown. The case then says the evidence is insufficient. Never guess this value.'),
  rule: z.strictObject({
    min_gain_pct: decimal('The smallest gain the person had decided to sell for, in percent.'),
    declared_at: time('When they decided it. Must not be after the sale.')
  }).optional().describe('Only if the person really set this limit before selling. Without a rule there is no guilty or acquitted.'),
  evidence_type: z.enum(['supplied', 'simulated']).describe('"supplied" for the user\'s own numbers, "simulated" for made-up ones.'),
  alias: label('Name to show in the case. Not a legal name or wallet address.').default('Anonymous'),
  reanalysis_of: z.string().max(64).optional().describe('case_id of an older case this one looks at again.')
})

const text = (value: string) => ({ type: 'text' as const, text: value })
const refuse = (message: string, issues: Issue[] = []): CallToolResult => ({
  isError: true,
  content: [text([message, ...issues.map(({ path, message: detail }) => `- ${path || '/'}: ${detail}`)].join('\n'))],
  structuredContent: { ok: false, issues }
})

/** Points an issue at the field the caller filled in, not at its place in the evidence list. */
const toInput = (issues: Issue[], names: string[]): Issue[] => issues.map((item) => {
  const match = /^\/evidence\/([0-9]+)(\/.*)?$/.exec(item.path)
  if (!match) return item
  const field = (match[2] ?? '').replace(/\/(purchased_at|sold_at|observed_at)$/, '/at').replace('/threshold_pct', '/min_gain_pct')
  const name = names[Number(match[1])] ?? ''
  return { ...item, path: ['/asset', '/quantity', '/currency'].includes(field) ? field : `/${name}${field}` }
})

/** Unreadable numbers are passed on unchanged, so the contract refuses them with the right path. */
const number = (value: string): string => normalizeDecimal(value) ?? value

const VERDICTS: Record<CaseFile['verdict']['decision'], string> = {
  GUILTY: 'Guilty. The rule declared in advance was broken.',
  ACQUITTED: 'Acquitted. The rule declared in advance was kept.',
  UNRATED: 'Unrated. No rule was declared in advance, so there is nothing to judge against.',
  INSUFFICIENT_EVIDENCE: 'Insufficient evidence. A needed value is missing.'
}

function describe(file: CaseFile): string {
  const lines = file.findings.map((finding) => {
    if (finding.status === 'insufficient_evidence') return `${finding.rule_id}: not calculated, ${finding.missing} is missing`
    const { rule_id, status: _status, evidence_refs: _refs, rounded, ...values } = finding
    return `${rule_id}: ${Object.entries(values).map(([key, value]) => `${key} ${value}${(rounded as string[]).includes(key) ? ' (rounded)' : ''}`).join(', ')}`
  })
  return [`Case ${file.case_id}, ${file.department}`, ...lines, VERDICTS[file.verdict.decision], ...file.limitations].join('\n')
}

export function createCourt({ version, exportFolder, now = () => new Date(), newId = () => `BHC-${randomUUID().toUpperCase()}` }: CourtOptions): McpServer {
  const producer: Producer = { name: 'court-mcp', version }
  const open = new Map<string, string>()

  const present = (file: CaseFile, json: string): CallToolResult => ({
    content: [text(describe(file)), text(json)],
    structuredContent: { ok: true, case_file: file as unknown as Record<string, unknown> }
  })

  const server = new McpServer({ name: 'court-mcp', title: 'BAGHOLDERCOURT', version }, {
    instructions: 'Exact arithmetic about past or made-up trades. Use only numbers the user gives you and ask when one is missing. Report findings and the verdict as returned. Never add a motive, a forecast or advice. Use export_case to give the user the finished file.'
  })

  server.registerTool('analyze_exit', {
    title: 'PAPERHANDS: analyze a sale',
    description: 'Works out what a completed sale earned and compares it with what the same quantity was worth later. Returns a Case File. A later rise alone is never a guilty verdict.',
    inputSchema: EXIT_INPUT,
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, (input) => {
    const provenance = { type: input.evidence_type }
    const lot = { provenance, asset: input.asset, quantity: number(input.quantity), currency: input.currency }
    const { purchase, sale, later, rule } = input
    const evidence: EvidenceByDepartment['PAPERHANDS'] = [
      { id: 'purchase', kind: 'purchase', ...lot, cost: number(purchase.cost), fees_included: number(purchase.fees_included), purchased_at: purchase.at },
      { id: 'sale', kind: 'sale', ...lot, proceeds: number(sale.proceeds), fees_deducted: number(sale.fees_deducted), sold_at: sale.at },
      ...(later ? [{ id: 'later', kind: 'valuation' as const, ...lot, value: number(later.value), observed_at: later.at }] : []),
      ...(rule ? [{ id: 'rule', kind: 'rule' as const, provenance, rule: 'min_gain' as const, threshold_pct: number(rule.min_gain_pct), declared_at: rule.declared_at }] : [])
    ]
    const result = buildCaseFile({
      department: 'PAPERHANDS', evidence, producer, case_id: newId(), generated_at: `${now().toISOString().slice(0, 19)}Z`,
      subject: { type: input.evidence_type === 'simulated' ? 'fictional' : 'self', alias: input.alias },
      ...(input.reanalysis_of === undefined ? {} : { reanalysis_of: input.reanalysis_of })
    })
    if (!result.ok) return refuse('The evidence cannot be used. No case was made.', toInput(result.issues, evidence.map((item) => item.id)))
    const json = serializeCaseFile(result.value)
    if (!json.ok) return refuse('The case could not be written.', json.issues)
    if (open.size >= MAX_OPEN_CASES) open.delete(open.keys().next().value!)
    open.set(result.value.case_id, json.value)
    return present(result.value, json.value)
  })

  server.registerTool('export_case', {
    title: 'Export a Case File',
    description: exportFolder
      ? 'Saves a case from this session in the export folder the user chose, and returns its text. Never replaces a file.'
      : 'Returns the exact text of a case from this session, for the user to save as a .bhc.json file. This server was started without an export folder, so it writes nothing.',
    inputSchema: z.strictObject({ case_id: z.string().max(64).describe('case_id from analyze_exit.') }),
    annotations: { readOnlyHint: !exportFolder, destructiveHint: false, idempotentHint: !exportFolder, openWorldHint: false }
  }, ({ case_id }) => {
    const json = open.get(case_id)
    if (json === undefined) return refuse('There is no case with this id in this session. Analyze it again.')
    const file_name = `${case_id}.bhc.json`
    if (!exportFolder) return { content: [text(`Save the next block unchanged as ${file_name}.`), text(json)], structuredContent: { ok: true, saved: false, file_name, json } }
    const result = saveCase(exportFolder, case_id, json)
    if (!result.saved) return refuse(result.reason === 'exists' ? `${file_name} already exists and was not changed.` : `${file_name} could not be saved in the export folder.`)
    return { content: [text(`Saved ${result.path}`), text(json)], structuredContent: { ok: true, saved: true, file_name, path: result.path, json } }
  })

  server.registerTool('validate_case', {
    title: 'Check a Case File',
    description: 'Checks the text of a Case File: structure, evidence and arithmetic. A valid file can still contain false evidence, and nothing shows who made it.',
    inputSchema: z.strictObject({ json: z.string().max(MAX_FILE_BYTES).describe('The whole text of the file.') }),
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
  }, ({ json }) => {
    const result = parseCaseFile(json)
    if (!result.ok) return { content: [text(['Not a valid Case File.', ...result.issues.map(({ path, message }) => `- ${path || '/'}: ${message}`)].join('\n'))], structuredContent: { ok: true, valid: false, issues: result.issues } }
    const { case_id, department, verdict } = result.value
    return { content: [text(`Valid structure and arithmetic. Origin and evidence are not verified.\n${describe(result.value)}`)], structuredContent: { ok: true, valid: true, case_id, department, decision: verdict.decision } }
  })

  return server
}
