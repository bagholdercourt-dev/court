import { add, AMOUNT_PLACES, compare, formatDecimal, multiply, parseDecimal, PERCENT_PLACES, percentOf, subtract, ZERO, type Exact } from './decimal.ts'
import type {
  BagholderEvidence, CaseFile, EntryChangeFinding, ExitLiquidityEvidence, InsufficientFinding, PaperhandsEvidence,
  PortfolioStressEvidence, Price, RoundedFields, Rule, Verdict
} from './types.ts'

export type Department = CaseFile['department']
export interface EvidenceByDepartment {
  PAPERHANDS: PaperhandsEvidence
  BAGHOLDER: BagholderEvidence
  EXITLIQUIDITY: ExitLiquidityEvidence
  PORTFOLIO_STRESS: PortfolioStressEvidence
}
export type AnyEvidence = EvidenceByDepartment[Department]
export interface Result { findings: CaseFile['findings']; verdict: Verdict }

export const seconds = (time: string): number => Date.parse(time) / 1000
const between = (from: string, to: string): number => seconds(to) - seconds(from)

export function find<Item extends { kind: string }, Kind extends Item['kind']>(evidence: readonly Item[], kind: Kind): Extract<Item, { kind: Kind }> | undefined {
  return evidence.find((item): item is Extract<Item, { kind: Kind }> => item.kind === kind)
}

/** Formats several values at once and lists the ones that had to be rounded. */
function write<Field extends string>(values: Record<Field, { value: Exact; places: number }>): Record<Field, string> & { rounded: RoundedFields } {
  const rounded: string[] = []
  const out = {} as Record<Field, string>
  for (const field of Object.keys(values) as Field[]) {
    const { text, rounded: wasRounded } = formatDecimal(values[field].value, values[field].places)
    out[field] = text
    if (wasRounded) rounded.push(field)
  }
  return { ...out, rounded: rounded as RoundedFields }
}
const amount = (value: Exact) => ({ value, places: AMOUNT_PLACES })
const percent = (value: Exact) => ({ value, places: PERCENT_PLACES })

/** A guilty or acquitted decision always comes from a declared rule and exact, unrounded numbers. */
function judge(rule: Rule | undefined, broken: (threshold: Exact) => boolean, basis: string[]): Verdict {
  if (!rule) return { decision: 'UNRATED', evidence_refs: basis }
  return { decision: broken(parseDecimal(rule.threshold_pct)) ? 'GUILTY' : 'ACQUITTED', evidence_refs: [...basis, rule.id] }
}
const insufficient = (rule_id: InsufficientFinding['rule_id'], evidence_refs: string[], missing: InsufficientFinding['missing']): InsufficientFinding =>
  ({ rule_id, status: 'insufficient_evidence', evidence_refs, missing })
const unproven = (evidence_refs: string[]): Verdict => ({ decision: 'INSUFFICIENT_EVIDENCE', evidence_refs })

function paperhands(evidence: PaperhandsEvidence): Result {
  const purchase = find(evidence, 'purchase')!
  const sale = find(evidence, 'sale')!
  const later = find(evidence, 'valuation')
  const proceeds = parseDecimal(sale.proceeds)
  const cost = parseDecimal(purchase.cost)
  const profit = subtract(proceeds, cost)
  const gain = percentOf(profit, cost)
  const trade = [purchase.id, sale.id]
  const realized = {
    rule_id: 'exit.realized' as const, status: 'computed' as const, evidence_refs: trade, currency: sale.currency,
    ...write({ profit: amount(profit), profit_pct: percent(gain) })
  }
  if (!later) return { findings: [realized, insufficient('exit.later_value', [sale.id], 'valuation')], verdict: unproven(trade) }
  return {
    findings: [realized, {
      rule_id: 'exit.later_value', status: 'computed', evidence_refs: [sale.id, later.id], currency: sale.currency,
      ...write({ difference: amount(subtract(parseDecimal(later.value), proceeds)) }),
      horizon_seconds: between(sale.sold_at, later.observed_at), rounded: []
    }],
    verdict: judge(find(evidence, 'rule'), (threshold) => compare(gain, threshold) < 0, trade)
  }
}

