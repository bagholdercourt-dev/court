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

const pricedAt = (evidence: ExitLiquidityEvidence, point: Price['point']) => evidence.find((item): item is Price => item.kind === 'price' && item.point === point)
const move = (from: Price, to: Price): Exact => percentOf(subtract(parseDecimal(to.price), parseDecimal(from.price)), parseDecimal(from.price))
const changeOf = (now: string, cost: string): Exact => percentOf(subtract(parseDecimal(now), parseDecimal(cost)), parseDecimal(cost))

function stressed(evidence: PortfolioStressEvidence): { before: Exact; after: Exact; currency: string } {
  const shocks = new Map(evidence.flatMap((item) => (item.kind === 'shock' ? [[item.asset, parseDecimal(item.change_pct)] as const] : [])))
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
  return { before, after, currency }
}

/** What a rule is compared with, and the evidence that takes. It never needs a price from after the decision. */
type Measure = { refs: string[]; broken: (limit: Exact) => boolean } | { refs: string[]; missing: InsufficientFinding['missing'] }
function measure(department: Department, evidence: AnyEvidence): Measure {
  const lossAbove = (change: Exact) => (limit: Exact): boolean => compare(subtract(ZERO, change), limit) > 0
  switch (department) {
    case 'PAPERHANDS': {
      const items = evidence as PaperhandsEvidence
      const [purchase, sale] = [find(items, 'purchase')!, find(items, 'sale')!]
      return { refs: [purchase.id, sale.id], broken: (limit) => compare(changeOf(sale.proceeds, purchase.cost), limit) < 0 }
    }
    case 'BAGHOLDER': {
      const items = evidence as BagholderEvidence
      const [purchase, now] = [find(items, 'purchase')!, find(items, 'valuation')]
      return now ? { refs: [purchase.id, now.id], broken: lossAbove(changeOf(now.value, purchase.cost)) } : { refs: [purchase.id], missing: 'valuation' }
    }
    case 'EXITLIQUIDITY': {
      const items = evidence as ExitLiquidityEvidence
      const [before, entry] = [pricedAt(items, 'before'), pricedAt(items, 'entry')!]
      return before ? { refs: [before.id, entry.id], broken: (limit) => compare(move(before, entry), limit) > 0 } : { refs: [entry.id], missing: 'price.before' }
    }
    case 'PORTFOLIO_STRESS': {
      const items = evidence as PortfolioStressEvidence
      const { before, after } = stressed(items)
      return { refs: items.flatMap((item) => (item.kind === 'rule' ? [] : [item.id])), broken: lossAbove(percentOf(subtract(after, before), before)) }
    }
  }
}

export type Ruling = { rule: Rule; outcome: 'kept' | 'broken'; refs: string[] } | { rule: Rule; outcome: 'cannot_tell'; missing: InsufficientFinding['missing']; refs: string[] }
/** Whether the declared rule was kept, from exact, unrounded numbers. */
export function applyRule(department: Department, evidence: AnyEvidence): Ruling | undefined {
  const rule = find(evidence as readonly AnyEvidence[number][], 'rule')
  if (!rule) return undefined
  const found = measure(department, evidence)
  const refs = [...found.refs, rule.id]
  if ('missing' in found) return { rule, outcome: 'cannot_tell', missing: found.missing, refs }
  return { rule, outcome: found.broken(parseDecimal(rule.threshold_pct)) ? 'broken' : 'kept', refs }
}

/** For a case where everything could be calculated. A guilty or acquitted decision always comes from a declared rule. */
function judge(department: Department, evidence: AnyEvidence, basis: string[]): Verdict {
  const ruling = applyRule(department, evidence)
  if (!ruling) return { decision: 'UNRATED', evidence_refs: basis }
  return { decision: ruling.outcome === 'broken' ? 'GUILTY' : 'ACQUITTED', evidence_refs: ruling.refs }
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
  const trade = [purchase.id, sale.id]
  const realized = {
    rule_id: 'exit.realized' as const, status: 'computed' as const, evidence_refs: trade, currency: sale.currency,
    ...write({ profit: amount(profit), profit_pct: percent(percentOf(profit, cost)) })
  }
  if (!later) return { findings: [realized, insufficient('exit.later_value', [sale.id], 'valuation')], verdict: unproven(trade) }
  return {
    findings: [realized, {
      rule_id: 'exit.later_value', status: 'computed', evidence_refs: [sale.id, later.id], currency: sale.currency,
      ...write({ difference: amount(subtract(parseDecimal(later.value), proceeds)) }),
      horizon_seconds: between(sale.sold_at, later.observed_at), rounded: []
    }],
    verdict: judge('PAPERHANDS', evidence, trade)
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
  const recovery = { rule_id: 'holding.recovery' as const, status: 'computed' as const, evidence_refs: refs }
  return {
    findings: [
      {
        rule_id: 'holding.change', status: 'computed', evidence_refs: refs, currency: now.currency,
        ...write({ change: amount(change), change_pct: percent(percentOf(change, cost)) }), horizon_seconds: between(purchase.purchased_at, now.observed_at)
      },
      compare(change, ZERO) >= 0 ? { ...recovery, outcome: 'not_needed', rounded: [] }
        : value.n === 0n ? { ...recovery, outcome: 'undefined', rounded: [] }
          : { ...recovery, outcome: 'required', ...write({ recovery_pct: percent(percentOf(subtract(cost, value), value)) }) }
    ],
    verdict: judge('BAGHOLDER', evidence, refs)
  }
}

function exitLiquidity(evidence: ExitLiquidityEvidence): Result {
  const entry = pricedAt(evidence, 'entry')!
  const before = pricedAt(evidence, 'before')
  const after = pricedAt(evidence, 'after')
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
  return { findings, verdict: judge('EXITLIQUIDITY', evidence, [before.id, entry.id]) }
}

function portfolioStress(evidence: PortfolioStressEvidence): Result {
  const refs = evidence.flatMap((item) => (item.kind === 'rule' ? [] : [item.id]))
  const { before, after, currency } = stressed(evidence)
  const change = subtract(after, before)
  return {
    findings: [{
      rule_id: 'stress.total', status: 'computed', evidence_refs: refs, currency,
      ...write({ before: amount(before), after: amount(after), change: amount(change), change_pct: percent(percentOf(change, before)) })
    }] as CaseFile['findings'],
    verdict: judge('PORTFOLIO_STRESS', evidence, refs)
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
