import { z } from 'zod'
import { normalizeDecimal, type Department, type EvidenceByDepartment } from '../../casefile/src/index.ts'

/** What one tool call turns into. The paths lead a problem in the evidence back to the field the caller filled in. */
export interface Filing<Name extends Department = Department> {
  department: Name
  evidence: EvidenceByDepartment[Name]
  /** Input path of each evidence item, in the same order. */
  paths: string[]
  /** Fields the caller gives once for the whole case. */
  shared: string[]
  /** Input name of the rule's limit. */
  limit: string
  /** Input path for a problem with the evidence as a whole. */
  whole: string
}

/** Unreadable numbers are passed on unchanged, so the contract refuses them with the right path. */
const number = (value: string): string => normalizeDecimal(value) ?? value

const decimal = (description: string) => z.string().max(82).describe(`${description} Plain decimal text such as "1250.5".`)
const time = (description: string) => z.string().max(40).describe(`${description} UTC, such as 2026-12-25T12:00:00Z.`)
export const label = (description: string) => z.string().min(1).max(64).describe(description)

const asset = label('Name of the asset, such as a ticker.')
const currency = z.string().max(12).describe('Currency of every amount here, 2 to 12 capital letters or digits starting with a letter, such as USD or USDC. Nothing is converted.')
const FEES = 'Use "0" only if there were none. If the user does not know, ask. Do not enter 0 as a guess.'
const purchase = z.strictObject({
  cost: decimal('Everything paid for the lot, fees included. For several buys or a part sale, give the cost of only the quantity in this case. How that cost is worked out is the user\'s choice, so ask. The court does not choose a method.'),
  fees_included: decimal(`Fees already inside cost. ${FEES}`),
  at: time('When it was bought. For several buys, the time of the first one that belongs to this quantity, and tell the user you used that. A rule made after buying began then counts as declared later.')
})
const limit = (description: string) => decimal(`${description} From 0 to 999999.9999 percent, with at most 4 decimal places. Never negative.`)
const ONLY_REAL_RULES = 'Without a rule there is no guilty or acquitted. Never suggest a rule or a date to fill this in.'
const WHEN_DECLARED = 'When they really decided it, as they say it. At or before the purchase it counts as the original plan. Later it is still judged, but marked as declared later.'
const TOO_LATE = (moment: string): string => `If it came after the ${moment}, give the true time. The answer then compares the two as hindsight and leaves the rule out of the case.`

export const about = {
  evidence_type: z.enum(['supplied', 'simulated']).describe('"supplied" for the user\'s own numbers, "simulated" for made-up ones.'),
  whose_trades: z.enum(['self', 'other', 'unstated']).default('unstated').describe('"self" if the user said these are their own trades, for example "I bought". "other" if they said the trades are someone else\'s. Leave it as "unstated" if they did not say, and do not assume. Made-up cases ignore this.'),
  alias: label('Only if the user asks for a nickname in the file. Never copy a person\'s real name or a wallet address into it, even when the user mentions one. The file may be shared.').default('Anonymous'),
  reanalysis_of: z.string().max(64).optional().describe('case_id of an older case this one looks at again.')
}

export const EXIT_INPUT = z.strictObject({
  asset,
  quantity: decimal('How much was sold, and bought earlier at the cost given here. After a part sale, only the part that was sold.'),
  currency,
  purchase,
  sale: z.strictObject({
    proceeds: decimal('What was received for the lot after fees.'),
    fees_deducted: decimal(`Fees already taken off proceeds. ${FEES}`),
    at: time('When it was sold. If that was in the same second as the purchase, the court cannot take this case, because times are in whole seconds. Say so, and never offer another time.')
  }),
  later: z.strictObject({
    value: decimal('What the same lot would have been worth later.'),
    at: time('When it had that value.')
  }).optional().describe('Leave out if unknown and never guess it. The sale and the rule are still worked out, and the verdict stays open.'),
  rule: z.strictObject({
    min_gain_pct: limit('The smallest gain the person had decided to sell for.'),
    declared_at: time(`${WHEN_DECLARED} ${TOO_LATE('sale')}`)
  }).optional().describe(`Only if the person really set this limit, even if it was after the sale. ${ONLY_REAL_RULES}`),
  ...about
})

