import { AMOUNT_PLACES, formatDecimal, PERCENT_PLACES } from '../decimal.ts'
import { outcomeOf, sizeOf, sumsOf, writeMoney, writeSeconds, type Money, type Sums, type TradeOutcome } from './sums.ts'
import type { AssetResult, ClosePoint, DeclineFinding, Finding, Group, NotDefined, Trade } from './types.ts'

export type Judged = Sums & { trade: Trade; outcome: TradeOutcome }

export const judge = (trades: readonly Trade[]): Judged[] => trades.map((trade) => { const sums = sumsOf(trade); return { ...sums, trade, outcome: outcomeOf(sums.net) } })

const total = (items: readonly Judged[], of: (item: Judged) => Money): Money => items.reduce((sum, item) => sum + of(item), 0n)
const ids = (items: readonly Judged[]): string[] => items.map(({ trade }) => trade.trade_id)

function group<Key>(items: readonly Judged[], by: (item: Judged) => Key): Map<Key, Judged[]> {
  const groups = new Map<Key, Judged[]>()
  for (const item of items) {
    const key = by(item)
    const found = groups.get(key)
    if (found) found.push(item)
    else groups.set(key, [item])
  }
  return groups
}

/** The middle of a list of lengths in milliseconds, as a number and what to divide it by. Halfway between the two in the middle if their number is even. */
export function medianLength(lengths: readonly number[]): [milliseconds: number, by: bigint] {
  const sorted = [...lengths].sort((a, b) => a - b)
  const upper = sorted[Math.floor(sorted.length / 2)]!
  return sorted.length % 2 ? [upper, 1n] : [sorted[sorted.length / 2 - 1]! + upper, 2n]
}

function cohort(items: readonly Judged[]): Group {
  const sum = total(items, ({ net }) => net)
  const { total: text, rounded } = writeMoney({ total: sum })
  if (!items.length) return { trades: 0, trade_ids: [], total: text, rounded }
  const mean = formatDecimal({ n: sum, d: 10n ** 36n * BigInt(items.length) }, AMOUNT_PLACES)
  return { trades: items.length, trade_ids: ids(items), total: text, mean: mean.text, rounded: [...rounded, ...(mean.rounded ? ['mean' as const] : [])] }
}

function outcomes(items: readonly Judged[]): Finding {
  const by = (outcome: TradeOutcome) => items.filter((item) => item.outcome === outcome)
  const [won, lost, flat] = [by('win'), by('loss'), by('flat')]
  const rate = formatDecimal({ n: BigInt(won.length) * 100n, d: BigInt(items.length) }, PERCENT_PLACES)
  const factor = lost.length ? formatDecimal({ n: total(won, ({ net }) => net), d: sizeOf(total(lost, ({ net }) => net)) }, PERCENT_PLACES) : undefined
  const missing: NotDefined[] = [
    ...(won.length ? [] : [{ field: 'wins.mean', reason: 'no_wins' } as const]),
    ...(lost.length ? [] : [{ field: 'losses.mean', reason: 'no_losses' }, { field: 'profit_factor', reason: 'no_losses' }] as const)
  ]
  return {
    id: 'trades.outcomes', wins: cohort(won), losses: cohort(lost), flat: { trades: flat.length, trade_ids: ids(flat) },
    win_rate_pct: rate.text, ...(factor ? { profit_factor: factor.text } : {}), not_defined: missing,
    rounded: [...(rate.rounded ? ['win_rate_pct' as const] : []), ...(factor?.rounded ? ['profit_factor' as const] : [])]
  }
}

