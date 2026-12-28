import { AMOUNT_PLACES, formatDecimal, PERCENT_PLACES } from '../decimal.ts'
import { judge, medianLength, type Judged } from './analyze.ts'
import { exact, moneyOf, outcomeOf, write, writeMoney, writeSeconds, type Money } from './sums.ts'
import type { Finding, NotDefined, Pair, RepeatLoss, Rule, RuleCounts, RuleGroup, RuleSet, Trade } from './types.ts'
import { readUtc } from './values.ts'

interface Moment { at: number; trades: Judged[] }

/** Closes by moment, earliest first. The trades of a report are already in that order. */
function momentsOf(items: readonly Judged[]): Moment[] {
  const moments: Moment[] = []
  for (const item of items) {
    const last = moments.at(-1)
    if (last?.at === item.closed) last.trades.push(item)
    else moments.push({ at: item.closed, trades: [item] })
  }
  return moments
}

/** The last moment before this one, and whether something closed at this very moment. */
function around(moments: readonly Moment[], at: number): { before: Moment | undefined; now: boolean } {
  let low = 0
  let high = moments.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (moments[middle]!.at < at) low = middle + 1
    else high = middle
  }
  return { before: moments[low - 1], now: moments[low]?.at === at }
}

function holdingByOutcome(items: readonly Judged[]): Finding {
  const lengths = (outcome: 'win' | 'loss') => items.filter((item) => item.outcome === outcome).map(({ opened, closed }) => closed - opened)
  const [won, lost] = [lengths('win'), lengths('loss')]
  const held = (list: readonly number[]) => ({ trades: list.length, ...(list.length ? { median_seconds: writeSeconds(...medianLength(list)) } : {}) })
  const missing: NotDefined[] = [
    ...(won.length ? [] : [{ field: 'winners.median_seconds', reason: 'no_wins' } as const]),
    ...(lost.length ? [] : [{ field: 'losers.median_seconds', reason: 'no_losses' } as const]),
    ...(won.length && lost.length ? [] : [{ field: 'ratio', reason: won.length ? 'no_losses' : 'no_wins' } as const])
  ]
  let ratio: { text: string; rounded: boolean } | undefined
  if (won.length && lost.length) {
    const [win, winBy] = medianLength(won)
    const [loss, lossBy] = medianLength(lost)
    ratio = formatDecimal({ n: BigInt(loss) * winBy, d: BigInt(win) * lossBy }, PERCENT_PLACES)
  }
  return {
    id: 'behavior.holding_time', winners: held(won), losers: held(lost), flat: items.length - won.length - lost.length,
    ...(ratio ? { ratio: ratio.text } : {}), not_defined: missing, rounded: ratio?.rounded ? ['ratio'] : []
  }
}

type Compared = { trade: Judged; loss: Judged } | { trade: Judged; excluded: 'no_earlier_close' | 'earlier_trade_not_a_loss' | 'ambiguous' }

/** The trade that closed last before each entry, if there is exactly one and it lost. A close at the entry's own moment has no clear place. */
function earlierLosses(items: readonly Judged[]): Compared[] {
  const moments = momentsOf(items)
  return items.map((trade): Compared => {
    const { before, now } = around(moments, trade.opened)
    if (now || (before && before.trades.length > 1)) return { trade, excluded: 'ambiguous' }
    if (!before) return { trade, excluded: 'no_earlier_close' }
    const loss = before.trades[0]!
    return loss.outcome === 'loss' ? { trade, loss } : { trade, excluded: 'earlier_trade_not_a_loss' }
  })
}

const change = (size: Money, earlier: Money): 'larger' | 'same' | 'smaller' => (size > earlier ? 'larger' : size === earlier ? 'same' : 'smaller')

function sizeAfterLoss(items: readonly Judged[]): Finding {
  const pairs = { larger: [] as Pair[], same: [] as Pair[], smaller: [] as Pair[] }
  const excluded = { no_earlier_close: [] as string[], earlier_trade_not_a_loss: [] as string[], ambiguous: [] as string[] }
  let compared = 0
  for (const entry of earlierLosses(items)) {
    const { trade_id } = entry.trade.trade
    if ('excluded' in entry) { excluded[entry.excluded].push(trade_id); continue }
    pairs[change(entry.trade.entryNotional, entry.loss.entryNotional)].push({ trade_id, after: entry.loss.trade.trade_id })
    compared += 1
  }
  return { id: 'behavior.size_after_loss', compared, ...pairs, excluded }
}