function bagholder(evidence: BagholderEvidence): Result {
  const purchase = find(evidence, 'purchase')!
  const now = find(evidence, 'valuation')
  if (!now) {
    const refs = [purchase.id]
    return { findings: [insufficient('holding.change', refs, 'valuation'), insufficient('holding.recovery', refs, 'valuation')], verdict: unproven(refs) }
  }
  const refs = [purchase.id, now.id]
  const cost = parseDecimal(purchase.cost)
  const value = parseDecimal(now.value)
  const change = subtract(value, cost)
  const changePercent = percentOf(change, cost)
  const recovery = { rule_id: 'holding.recovery' as const, status: 'computed' as const, evidence_refs: refs }
  return {
    findings: [
      {
        rule_id: 'holding.change', status: 'computed', evidence_refs: refs, currency: now.currency,
        ...write({ change: amount(change), change_pct: percent(changePercent) }), horizon_seconds: between(purchase.purchased_at, now.observed_at)
      },
      compare(change, ZERO) >= 0 ? { ...recovery, outcome: 'not_needed', rounded: [] }
        : value.n === 0n ? { ...recovery, outcome: 'undefined', rounded: [] }
          : { ...recovery, outcome: 'required', ...write({ recovery_pct: percent(percentOf(subtract(cost, value), value)) }) }
    ],
    verdict: judge(find(evidence, 'rule'), (threshold) => compare(subtract(ZERO, changePercent), threshold) > 0, refs)
  }
}

function exitLiquidity(evidence: ExitLiquidityEvidence): Result {
  const at = (point: Price['point']) => evidence.find((item): item is Price => item.kind === 'price' && item.point === point)
  const entry = at('entry')!
  const before = at('before')
  const after = at('after')
  const move = (from: Price, to: Price): Exact => percentOf(subtract(parseDecimal(to.price), parseDecimal(from.price)), parseDecimal(from.price))
  const finding = (rule_id: EntryChangeFinding['rule_id'], from: Price, to: Price): EntryChangeFinding => ({
    rule_id, status: 'computed', evidence_refs: [from.id, to.id],
    ...write({ change_pct: percent(move(from, to)) }), horizon_seconds: between(from.observed_at, to.observed_at)
  })
  const findings = [
    before ? finding('entry.prior_change', before, entry) : insufficient('entry.prior_change', [entry.id], 'price.before'),
    after ? finding('entry.later_change', entry, after) : insufficient('entry.later_change', [entry.id], 'price.after')
  ]
  const refs = [before, entry, after].flatMap((item) => (item ? [item.id] : []))
  if (!before || !after) return { findings, verdict: unproven(refs) }
  const rise = move(before, entry)
  return { findings, verdict: judge(find(evidence, 'rule'), (threshold) => compare(rise, threshold) > 0, [before.id, entry.id]) }
}

function portfolioStress(evidence: PortfolioStressEvidence): Result {
  const shocks = new Map(evidence.flatMap((item) => (item.kind === 'shock' ? [[item.asset, parseDecimal(item.change_pct)] as const] : [])))
  const refs = evidence.flatMap((item) => (item.kind === 'rule' ? [] : [item.id]))
  let before = ZERO
  let after = ZERO
  let currency = ''
  for (const item of evidence) {
    if (item.kind !== 'position') continue
    const value = parseDecimal(item.value)
    const kept = add({ n: 100n, d: 1n }, shocks.get(item.asset) ?? ZERO)
    currency = item.currency
    before = add(before, value)
    after = add(after, multiply(value, { n: kept.n, d: kept.d * 100n }))
  }
  const change = subtract(after, before)
  const changePercent = percentOf(change, before)
  return {
    findings: [{
      rule_id: 'stress.total', status: 'computed', evidence_refs: refs, currency,
      ...write({ before: amount(before), after: amount(after), change: amount(change), change_pct: percent(changePercent) })
    }] as CaseFile['findings'],
    verdict: judge(find(evidence, 'rule'), (threshold) => compare(subtract(ZERO, changePercent), threshold) > 0, refs)
  }
}

/** Findings and verdict for evidence that has already passed every check. The same evidence always gives the same result. */
export function calculate(department: Department, evidence: AnyEvidence): Result {
  switch (department) {
    case 'PAPERHANDS': return paperhands(evidence as PaperhandsEvidence)
    case 'BAGHOLDER': return bagholder(evidence as BagholderEvidence)
    case 'EXITLIQUIDITY': return exitLiquidity(evidence as ExitLiquidityEvidence)
    case 'PORTFOLIO_STRESS': return portfolioStress(evidence as PortfolioStressEvidence)
  }
}