export function fileExit(input: z.infer<typeof EXIT_INPUT>): Filing<'PAPERHANDS'> {
  const { purchase: bought, sale, later, rule } = input
  const provenance = { type: input.evidence_type }
  const lot = { provenance, asset: input.asset, quantity: number(input.quantity), currency: input.currency }
  const evidence: EvidenceByDepartment['PAPERHANDS'] = [
    { id: 'purchase', kind: 'purchase', ...lot, cost: number(bought.cost), fees_included: number(bought.fees_included), purchased_at: bought.at },
    { id: 'sale', kind: 'sale', ...lot, proceeds: number(sale.proceeds), fees_deducted: number(sale.fees_deducted), sold_at: sale.at }
  ]
  if (later) evidence.push({ id: 'later', kind: 'valuation', ...lot, value: number(later.value), observed_at: later.at })
  if (rule) evidence.push({ id: 'rule', kind: 'rule', provenance, rule: 'min_gain', threshold_pct: number(rule.min_gain_pct), declared_at: rule.declared_at })
  return { department: 'PAPERHANDS', evidence, paths: evidence.map(({ id }) => `/${id}`), shared: ['/asset', '/quantity', '/currency'], limit: 'min_gain_pct', whole: '' }
}

export const HOLDING_INPUT = z.strictObject({
  asset,
  quantity: decimal('How much is still held, bought at the cost given here. After a part sale, only the part that is left.'),
  currency,
  purchase,
  now: z.strictObject({
    value: decimal('What the whole lot is worth now. "0" is allowed.'),
    at: time('When it had that value.')
  }).optional().describe('Leave out if unknown. The case then says the evidence is insufficient. Never guess this value.'),
  rule: z.strictObject({
    max_loss_pct: limit('The largest loss the person had decided to accept, as a positive number. "20" means a fall of 20 percent.'),
    declared_at: time(`${WHEN_DECLARED} ${TOO_LATE('valuation')}`)
  }).optional().describe(`Only if the person really set this limit. ${ONLY_REAL_RULES}`),
  ...about
})

export function fileHolding(input: z.infer<typeof HOLDING_INPUT>): Filing<'BAGHOLDER'> {
  const { purchase: bought, now, rule } = input
  const provenance = { type: input.evidence_type }
  const lot = { provenance, asset: input.asset, quantity: number(input.quantity), currency: input.currency }
  const evidence: EvidenceByDepartment['BAGHOLDER'] = [
    { id: 'purchase', kind: 'purchase', ...lot, cost: number(bought.cost), fees_included: number(bought.fees_included), purchased_at: bought.at }
  ]
  if (now) evidence.push({ id: 'now', kind: 'valuation', ...lot, value: number(now.value), observed_at: now.at })
  if (rule) evidence.push({ id: 'rule', kind: 'rule', provenance, rule: 'max_loss', threshold_pct: number(rule.max_loss_pct), declared_at: rule.declared_at })
  return { department: 'BAGHOLDER', evidence, paths: evidence.map(({ id }) => `/${id}`), shared: ['/asset', '/quantity', '/currency'], limit: 'max_loss_pct', whole: '' }
}

const quote = (price: string, at: string) => z.strictObject({ price: decimal(price), at: time(at) })