function repeatLosses(items: readonly Judged[]): Finding {
  const assets = new Map<string, { trades: number; losses: number; net: Money }>()
  for (const { trade: { asset }, outcome, net } of items) {
    const found = assets.get(asset) ?? { trades: 0, losses: 0, net: 0n }
    assets.set(asset, { trades: found.trades + 1, losses: found.losses + (outcome === 'loss' ? 1 : 0), net: found.net + net })
  }
  return {
    id: 'behavior.repeat_losses',
    assets: [...assets].filter(([, { losses }]) => losses >= 2).sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([asset, { trades, losses, net }]): RepeatLoss => ({ asset, trades, losses, ...writeMoney({ net }), outcome: outcomeOf(net) }))
  }
}

type Answer = Omit<RuleGroup, 'trade_ids'>
/** One rule against one trade, with the facts behind the answer. */
interface Checked { trade: Judged; answer: Answer; losses?: Moment }

/** Every possible answer in the order of a report. */
const ANSWERS: readonly Answer[] = [
  { result: 'PASS' }, { result: 'VIOLATION' },
  { result: 'NOT_APPLICABLE', reason: 'before_effective' }, { result: 'NOT_APPLICABLE', reason: 'no_observed_loss' },
  { result: 'RETROSPECTIVE', comparison: 'would_meet' }, { result: 'RETROSPECTIVE', comparison: 'would_not_meet' },
  { result: 'RETROSPECTIVE', comparison: 'cannot_tell', reason: 'no_observed_loss' }, { result: 'RETROSPECTIVE', comparison: 'cannot_tell', reason: 'loss_at_entry' },
  { result: 'INSUFFICIENT_EVIDENCE', reason: 'no_dates' }, { result: 'INSUFFICIENT_EVIDENCE', reason: 'no_declared_at' }, { result: 'INSUFFICIENT_EVIDENCE', reason: 'no_effective_from' },
  { result: 'INSUFFICIENT_EVIDENCE', reason: 'loss_at_entry' }
]
const keyOf = ({ result, comparison, reason }: Answer): string => `${result} ${comparison} ${reason}`

function checkRule(rule: Rule, items: readonly Judged[], limit: Money): Checked[] {
  const losses = rule.type === 'cooldown_after_loss' ? momentsOf(items.filter(({ outcome }) => outcome === 'loss')) : []
  const declared = rule.declared_at === undefined ? undefined : readUtc(rule.declared_at)
  const effective = rule.effective_from === undefined ? undefined : readUtc(rule.effective_from)
  return items.map((trade): Checked => {
    let answer: Answer
    let before: Moment | undefined
    if (rule.type === 'max_entry_notional') answer = { result: trade.entryNotional <= limit ? 'PASS' : 'VIOLATION' }
    else {
      const found = around(losses, trade.opened)
      before = found.before
      if (found.now) answer = { result: 'INSUFFICIENT_EVIDENCE', reason: 'loss_at_entry' }
      else if (!before) answer = { result: 'NOT_APPLICABLE', reason: 'no_observed_loss' }
      else answer = { result: trade.opened - before.at >= rule.seconds * 1000 ? 'PASS' : 'VIOLATION' }
    }
    const facts = before ? { losses: before } : {}
    if (effective !== undefined && trade.opened < effective) return { trade, answer: { result: 'NOT_APPLICABLE', reason: 'before_effective' } }
    if (declared === undefined || effective === undefined) {
      return { trade, answer: { result: 'INSUFFICIENT_EVIDENCE', reason: declared !== undefined ? 'no_effective_from' : effective !== undefined ? 'no_declared_at' : 'no_dates' } }
    }
    if (declared <= trade.opened) return { trade, answer, ...facts }
    const late: Answer = answer.reason ? { result: 'RETROSPECTIVE', comparison: 'cannot_tell', reason: answer.reason } : { result: 'RETROSPECTIVE', comparison: answer.result === 'PASS' ? 'would_meet' : 'would_not_meet' }
    return { trade, answer: late, ...facts }
  })
}

