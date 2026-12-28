export type InvestigationCode =
  | 'too_large' | 'not_text' | 'not_json' | 'duplicate_key' | 'schema'
  | 'wrong_separator' | 'wrong_line_ends' | 'bad_quoting' | 'wrong_column_count' | 'missing_column' | 'unknown_column' | 'repeated_column' | 'empty_dataset' | 'too_many_trades'
  | 'missing_value' | 'invalid_text' | 'invalid_number' | 'too_many_digits' | 'not_positive' | 'invalid_time' | 'time_too_precise' | 'time_out_of_range'
  | 'invalid_quote' | 'mixed_quote' | 'duplicate_id' | 'close_not_after_open' | 'future_trade'
  | 'unknown_field' | 'no_rules' | 'too_many_rules' | 'unknown_rule_type' | 'duplicate_rule_type' | 'out_of_range' | 'future_evidence'
  | 'not_an_investigation' | 'unsupported_version' | 'unsupported_method' | 'subject_mismatch' | 'wrong_order' | 'unknown_trade' | 'findings_mismatch'

/**
 * path is a JSON Pointer, with trades counted from 0 without the header. message and remedy are safe to show as plain text and
 * never repeat what the input said. row is the line in a CSV file, where the header is line 1, or the position in a list, from 1.
 */
export interface InvestigationIssue { code: InvestigationCode; path: string; message: string; remedy?: string; row?: number; column?: string }

export const MAX_ISSUES = 20

/** All or nothing. total counts every problem, issues holds the first 20. */
export interface Refused { ok: false; total: number; issues: InvestigationIssue[] }
export type Outcome<Value> = { ok: true; value: Value } | Refused

export class Problems {
  total = 0
  readonly issues: InvestigationIssue[] = []
  add(issue: InvestigationIssue): void {
    this.total += 1
    if (this.issues.length < MAX_ISSUES) this.issues.push(issue)
  }
  refuse(): Refused { return { ok: false, total: this.total, issues: this.issues } }
}

export const refuse = (code: InvestigationCode, path: string, message: string, remedy?: string): Refused =>
  ({ ok: false, total: 1, issues: [{ code, path, message, ...(remedy === undefined ? {} : { remedy }) }] })
