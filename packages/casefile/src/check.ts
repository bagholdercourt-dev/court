import { find, seconds, type AnyEvidence, type Department, type EvidenceByDepartment } from './calculate.ts'
import { compare, parseDecimal } from './decimal.ts'
import type { PortfolioStressEvidence, Price, Rule } from './types.ts'

export type IssueCode =
  | 'too_large' | 'not_text' | 'not_json' | 'duplicate_key'
  | 'not_a_case_file' | 'unsupported_version' | 'unsupported_method' | 'schema'
  | 'invalid_time' | 'out_of_order' | 'future_evidence'
  | 'missing_evidence' | 'duplicate_evidence' | 'duplicate_id' | 'duplicate_asset' | 'unknown_asset'
  | 'mismatched_asset' | 'mismatched_quantity' | 'mismatched_currency' | 'mismatched_time'
  | 'fees_exceed_cost' | 'zero_basis' | 'out_of_range' | 'wrong_rule'
  | 'findings_mismatch' | 'verdict_mismatch' | 'self_reference'

/** path is a JSON Pointer to the problem. message is safe to show as plain text and never repeats file contents. */
export interface Issue { code: IssueCode; path: string; message: string }

export const issue = (code: IssueCode, path: string, message: string): Issue => ({ code, path, message })

/** JavaScript quietly moves 30 February to March, so the text has to survive a round trip. */
export const isRealTime = (time: string): boolean => {
  const parsed = Date.parse(time)
  return !Number.isNaN(parsed) && `${new Date(parsed).toISOString().slice(0, 19)}Z` === time
}

const RULE_FOR: Record<Department, Rule['rule']> = {
  PAPERHANDS: 'min_gain', BAGHOLDER: 'max_loss', EXITLIQUIDITY: 'max_prior_rise', PORTFOLIO_STRESS: 'max_stress_loss'
}
const TIME_FIELDS = ['purchased_at', 'sold_at', 'observed_at', 'declared_at'] as const
type Item = EvidenceByDepartment[Department][number]
const timeOf = (item: Item): [string, string][] => TIME_FIELDS.flatMap((field) => {
  const value = (item as unknown as Record<string, unknown>)[field]
  return typeof value === 'string' ? [[field, value] as [string, string]] : []
})

function checkPortfolio(evidence: PortfolioStressEvidence, at: (item: Item) => string): Issue[] {
  const issues: Issue[] = []
  const positions = evidence.filter((item) => item.kind === 'position')
  const first = positions[0]
  if (!first) return [issue('missing_evidence', '/evidence', 'A portfolio needs at least one position.')]
  const held = new Set<string>()
  for (const item of positions) {
    if (held.has(item.asset)) issues.push(issue('duplicate_asset', `${at(item)}/asset`, 'This asset already has a position. Combine them first.'))
    held.add(item.asset)
    if (item.currency !== first.currency) issues.push(issue('mismatched_currency', `${at(item)}/currency`, 'Every position must use the same currency.'))
    if (item.observed_at !== first.observed_at) issues.push(issue('mismatched_time', `${at(item)}/observed_at`, 'Every position must be valued at the same moment.'))
  }
  if (positions.every((item) => item.value === '0')) issues.push(issue('zero_basis', '/evidence', 'The portfolio is worth zero, so a percentage loss has no meaning.'))
  const shocked = new Set<string>()
  for (const item of evidence) {
    if (item.kind !== 'shock') continue
    if (!held.has(item.asset)) issues.push(issue('unknown_asset', `${at(item)}/asset`, 'This shock names an asset the portfolio does not hold.'))
    if (shocked.has(item.asset)) issues.push(issue('duplicate_asset', `${at(item)}/asset`, 'This asset already has a shock.'))
    shocked.add(item.asset)
    if (compare(parseDecimal(item.change_pct), parseDecimal('-100')) < 0) issues.push(issue('out_of_range', `${at(item)}/change_pct`, 'An unleveraged holding cannot lose more than 100%.'))
  }
  return issues
}

