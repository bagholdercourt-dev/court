import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatDecimal } from '../packages/casefile/src/decimal.ts'
import { analyzeTrades } from '../packages/casefile/src/investigation/analyze.ts'
import { exact, sumsOf, tradeResult } from '../packages/casefile/src/investigation/sums.ts'
import type { Finding } from '../packages/casefile/src/investigation/types.ts'
import { csv, EIGHT, good, withNets, type Row } from './trade-helpers.ts'

type Results = { [Id in Finding['id'] as Id extends `trades.${infer Name}` ? Name : never]: Extract<Finding, { id: Id }> }
const analyze = (text: string): Results => Object.fromEntries(analyzeTrades(good(text).trades).map((finding) => [finding.id.replace('trades.', ''), finding])) as Results
const of = (rows: Partial<Row>[]): Results => analyze(csv(rows))
const nets = (...values: string[]): Results => of(withNets(values))
const only = (change: Partial<Row>) => tradeResult(good(csv([change])).trades[0]!)
const NONE = { rounded: [] }

test('the eight example trades give every expected number', () => {
  const { period, result, outcomes, holding_time, by_asset, extremes, decline, possible_duplicates } = analyze(EIGHT)
  assert.deepEqual(period, { id: 'trades.period', trades: 8, assets: 2, first_opened_at: '2026-12-01T00:00:00Z', last_closed_at: '2026-12-01T21:30:00Z' })
  assert.deepEqual(result, { id: 'trades.result', price_change: '26', fees: '16', net: '10', outcome: 'win', ...NONE })
  assert.deepEqual(outcomes, {
    id: 'trades.outcomes',
    wins: { trades: 4, trade_ids: ['T01', 'T04', 'T06', 'T08'], total: '300', mean: '75', ...NONE },
    losses: { trades: 4, trade_ids: ['T02', 'T03', 'T05', 'T07'], total: '-290', mean: '-72.5', ...NONE },
    flat: { trades: 0, trade_ids: [] }, win_rate_pct: '50', profit_factor: '1.0345', not_defined: [], rounded: ['profit_factor']
  })
  assert.equal(formatDecimal({ n: 30n, d: 29n }, 4).text, outcomes.profit_factor)
  assert.equal(holding_time.median_seconds, '2700')
  assert.deepEqual(by_asset.assets, [
    { asset: 'ALFA', trades: 4, wins: 3, losses: 1, flat: 0, price_change: '248', fees: '8', net: '240', outcome: 'win', ...NONE },
    { asset: 'BETA', trades: 4, wins: 1, losses: 3, flat: 0, price_change: '-222', fees: '8', net: '-230', outcome: 'loss', ...NONE }
  ])
  assert.deepEqual([extremes.best, extremes.worst], [{ net: '120', trade_ids: ['T04'], ...NONE }, { net: '-100', trade_ids: ['T07'], ...NONE }])
  assert.deepEqual(decline, {
    id: 'trades.decline', amount: '150', ...NONE,
    peak: { point: 'close', closed_at: '2026-12-01T00:30:00Z', trade_ids: ['T01'], total: '100', ...NONE },
    trough: { point: 'close', closed_at: '2026-12-01T08:00:00Z', trade_ids: ['T03'], total: '-50', ...NONE }
  }, 'T07 falls just as far, but later')
  assert.deepEqual(possible_duplicates.groups, [])
  assert.deepEqual(good(EIGHT).trades.map(tradeResult).map(({ trade_id, net }) => `${trade_id} ${net}`), ['T01 100', 'T02 -60', 'T03 -90', 'T04 120', 'T05 -40', 'T06 20', 'T07 -100', 'T08 60'])
})

test('one trade shows how its result came about', () => {
  assert.deepEqual(tradeResult(good(EIGHT).trades[6]!), {
    trade_id: 'T07', asset: 'BETA', outcome: 'loss', entry_notional: '1000', cost_basis: '1001', exit_value: '902', net_proceeds: '901', fees: '2', price_change: '-98', net: '-100', net_pct: '-9.99', holding_seconds: '9000', rounded: ['net_pct']
  })
})

test('a flat trade counts in the win rate but is neither a win nor a loss', () => {
  const { outcomes } = nets('10', '0', '-5')
  assert.deepEqual([outcomes.flat, outcomes.win_rate_pct, outcomes.profit_factor], [{ trades: 1, trade_ids: ['N2'] }, '33.3333', '2'])
  const flat = nets('0', '0')
  assert.deepEqual([flat.outcomes.win_rate_pct, flat.outcomes.not_defined.length, flat.decline.amount, 'peak' in flat.decline], ['0', 3, '0', false])
})

test('without losses or wins nothing is divided by zero, and the reason is given', () => {
  const won = nets('1', '2').outcomes
  assert.deepEqual([won.win_rate_pct, 'profit_factor' in won, 'mean' in won.losses, won.losses.total], ['100', false, false, '0'])
  assert.deepEqual(won.not_defined, [{ field: 'losses.mean', reason: 'no_losses' }, { field: 'profit_factor', reason: 'no_losses' }])
  const lost = nets('-1', '-2').outcomes
  assert.deepEqual([lost.win_rate_pct, lost.profit_factor, 'mean' in lost.wins], ['0', '0', false])
  assert.deepEqual(lost.not_defined, [{ field: 'wins.mean', reason: 'no_wins' }])
})

