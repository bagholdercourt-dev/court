import { applyRule, find, seconds, type AnyEvidence, type Department } from './calculate.ts'
import type { CaseFile, InsufficientFinding, Price, Provenance } from './types.ts'

/**
 * original: set at or before the purchase or entry, so it can count as the plan for this trade.
 * retrospective: set later. It can be kept or broken, but that says nothing about the original plan.
 * unknown: the case has no purchase to compare it with.
 */
export type RuleTiming = 'original' | 'retrospective' | 'unknown'

/**
 * Where the dates behind the timing come from, named after the weakest of them. Only two count: the date of the rule and the
 * date of the purchase or entry. In a portfolio only the date of the rule. It says nothing about amounts or other evidence.
 * simulated: made up. user_declared: only the user says so. source_named: the file names a source for each date.
 * None of these means the dates were verified. The Case File cannot show that.
 */
export type DateBasis = 'simulated' | 'user_declared' | 'source_named'

export type RuleReview =
  | { outcome: 'no_rule' }
  | { outcome: 'kept' | 'broken'; timing: RuleTiming; dates: DateBasis; evidence_refs: string[] }
  | { outcome: 'cannot_tell'; missing: InsufficientFinding['missing']; timing: RuleTiming; dates: DateBasis; evidence_refs: string[] }

const basis = (provenances: Provenance[]): DateBasis => {
  const types = new Set(provenances.map(({ type }) => type))
  return types.has('simulated') ? 'simulated' : types.has('supplied') ? 'user_declared' : 'source_named'
}

export function reviewEvidence(department: Department, evidence: AnyEvidence): RuleReview {
  const ruling = applyRule(department, evidence)
  if (!ruling) return { outcome: 'no_rule' }
  const items = evidence as readonly AnyEvidence[number][]
  const purchase = find(items, 'purchase')
  const entry = items.find((item): item is Price => item.kind === 'price' && item.point === 'entry')
  const bought = purchase ?? entry
  const boughtAt = purchase?.purchased_at ?? entry?.observed_at
  const timing = boughtAt === undefined ? 'unknown' : seconds(ruling.rule.declared_at) <= seconds(boughtAt) ? 'original' : 'retrospective'
  const dates = basis([ruling.rule.provenance, ...(bought ? [bought.provenance] : [])])
  const about = { timing, dates, evidence_refs: ruling.refs } as const
  return ruling.outcome === 'cannot_tell' ? { outcome: 'cannot_tell', missing: ruling.missing, ...about } : { outcome: ruling.outcome, ...about }
}

/**
 * Whether a valid case's declared rule was kept, and what that can show. Works on every valid file, old ones too.
 * It does not need a price from after the decision, so it can answer when the verdict is INSUFFICIENT_EVIDENCE.
 */
export const reviewRule = (file: CaseFile): RuleReview => reviewEvidence(file.department, file.evidence)
