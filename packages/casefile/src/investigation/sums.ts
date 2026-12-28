import { AMOUNT_PLACES, formatDecimal, PERCENT_PLACES, percentOf, type Exact } from '../decimal.ts'
import type { RoundedFields, Trade } from './types.ts'
import { DIGITS, readUtc } from './values.ts'

/**
 * Money as a whole number of 10^-36 of the quote unit. A quantity times a price has at most 36 decimals, so every sum is a
 * plain whole number and stays exact. Fractions would grow with every trade that is added.
 */
export type Money = bigint
const UNIT = 10n ** BigInt(2 * DIGITS)
const FEE_UNIT = 10n ** BigInt(DIGITS)

/** A checked amount as a whole number of 10^-18. */
function units(amount: string): bigint {
  const [whole = '', fraction = ''] = amount.split('.')
  return BigInt(whole + fraction.padEnd(DIGITS, '0'))
}

/** A checked amount of the quote currency. */
export const moneyOf = (amount: string): Money => units(amount) * FEE_UNIT

export const exact = (money: Money): Exact => ({ n: money, d: UNIT })
export const sizeOf = (money: Money): Money => (money < 0n ? -money : money)

export interface Sums {
  opened: number
  closed: number
  entryNotional: Money
  costBasis: Money
  exitValue: Money
  netProceeds: Money
  fees: Money
  priceChange: Money
  net: Money
}

export function sumsOf(trade: Trade): Sums {
  const quantity = units(trade.quantity)
  const entryNotional = quantity * units(trade.entry_price)
  const exitValue = quantity * units(trade.exit_price)
  const entryFee = moneyOf(trade.entry_fee)
  const exitFee = moneyOf(trade.exit_fee)
  const costBasis = entryNotional + entryFee
  const netProceeds = exitValue - exitFee
  return { opened: readUtc(trade.opened_at), closed: readUtc(trade.closed_at), entryNotional, costBasis, exitValue, netProceeds, fees: entryFee + exitFee, priceChange: exitValue - entryNotional, net: netProceeds - costBasis }
}

export type TradeOutcome = 'win' | 'loss' | 'flat'
/** Decided by the exact result, so a gain too small to show is still a gain. */
export const outcomeOf = (net: Money): TradeOutcome => (net > 0n ? 'win' : net < 0n ? 'loss' : 'flat')

type Field = RoundedFields[number]
/** Writes values and lists which of them had to be rounded, in the order they are given. */
export function write<Name extends string>(values: Record<Name, Exact>, places: number): { text: Record<Name, string>; rounded: Name[] } {
  const text = {} as Record<Name, string>
  const rounded: Name[] = []
  for (const name of Object.keys(values) as Name[]) {
    const written = formatDecimal(values[name], places)
    text[name] = written.text
    if (written.rounded) rounded.push(name)
  }
  return { text, rounded }
}
export function writeMoney<Name extends Field>(values: Record<Name, Money>): Record<Name, string> & { rounded: Name[] } {
  const { text, rounded } = write(Object.fromEntries(Object.entries(values).map(([name, value]) => [name, exact(value as Money)])) as Record<Name, Exact>, AMOUNT_PLACES)
  return { ...text, rounded }
}

/** The sums of one trade. They are not stored in a report, because they follow from the trade. */
export interface TradeResult {
  trade_id: string
  asset: string
  outcome: TradeOutcome
  /** quantity x entry_price */
  entry_notional: string
  /** entry_notional + entry_fee */
  cost_basis: string
  /** quantity x exit_price */
  exit_value: string
  /** exit_value - exit_fee. Below zero if the fee is larger than the sale. */
  net_proceeds: string
  fees: string
  /** exit_value - entry_notional, before fees */
  price_change: string
  /** net_proceeds - cost_basis */
  net: string
  /** net as a percentage of cost_basis. It can be below -100 if the exit fee is larger than the sale. */
  net_pct: string
  holding_seconds: string
  /** Names of the fields here that were rounded: amounts to 18 decimals, net_pct to 4. */
  rounded: string[]
}

export function tradeResult(trade: Trade): TradeResult {
  const { opened, closed, entryNotional, costBasis, exitValue, netProceeds, fees, priceChange, net } = sumsOf(trade)
  const money = write({
    entry_notional: exact(entryNotional), cost_basis: exact(costBasis), exit_value: exact(exitValue), net_proceeds: exact(netProceeds), fees: exact(fees), price_change: exact(priceChange), net: exact(net)
  }, AMOUNT_PLACES)
  const share = write({ net_pct: percentOf(exact(net), exact(costBasis)) }, PERCENT_PLACES)
  return { trade_id: trade.trade_id, asset: trade.asset, outcome: outcomeOf(net), ...money.text, ...share.text, holding_seconds: writeSeconds(closed - opened, 1n), rounded: [...money.rounded, ...share.rounded] }
}

/** Milliseconds divided by a whole number, written in seconds. */
export const writeSeconds = (milliseconds: number, by: bigint): string => formatDecimal({ n: BigInt(milliseconds), d: 1000n * by }, PERCENT_PLACES).text