test('a result too small to show keeps its side', () => {
  const tiny = '0.000000000000000001'
  const gain = only({ quantity: tiny, entry_price: tiny, exit_price: '0.000000000000000002', entry_fee: '0', exit_fee: '0' })
  assert.deepEqual([gain.outcome, gain.net, gain.net_pct, gain.rounded], ['win', '0', '100', ['entry_notional', 'cost_basis', 'exit_value', 'net_proceeds', 'price_change', 'net']])
  const small = only({ quantity: '1', entry_price: '1000000', exit_price: '1000000.01', entry_fee: '0', exit_fee: '0' })
  assert.deepEqual([small.outcome, small.net, small.net_pct, small.rounded], ['win', '0.01', '0', ['net_pct']])
  const loss = of([{ quantity: tiny, entry_price: tiny, exit_price: '0', entry_fee: '0', exit_fee: '0' }])
  assert.deepEqual([loss.result.net, loss.result.outcome, loss.by_asset.assets[0]!.outcome], ['0', 'loss', 'loss'])
  assert.deepEqual([loss.outcomes.losses.trades, loss.outcomes.losses.total, loss.decline.amount, loss.decline.rounded, loss.decline.peak], [1, '0', '0', ['amount'], { point: 'start', total: '0' }])
})

test('a sale for nothing and fees above the sale are worked out as they are', () => {
  assert.deepEqual((({ net_proceeds, net, net_pct }) => [net_proceeds, net, net_pct])(only({ exit_price: '0', entry_fee: '0', exit_fee: '0' })), ['0', '-1000', '-100'])
  assert.deepEqual((({ net_proceeds, net, net_pct }) => [net_proceeds, net, net_pct])(only({ exit_price: '0', entry_fee: '0', exit_fee: '250' })), ['-250', '-1250', '-125'])
  const { result, outcomes } = of([{ exit_price: '100' }])
  assert.deepEqual([result.price_change, result.fees, result.net, outcomes.losses.trades], ['0', '2', '-2', 1], 'fees alone can make a loss')
})

test('halves round away from zero, and a sum is rounded once', () => {
  const half = { quantity: '0.000000000000000001', entry_price: '1', entry_fee: '0', exit_fee: '0' }
  assert.deepEqual([only({ ...half, exit_price: '1.5' }).net, only({ ...half, exit_price: '0.5' }).net, only({ ...half, exit_price: '1.4' }).net], ['0.000000000000000001', '-0.000000000000000001', '0'])
  const { result } = of([{ ...half, trade_id: 'a', exit_price: '1.5' }, { ...half, trade_id: 'b', exit_price: '1.5' }])
  assert.deepEqual([result.net, result.rounded], ['0.000000000000000001', []], 'two exact halves make one, not two')
  assert.equal(nets('10', '10', '-1').outcomes.win_rate_pct, '66.6667')
  assert.deepEqual([nets('1', '1', '2').outcomes.wins.mean, nets('1', '1', '2').outcomes.wins.rounded], ['1.333333333333333333', ['mean']])
})

test('the decline starts at zero, takes the first of equals and counts closes at one moment together', () => {
  const points = (found: Results['decline']): unknown[] => [found.amount, found.peak?.point === 'close' ? found.peak.trade_ids : found.peak?.point, found.trough?.trade_ids]
  assert.deepEqual(points(nets('-10', '5').decline), ['10', 'start', ['N1']])
  assert.deepEqual(points(nets('10', '-5', '5', '-5', '5', '-5').decline), ['5', ['N1'], ['N2']])
  assert.deepEqual(points(nets('10', '-5', '20', '-5').decline), ['5', ['N1'], ['N2']], 'a later high does not replace an equal fall')
  assert.deepEqual(points(nets('10', '-5', '20', '-6').decline), ['6', ['N3'], ['N4']])
  assert.deepEqual(points(nets('1', '2').decline), ['0', undefined, undefined])
  const [win, loss, later] = withNets(['100', '-90', '-20'])
  const together = of([{ ...win, closed_at: loss!.closed_at! }, loss!, later!]).decline
  assert.deepEqual(points(together), ['20', ['N1', 'N2'], ['N3']], 'nobody knows which came first, so there is no fall of 90')
})