/** Checks a schema cannot express. The evidence must already match its schema. */
export function checkEvidence(department: Department, evidence: AnyEvidence, generatedAt: string): Issue[] {
  const items = evidence as readonly Item[]
  const at = (item: Item): string => `/evidence/${items.indexOf(item)}`
  const issues: Issue[] = []
  const ids = new Set<string>()
  const slots = new Set<string>()
  for (const item of items) {
    if (ids.has(item.id)) issues.push(issue('duplicate_id', `${at(item)}/id`, 'Two evidence items share this id.'))
    ids.add(item.id)
    if (item.kind !== 'position' && item.kind !== 'shock') {
      const slot = item.kind === 'price' ? `price.${item.point}` : item.kind
      if (slots.has(slot)) issues.push(issue('duplicate_evidence', at(item), 'Only one item of this kind is allowed.'))
      slots.add(slot)
    }
    const times = timeOf(item)
    if (item.provenance.type === 'checked') times.push(['provenance/checked_at', item.provenance.checked_at])
    for (const [field, time] of times) {
      if (!isRealTime(time)) issues.push(issue('invalid_time', `${at(item)}/${field}`, 'This date does not exist.'))
      else if (item.provenance.type !== 'simulated' && seconds(time) > seconds(generatedAt)) issues.push(issue('future_evidence', `${at(item)}/${field}`, 'Real evidence cannot be later than the case file itself.'))
    }
    if (item.kind === 'purchase' && compare(parseDecimal(item.fees_included), parseDecimal(item.cost)) > 0) issues.push(issue('fees_exceed_cost', `${at(item)}/fees_included`, 'The fees are larger than the total cost that should contain them.'))
    if (item.kind === 'rule') {
      if (item.rule !== RULE_FOR[department]) issues.push(issue('wrong_rule', `${at(item)}/rule`, `This department only accepts the rule ${RULE_FOR[department]}.`))
      if (item.threshold_pct.startsWith('-')) issues.push(issue('out_of_range', `${at(item)}/threshold_pct`, 'A threshold cannot be negative.'))
    }
  }
  if (issues.length) return issues
  if (department === 'PORTFOLIO_STRESS') return checkPortfolio(evidence as PortfolioStressEvidence, at)

  const need = (item: Item | undefined, name: string): void => { if (!item) issues.push(issue('missing_evidence', '/evidence', `This department needs one ${name}.`)) }
  const purchase = find(items, 'purchase')
  const sale = find(items, 'sale')
  const valuation = find(items, 'valuation')
  const rule = find(items, 'rule')
  const price = (point: Price['point']) => items.find((item): item is Price => item.kind === 'price' && item.point === point)
  const [before, entry, after] = [price('before'), price('entry'), price('after')]
  if (department === 'PAPERHANDS') { need(purchase, 'purchase'); need(sale, 'sale') }
  if (department === 'BAGHOLDER') need(purchase, 'purchase')
  if (department === 'EXITLIQUIDITY') need(entry, 'entry price')
  if (issues.length) return issues

  const base = (purchase ?? entry)!
  for (const item of [sale, valuation, before, after]) {
    if (!item) continue
    if (item.asset !== base.asset) issues.push(issue('mismatched_asset', `${at(item)}/asset`, 'Every item must be about the same asset.'))
    if (item.currency !== base.currency) issues.push(issue('mismatched_currency', `${at(item)}/currency`, 'Every item must use the same currency. Nothing is converted.'))
    if (item.kind !== 'price' && base.kind === 'purchase' && item.quantity !== base.quantity) issues.push(issue('mismatched_quantity', `${at(item)}/quantity`, 'Every item must cover the same quantity.'))
  }
  for (const item of [before, entry]) if (item?.price === '0') issues.push(issue('zero_basis', `${at(item)}/price`, 'A change from a price of zero has no percentage.'))

  const ordered = (earlier: string | undefined, later: string | undefined, path: string, message: string, strict = true): void => {
    if (earlier && later && (strict ? seconds(earlier) >= seconds(later) : seconds(earlier) > seconds(later))) issues.push(issue('out_of_order', path, message))
  }
  if (sale) ordered(purchase?.purchased_at, sale.sold_at, `${at(sale)}/sold_at`, 'The sale must come after the purchase.')
  if (valuation) ordered(sale?.sold_at ?? purchase?.purchased_at, valuation.observed_at, `${at(valuation)}/observed_at`, 'The valuation must come after the trade.')
  if (before && entry) ordered(before.observed_at, entry.observed_at, `${at(before)}/observed_at`, 'The first price must come before the entry.')
  if (after && entry) ordered(entry.observed_at, after.observed_at, `${at(after)}/observed_at`, 'The last price must come after the entry.')
  if (rule) ordered(rule.declared_at, sale?.sold_at ?? entry?.observed_at ?? valuation?.observed_at, `${at(rule)}/declared_at`, 'A rule only counts if it was declared at or before the moment it is judged on.', false)
  return issues
}
