import { calculate, type AnyEvidence, type Department } from './calculate.ts'
import { checkEvidence, isRealTime, issue, type Issue } from './check.ts'
import { findDuplicateKey } from './duplicate-keys.ts'
import * as schema from './generated/schema-validator.js'
import { describeSchemaError, isObject, same } from './schema-check.ts'
import type { CaseFile, Subject } from './types.ts'

export type Checked<Value> = { ok: true; value: Value } | { ok: false; issues: Issue[] }

export const SCHEMA_NAME = 'bagholdercourt.case'
/** Every version this reader opens. An older file is never rewritten as a newer one. */
export const SCHEMA_VERSIONS = ['1.0', '1.1'] as const satisfies readonly CaseFile['schema_version'][]
/** The oldest version that can hold this subject, so older readers can open as many files as possible. */
export const versionFor = (subject: Subject): CaseFile['schema_version'] => (subject.type === 'unstated' ? '1.1' : '1.0')
/** Largest file parseCaseFile reads: 2 MiB. Check a file's size before reading it into memory. */
export const MAX_FILE_BYTES = 2 * 1024 * 1024

export const METHODS = {
  PAPERHANDS: { id: 'exit-delta', version: '1.0.0' },
  BAGHOLDER: { id: 'holding-recovery', version: '1.0.0' },
  EXITLIQUIDITY: { id: 'entry-price-path', version: '1.0.0' },
  PORTFOLIO_STRESS: { id: 'portfolio-stress', version: '1.0.0' }
} as const satisfies Record<Department, { id: string; version: string }>

const fail = (...issues: Issue[]): { ok: false; issues: Issue[] } => ({ ok: false, issues })

export function schemaIssue(errors: readonly schema.SchemaError[] | null | undefined, prefix = ''): Issue {
  const { path, message } = describeSchemaError(errors)
  return issue('schema', prefix + path, message)
}

/** Checks structure, evidence and arithmetic. It cannot tell who made the file or whether the evidence is true. */
export function validateCaseFile(input: unknown): Checked<CaseFile> {
  if (!isObject(input) || input['schema'] !== SCHEMA_NAME) return fail(issue('not_a_case_file', '', 'This is not a BAGHOLDERCOURT Case File.'))
  if (!(SCHEMA_VERSIONS as readonly unknown[]).includes(input['schema_version'])) return fail(issue('unsupported_version', '/schema_version', `This reader supports Case File versions ${SCHEMA_VERSIONS.join(' and ')}. Use a newer reader for newer files.`))
  const department = input['department']
  const method = input['methodology']
  if (typeof department === 'string' && Object.hasOwn(METHODS, department) && isObject(method)) {
    const known = METHODS[department as Department]
    if (method['id'] !== known.id || method['version'] !== known.version) return fail(issue('unsupported_method', '/methodology', `This reader can only recheck ${known.id} ${known.version} for this department.`))
  }
  if (!schema.caseFile(input)) return fail(schemaIssue(schema.caseFile.errors))
  const file = input as unknown as CaseFile
  if (!isRealTime(file.generated_at)) return fail(issue('invalid_time', '/generated_at', 'This date does not exist.'))
  if (file.reanalysis_of === file.case_id) return fail(issue('self_reference', '/reanalysis_of', 'A case cannot be a new analysis of itself.'))
  const issues = checkEvidence(file.department, file.evidence, file.generated_at)
  if (issues.length) return fail(...issues.slice(0, 20))
  const expected = calculate(file.department, file.evidence)
  if (!same(expected.findings, file.findings)) issues.push(issue('findings_mismatch', '/findings', 'The findings do not follow from the evidence.'))
  if (!same(expected.verdict, file.verdict)) issues.push(issue('verdict_mismatch', '/verdict', 'The verdict does not follow from the evidence.'))
  return issues.length ? fail(...issues) : { ok: true, value: file }
}

/** Checks evidence before it is analysed. */
export function validateEvidence(department: Department, evidence: unknown, generatedAt: string): Checked<AnyEvidence> {
  const check = schema.evidence[department]
  if (!check(evidence)) return fail(schemaIssue(check.errors, '/evidence'))
  const issues = checkEvidence(department, evidence as AnyEvidence, generatedAt)
  return issues.length ? fail(...issues.slice(0, 20)) : { ok: true, value: evidence as AnyEvidence }
}

/** Reads a file's text or bytes. Size is checked before anything is parsed. */
export function parseCaseFile(input: string | Uint8Array): Checked<CaseFile> {
  const tooLarge = fail(issue('too_large', '', 'The file is larger than 2 MiB.'))
  if (input.length > MAX_FILE_BYTES) return tooLarge
  let text: string
  if (typeof input === 'string') {
    if (new TextEncoder().encode(input).length > MAX_FILE_BYTES) return tooLarge
    text = input
  } else {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(input) } catch { return fail(issue('not_text', '', 'The file is not UTF-8 text.')) }
  }
  let value: unknown
  try { value = JSON.parse(text) } catch { return fail(issue('not_json', '', 'The file is not valid JSON.')) }
  if (findDuplicateKey(text)) return fail(issue('duplicate_key', '', 'The file repeats a field name, so its meaning is unclear.'))
  return validateCaseFile(value)
}