test('overlapping trades, ties and the middle holding time', () => {
  const { period, holding_time, extremes } = of([
    { trade_id: 'b', opened_at: '2026-12-01T00:30:00Z', closed_at: '2026-12-01T01:00:00Z' },
    { trade_id: 'a', opened_at: '2026-12-01T00:00:00Z', closed_at: '2026-12-01T05:00:00Z' },
    { trade_id: 'c', opened_at: '2026-12-01T00:00:00.001Z', closed_at: '2026-12-01T00:00:00.002Z' }
  ])
  assert.deepEqual([period.first_opened_at, period.last_closed_at, holding_time.median_seconds], ['2026-12-01T00:00:00Z', '2026-12-01T05:00:00Z', '1800'])
  assert.deepEqual([extremes.best.trade_ids, extremes.worst.trade_ids], [['c', 'b', 'a'], ['c', 'b', 'a']])
  assert.equal(of([{ trade_id: 'a', closed_at: '2026-12-01T00:00:00.001Z' }, { trade_id: 'b', closed_at: '2026-12-01T00:00:00.002Z' }]).holding_time.median_seconds, '0.0015')
})

test('the same trade twice is pointed out and still counted', () => {
  const { possible_duplicates, result } = of([{ trade_id: 'a' }, { trade_id: 'b' }, { trade_id: 'c', exit_fee: '2' }, { trade_id: 'd', opened_at: '2026-11-30T19:00:00-05:00' }])
  assert.deepEqual([possible_duplicates.groups, result.fees], [[['a', 'b', 'd']], '9'])
})

test('assets add up to the whole, and their order is fixed', () => {
  const { by_asset, result } = of([{ trade_id: 'a', asset: 'Z' }, { trade_id: 'b', asset: 'B' }, { trade_id: 'c', asset: 'a' }, { trade_id: 'd', asset: 'LOSS', exit_price: '1' }])
  assert.deepEqual(by_asset.assets.map(({ asset }) => asset), ['B', 'Z', 'a', 'LOSS'])
  assert.equal(String(by_asset.assets.reduce((sum, { net }) => sum + Number(net), 0)), result.net)
})

/** Works with whole cents and plain numbers only, so it shares no code with the engine. */
test('random trades agree with a separate calculation', () => {
  let seed = 20261228
  const next = (limit: number): number => { seed = (seed * 48271) % 2147483647; return seed % limit }
  for (let run = 0; run < 200; run += 1) {
    const trades = Array.from({ length: 1 + next(30) }, (_, index) => {
      const [quantity, entry, exit, inFee, outFee] = [1 + next(50), 1 + next(5000), next(5000), next(300), next(300)] as [number, number, number, number, number]
      const opened = next(100_000), held = 1 + next(5000)
      return { id: `T${index}`, asset: `A${next(4)}`, quantity, entry, exit, inFee, outFee, opened, closed: opened + held, held, net: quantity * (exit - entry) - inFee - outFee }
    })
    const cents = (value: number): string => (value / 100).toFixed(2)
    const minute = (value: number): string => new Date(Date.UTC(2026, 0, 1) + value * 60_000).toISOString()
    const found = of(trades.map((item) => ({ trade_id: item.id, asset: item.asset, quantity: String(item.quantity), entry_price: cents(item.entry), exit_price: cents(item.exit), entry_fee: cents(item.inFee), exit_fee: cents(item.outFee), opened_at: minute(item.opened), closed_at: minute(item.closed) })))
    const sum = (items: typeof trades) => items.reduce((all, { net }) => all + net, 0)
    const won = trades.filter(({ net }) => net > 0), lost = trades.filter(({ net }) => net < 0)
    const back = (text: string | undefined): number => Math.round(Number(text) * 100)
    assert.deepEqual([back(found.result.net), back(found.result.fees), back(found.outcomes.wins.total), back(found.outcomes.losses.total)], [sum(trades), trades.reduce((all, { inFee, outFee }) => all + inFee + outFee, 0), sum(won), sum(lost)])
    assert.deepEqual([found.outcomes.wins.trades, found.outcomes.losses.trades, found.outcomes.flat.trades], [won.length, lost.length, trades.length - won.length - lost.length])
    for (const { asset, net } of found.by_asset.assets) assert.equal(back(net), sum(trades.filter((item) => item.asset === asset)))
    if (lost.length) assert.ok(Math.abs(Number(found.outcomes.profit_factor) - sum(won) / -sum(lost)) <= 0.000051)
    const held = trades.map((item) => item.held).sort((a, b) => a - b)
    assert.equal(Number(found.holding_time.median_seconds), 30 * (held[Math.floor((held.length - 1) / 2)]! + held[Math.floor(held.length / 2)]!))
    const totals = [0, ...[...new Set(trades.map(({ closed }) => closed))].sort((a, b) => a - b).map((time) => sum(trades.filter(({ closed }) => closed <= time)))]
    let largest = 0
    for (let from = 0; from < totals.length; from += 1) for (let to = from + 1; to < totals.length; to += 1) largest = Math.max(largest, totals[from]! - totals[to]!)
    assert.equal(back(found.decline.amount), largest)
  }
})

test('sums stay the same size however many trades there are', () => {
  const trades = good(csv(Array.from({ length: 1000 }, (_, index) => ({ trade_id: `T${index}`, quantity: `${index + 1}.000000000000000001`, exit_price: '110.000000000000000003' })))).trades
  const total = trades.reduce((sum, trade) => sum + sumsOf(trade).net, 0n)
  assert.equal(exact(total).d, 10n ** 36n)
  assert.ok(total.toString().length < 50)
})
