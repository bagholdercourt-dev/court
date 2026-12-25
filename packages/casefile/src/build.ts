import { calculate, type AnyEvidence, type Department, type EvidenceByDepartment } from './calculate.ts'
import { AMOUNT_PLACES, PERCENT_PLACES } from './decimal.ts'
import type { CaseFile, Producer, Subject } from './types.ts'
import { METHODS, SCHEMA_NAME, SCHEMA_VERSION, validateCaseFile, validateEvidence, type Checked } from './validate.ts'

export interface CaseInput<Name extends Department = Department> {
  department: Name
  evidence: EvidenceByDepartment[Name]
  subject: Subject
  /** The caller supplies the id and time, so building a case is repeatable. */
  case_id: string
  generated_at: string
  producer: Producer
  /** Set when this is a new analysis of an older case. The older file stays as it is. */
  reanalysis_of?: string
}

const NOT_SHOWN: Record<Department, string> = {
  PAPERHANDS: 'A higher later price does not show that selling was a bad decision when it was made.',
  BAGHOLDER: 'The change is measured between two points. It is not the largest fall along the way.',
  EXITLIQUIDITY: 'Price changes do not show what any other trader intended.',
  PORTFOLIO_STRESS: 'The price changes are imagined. They are not a forecast.'
}

/** Shocks are always imagined and have their own line, so they do not count as simulated evidence. */
function limitations(department: Department, evidence: AnyEvidence): string[] {
  const types = new Set((evidence as readonly { kind: string; provenance: { type: string } }[]).filter((item) => item.kind !== 'shock').map((item) => item.provenance.type))
  return [
    ...(types.has('simulated') ? ['Some or all of the evidence is simulated.'] : []),
    ...(types.has('supplied') ? ['Some or all of the evidence was supplied by the user and has not been checked.'] : []),
    NOT_SHOWN[department],
    'This is not financial advice.'
  ]
}

/** Checks the evidence, runs the department's method and returns a complete, validated case. */
export function buildCaseFile<Name extends Department>(input: CaseInput<Name>): Checked<CaseFile> {
  const { department, subject, case_id, generated_at, producer, reanalysis_of } = input
  const evidence = validateEvidence(department, input.evidence, generated_at)
  if (!evidence.ok) return evidence
  return validateCaseFile({
    schema: SCHEMA_NAME, schema_version: SCHEMA_VERSION, case_id, ...(reanalysis_of === undefined ? {} : { reanalysis_of }), generated_at, producer, subject, department,
    methodology: { ...METHODS[department], rounding: { mode: 'half-away-from-zero', percent_places: PERCENT_PLACES, amount_places: AMOUNT_PLACES } },
    evidence: evidence.value,
    ...calculate(department, evidence.value),
    limitations: limitations(department, evidence.value)
  })
}