function ruleCheck(rule: Rule, checked: readonly Checked[]): Finding {
  const found = new Map<string, string[]>()
  for (const { trade, answer } of checked) {
    const key = keyOf(answer)
    const ids = found.get(key)
    if (ids) ids.push(trade.trade.trade_id)
    else found.set(key, [trade.trade.trade_id])
  }
  const count = (result: Answer['result']): number => checked.filter(({ answer }) => answer.result === result).length
  const counts: RuleCounts = { pass: count('PASS'), violation: count('VIOLATION'), not_applicable: count('NOT_APPLICABLE'), retrospective: count('RETROSPECTIVE'), insufficient_evidence: count('INSUFFICIENT_EVIDENCE') }
  const judged = counts.pass + counts.violation
  const rate = judged ? formatDecimal({ n: BigInt(counts.violation) * 100n, d: BigInt(judged) }, PERCENT_PLACES) : undefined
  return {
    id: 'rules.check', rule_id: rule.id, counts,
    groups: ANSWERS.flatMap((answer) => { const trade_ids = found.get(keyOf(answer)); return trade_ids ? [{ ...answer, trade_ids }] : [] }),
    ...(rate ? { violation_rate_pct: rate.text } : {}), not_defined: rate ? [] : [{ field: 'violation_rate_pct', reason: 'nothing_judged' }], rounded: rate?.rounded ? ['violation_rate_pct'] : []
  }
}

const check = (rule: Rule, items: readonly Judged[]): Checked[] => checkRule(rule, items, rule.type === 'max_entry_notional' ? moneyOf(rule.limit) : 0n)

/** The method trade-behavior 1.0.0, for trades that are checked and in the order of a report. */
export function analyzeBehavior(trades: readonly Trade[]): Finding[] {
  const items = judge(trades)
  return [holdingByOutcome(items), sizeAfterLoss(items), repeatLosses(items)]
}

/** The method rule-check 1.0.0. */
export function analyzeRules(trades: readonly Trade[], { rules }: RuleSet): Finding[] {
  const items = judge(trades)
  const checks = rules.map((rule) => ({ rule, checked: check(rule, items) }))
  const broken = checks.flatMap(({ checked }) => checked.filter(({ answer }) => answer.result === 'VIOLATION').map(({ trade }) => trade.trade.trade_id))
  const affected = new Set(broken)
  const trade_ids = trades.map(({ trade_id }) => trade_id).filter((id) => affected.has(id))
  return [...checks.map(({ rule, checked }) => ruleCheck(rule, checked)), { id: 'rules.summary', violations: broken.length, affected_trades: trade_ids.length, trade_ids }]
}

/** The facts behind one answer of a rule. They are not stored in a report, because they follow from it. */
export interface RuleDetail {
  rule_id: string
  trade_id: string
  opened_at: string
  result: RuleGroup['result']
  comparison?: RuleGroup['comparison']
  reason?: RuleGroup['reason']
  /** For max_entry_notional: quantity x entry_price, to compare with the limit. */
  entry_notional?: string
  /** For cooldown_after_loss: the last losing close before the entry, every loss of that moment, and the time since. */
  loss_closed_at?: string
  loss_ids?: string[]
  seconds_since_loss?: string
  /** True if entry_notional had to be rounded. The answer comes from the exact value. */
  rounded: boolean
}

/** One entry for each trade, in the order of the report. */
export function ruleDetails(trades: readonly Trade[], rule: Rule): RuleDetail[] {
  const ids = new Map<Moment, string[]>()
  return check(rule, judge(trades)).map(({ trade, answer, losses }): RuleDetail => {
    const detail = { rule_id: rule.id, trade_id: trade.trade.trade_id, opened_at: trade.trade.opened_at, ...answer }
    if (rule.type === 'max_entry_notional') {
      const { text, rounded } = formatDecimal(exact(trade.entryNotional), AMOUNT_PLACES)
      return { ...detail, entry_notional: text, rounded }
    }
    if (!losses) return { ...detail, rounded: false }
    const loss_ids = ids.get(losses) ?? losses.trades.map((loss) => loss.trade.trade_id)
    ids.set(losses, loss_ids)
    return { ...detail, loss_closed_at: losses.trades[0]!.trade.closed_at, loss_ids, seconds_since_loss: writeSeconds(trade.opened - losses.at, 1n), rounded: false }
  })
}

/** A trade beside the loss right before it, with both sizes. */
export interface SizeDetail { trade_id: string; after: string; change: 'larger' | 'same' | 'smaller'; entry_notional: string; earlier_entry_notional: string; rounded: ('entry_notional' | 'earlier_entry_notional')[] }

export function sizeDetails(trades: readonly Trade[]): SizeDetail[] {
  return earlierLosses(judge(trades)).flatMap((entry) => {
    if ('excluded' in entry) return []
    const { trade, loss } = entry
    const { text, rounded } = write({ entry_notional: exact(trade.entryNotional), earlier_entry_notional: exact(loss.entryNotional) }, AMOUNT_PLACES)
    return [{ trade_id: trade.trade.trade_id, after: loss.trade.trade_id, change: change(trade.entryNotional, loss.entryNotional), ...text, rounded }]
  })
}
