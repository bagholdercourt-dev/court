import { randomUUID } from 'node:crypto'
import { McpServer, type CallToolResult } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { buildCaseFile, MAX_FILE_BYTES, parseCaseFile, serializeCaseFile, type CaseFile, type Issue, type Producer } from '../../casefile/src/index.ts'
import { ENTRY_INPUT, EXIT_INPUT, fileEntry, fileExit, fileHolding, fileStress, HOLDING_INPUT, STRESS_INPUT, type Filing } from './departments.ts'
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

const text = (value: string) => ({ type: 'text' as const, text: value })
const refuse = (message: string, issues: Issue[] = []): CallToolResult => ({
  isError: true,
  content: [text([message, ...issues.map(({ path, message: detail }) => `- ${path || '/'}: ${detail}`)].join('\n'))],
  structuredContent: { ok: false, issues }
})

/** Points a problem at the field the caller filled in, not at its place in the evidence list. */
const toInput = (issues: Issue[], { paths, shared, limit, whole }: Filing): Issue[] => issues.map((item) => {
  if (item.path === '/evidence') return { ...item, path: whole }
  if (item.path === '/subject/alias') return { ...item, path: '/alias' }
  const match = /^\/evidence\/([0-9]+)(\/.*)?$/.exec(item.path)
  if (!match) return item
  const field = (match[2] ?? '').replace(/\/(purchased_at|sold_at|observed_at)$/, '/at').replace('/threshold_pct', `/${limit}`)
  return { ...item, path: shared.includes(field) ? field : `${paths[Number(match[1])] ?? ''}${field}` }
})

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

  const readOnly = { readOnlyHint: true, openWorldHint: false }

  function hear(filing: Filing, about: { evidence_type: 'supplied' | 'simulated'; alias: string; reanalysis_of?: string | undefined }): CallToolResult {
    const result = buildCaseFile({
      department: filing.department, evidence: filing.evidence, producer, case_id: newId(), generated_at: `${now().toISOString().slice(0, 19)}Z`,
      subject: { type: about.evidence_type === 'simulated' ? 'fictional' : 'self', alias: about.alias },
      ...(about.reanalysis_of === undefined ? {} : { reanalysis_of: about.reanalysis_of })
    })
    if (!result.ok) return refuse('The evidence cannot be used. No case was made.', toInput(result.issues, filing))
    const json = serializeCaseFile(result.value)
    if (!json.ok) return refuse('The case could not be written.', json.issues)
    if (open.size >= MAX_OPEN_CASES) open.delete(open.keys().next().value!)
    open.set(result.value.case_id, json.value)
    return present(result.value, json.value)
  }

  server.registerTool('analyze_exit', {
    title: 'PAPERHANDS: analyze a sale',
    description: 'Works out what a completed sale earned and compares it with what the same quantity was worth later. Returns a Case File. A later rise alone is never a guilty verdict.',
    inputSchema: EXIT_INPUT, annotations: readOnly
  }, (input) => hear(fileExit(input), input))

  server.registerTool('analyze_holding', {
    title: 'BAGHOLDER: analyze a holding',
    description: 'Compares what a holding cost with what it is worth now, and works out the rise needed to get back to cost. Returns a Case File. From zero no finite rise is enough. The change is between two points and is not the largest fall along the way.',
    inputSchema: HOLDING_INPUT, annotations: readOnly
  }, (input) => hear(fileHolding(input), input))

  server.registerTool('analyze_entry', {
    title: 'EXITLIQUIDITY: analyze an entry',
    description: 'Works out how far the price had moved before someone bought and what it did afterwards. Returns a Case File. It says nothing about what any other trader intended.',
    inputSchema: ENTRY_INPUT, annotations: readOnly
  }, (input) => hear(fileEntry(input), input))

  server.registerTool('stress_test_portfolio', {
    title: 'Stress test a portfolio',
    description: 'Applies imagined price changes to a portfolio once and works out what would be left. Returns a Case File. The changes are the user\'s what-if and never a forecast. Leverage and debt are not supported.',
    inputSchema: STRESS_INPUT, annotations: readOnly
  }, (input) => hear(fileStress(input), input))

  server.registerTool('export_case', {
    title: 'Export a Case File',
    description: exportFolder
      ? 'Saves a case from this session in the export folder the user chose, and returns its text. Never replaces a file.'
      : 'Returns the exact text of a case from this session, for the user to save as a .bhc.json file. This server was started without an export folder, so it writes nothing.',
    inputSchema: z.strictObject({ case_id: z.string().max(64).describe('case_id returned by one of the analysis tools.') }),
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
