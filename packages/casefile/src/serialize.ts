import type { CaseFile } from './types.ts'
import { validateCaseFile, type Checked } from './validate.ts'

/** One fixed order for every object, so the same case always gives the same bytes. */
export const KEY_ORDER = [
  'schema', 'schema_version', 'case_id', 'reanalysis_of', 'generated_at', 'producer', 'subject', 'department', 'methodology', 'evidence', 'findings', 'verdict', 'limitations',
  'id', 'kind', 'rule_id', 'status', 'type', 'name', 'version', 'alias', 'rounding', 'mode', 'percent_places', 'amount_places', 'source', 'checked_at', 'provenance', 'point', 'decision',
  'evidence_refs', 'missing', 'outcome', 'asset', 'quantity', 'currency', 'cost', 'fees_included', 'purchased_at', 'proceeds', 'fees_deducted', 'sold_at', 'value', 'price', 'observed_at',
  'rule', 'threshold_pct', 'declared_at', 'before', 'after', 'profit', 'profit_pct', 'difference', 'change', 'change_pct', 'recovery_pct', 'horizon_seconds', 'rounded'
]

function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered)
  if (typeof value !== 'object' || value === null) return value
  const entries = Object.entries(value).sort(([a], [b]) => KEY_ORDER.indexOf(a) - KEY_ORDER.indexOf(b))
  return Object.fromEntries(entries.map(([key, item]) => [key, ordered(item)]))
}

/** Writes a valid case as JSON text. An invalid case is refused, so nothing broken can be saved. */
export function serializeCaseFile(file: CaseFile): Checked<string> {
  const result = validateCaseFile(file)
  return result.ok ? { ok: true, value: `${JSON.stringify(ordered(result.value), null, 2)}\n` } : result
}