function byAsset(items: readonly Judged[]): Finding {
  const assets = [...group(items, ({ trade }) => trade.asset)].map(([asset, trades]) => ({ asset, trades, net: total(trades, ({ net }) => net) }))
  assets.sort((a, b) => (a.net === b.net ? (a.asset < b.asset ? -1 : 1) : a.net > b.net ? -1 : 1))
  return {
    id: 'trades.by_asset',
    assets: assets.map(({ asset, trades, net }): AssetResult => {
      const count = (outcome: TradeOutcome) => trades.filter((item) => item.outcome === outcome).length
      return { asset, trades: trades.length, wins: count('win'), losses: count('loss'), flat: count('flat'), ...writeMoney({ price_change: total(trades, ({ priceChange }) => priceChange), fees: total(trades, ({ fees }) => fees), net }), outcome: outcomeOf(net) }
    })
  }
}

function extremes(items: readonly Judged[]): Finding {
  const at = (net: Money) => ({ ...writeMoney({ net }), trade_ids: ids(items.filter((item) => item.net === net)) })
  const pick = (better: (a: Money, b: Money) => boolean) => items.reduce((best, { net }) => (better(net, best) ? net : best), items[0]!.net)
  return { id: 'trades.extremes', best: at(pick((a, b) => a > b)), worst: at(pick((a, b) => a < b)) }
}

/** Walks the running total from zero. Only a higher high or a deeper fall replaces the one before, so the first of equals stays. */
function decline(items: readonly Judged[]): DeclineFinding {
  type Point = { sum: Money; trades: Judged[] }
  const start: Point = { sum: 0n, trades: [] }
  let sum = 0n
  let high = start
  let deepest: { size: Money; peak: Point; trough: Point } | undefined
  for (const trades of group(items, ({ closed }) => closed).values()) {
    sum += total(trades, ({ net }) => net)
    const point = { sum, trades }
    if (sum > high.sum) high = point
    else if (high.sum - sum > (deepest?.size ?? 0n)) deepest = { size: high.sum - sum, peak: high, trough: point }
  }
  const close = ({ sum, trades }: Point): ClosePoint => ({ point: 'close', closed_at: trades[0]!.trade.closed_at, trade_ids: ids(trades), ...writeMoney({ total: sum }) })
  const { amount, rounded } = writeMoney({ amount: deepest?.size ?? 0n })
  if (!deepest) return { id: 'trades.decline', amount, rounded }
  return { id: 'trades.decline', amount, peak: deepest.peak === start ? { point: 'start', total: '0' } : close(deepest.peak), trough: close(deepest.trough), rounded }
}

/** Named one by one, because the fields of a trade can stand in any order in a file. */
const CONTENT = ['asset', 'opened_at', 'closed_at', 'quantity', 'entry_price', 'exit_price', 'entry_fee', 'exit_fee'] as const satisfies readonly (keyof Trade)[]
function possibleDuplicates(items: readonly Judged[]): Finding {
  const same = group(items, ({ trade }) => CONTENT.map((field) => trade[field]).join(' '))
  return { id: 'trades.possible_duplicates', groups: [...same.values()].filter((trades) => trades.length > 1).map(ids) }
}

/** The method closed-trades 1.0.0. The trades must be checked and in the order of a report, and there is at least one. */
export function analyzeTrades(trades: readonly Trade[]): Finding[] {
  const items = judge(trades)
  const net = total(items, (item) => item.net)
  const first = items.reduce((earliest, item) => (item.opened < earliest.opened ? item : earliest))
  return [
    { id: 'trades.period', trades: items.length, assets: new Set(trades.map(({ asset }) => asset)).size, first_opened_at: first.trade.opened_at, last_closed_at: items.at(-1)!.trade.closed_at },
    { id: 'trades.result', ...writeMoney({ price_change: total(items, ({ priceChange }) => priceChange), fees: total(items, ({ fees }) => fees), net }), outcome: outcomeOf(net) },
    outcomes(items),
    { id: 'trades.holding_time', median_seconds: writeSeconds(...medianLength(items.map(({ opened, closed }) => closed - opened))) },
    byAsset(items),
    extremes(items),
    decline(items),
    possibleDuplicates(items)
  ]
}