export const ENTRY_INPUT = z.strictObject({
  asset,
  currency,
  before: quote('Price of one unit some time before the entry. Above zero.', 'When it had that price. Before the entry.').optional().describe('Leave out if unknown and never guess it. A rule cannot be judged without it.'),
  entry: quote('Price of one unit when the person bought. Above zero.', 'When they bought.'),
  after: quote('Price of one unit some time after the entry. "0" is allowed.', 'When it had that price. After the entry.').optional().describe('Leave out if unknown and never guess it. A rule is still judged, and the verdict stays open.'),
  rule: z.strictObject({
    max_prior_rise_pct: limit('The largest earlier rise the person had decided to still buy after.'),
    declared_at: time(`When they really decided it, as they say it. ${TOO_LATE('entry')}`)
  }).optional().describe(`Only if the person really set this limit, even if it was after buying. ${ONLY_REAL_RULES}`),
  ...about
})

export function fileEntry(input: z.infer<typeof ENTRY_INPUT>): Filing<'EXITLIQUIDITY'> {
  const provenance = { type: input.evidence_type }
  const evidence: EvidenceByDepartment['EXITLIQUIDITY'] = []
  for (const point of ['before', 'entry', 'after'] as const) {
    const item = input[point]
    if (item) evidence.push({ id: point, kind: 'price', provenance, point, asset: input.asset, currency: input.currency, price: number(item.price), observed_at: item.at })
  }
  const { rule } = input
  if (rule) evidence.push({ id: 'rule', kind: 'rule', provenance, rule: 'max_prior_rise', threshold_pct: number(rule.max_prior_rise_pct), declared_at: rule.declared_at })
  return { department: 'EXITLIQUIDITY', evidence, paths: evidence.map(({ id }) => `/${id}`), shared: ['/asset', '/currency'], limit: 'max_prior_rise_pct', whole: '' }
}

export const STRESS_INPUT = z.strictObject({
  currency,
  at: time('The moment all positions were valued.'),
  positions: z.array(z.strictObject({
    asset: label('Name of the asset. Each asset appears once.'),
    value: decimal('What the whole position is worth. Not a price per unit.')
  })).min(1).max(100).describe('Everything in the portfolio, without leverage or debt.'),
  shocks: z.array(z.strictObject({
    asset: label('An asset from positions. Each asset has at most one shock.'),
    change_pct: decimal('Imagined price change, from -100 to 999999.9999 percent, with at most 4 decimal places. "-100" means it goes to zero.')
  })).max(100).describe('Imagined changes chosen by the user. Assets without a shock stay as they are. An empty list changes nothing.'),
  rule: z.strictObject({
    max_stress_loss_pct: limit('The largest loss the person had decided the portfolio may take in this test, as a positive number.'),
    declared_at: time('When they decided it.')
  }).optional().describe(`Only if the person really set this limit. Any time is accepted, because a portfolio has no purchase date to compare it with. ${ONLY_REAL_RULES}`),
  ...about
})

export function fileStress(input: z.infer<typeof STRESS_INPUT>): Filing<'PORTFOLIO_STRESS'> {
  const provenance = { type: input.evidence_type }
  const { positions, shocks, rule } = input
  const evidence: EvidenceByDepartment['PORTFOLIO_STRESS'] = [
    ...positions.map((item, index) => ({ id: `position-${index + 1}`, kind: 'position' as const, provenance, asset: item.asset, currency: input.currency, value: number(item.value), observed_at: input.at })),
    ...shocks.map((item, index) => ({ id: `shock-${index + 1}`, kind: 'shock' as const, provenance: { type: 'simulated' as const }, asset: item.asset, change_pct: number(item.change_pct) }))
  ]
  if (rule) evidence.push({ id: 'rule', kind: 'rule', provenance, rule: 'max_stress_loss', threshold_pct: number(rule.max_stress_loss_pct), declared_at: rule.declared_at })
  const paths = [...positions.map((_, index) => `/positions/${index}`), ...shocks.map((_, index) => `/shocks/${index}`), '/rule']
  return { department: 'PORTFOLIO_STRESS', evidence, paths, shared: ['/currency', '/at'], limit: 'max_stress_loss_pct', whole: '/positions' }
}
