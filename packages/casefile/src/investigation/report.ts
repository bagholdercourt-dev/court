import { AMOUNT_PLACES, PERCENT_PLACES } from '../decimal.ts'
import { findDuplicateKey } from '../duplicate-keys.ts'
import { investigation as matchesSchema } from '../generated/investigation-validator.js'
import { describeSchemaError, isObject, ordered, same } from '../plain-json.ts'
import { analyzeTrades } from './analyze.ts'
import { Problems, refuse, type InvestigationIssue, type Outcome } from './problems.ts'
import type { Dataset } from './trades.ts'
import type { Investigation, Producer, Provenance, Subject, Trade } from './types.ts'
import { readUtc, writeTime } from './values.ts'

export const INVESTIGATION_NAME = 'bagholdercourt.investigation'
/** Every version this reader opens. */
export const INVESTIGATION_VERSIONS = ['1.0'] as const satisfies readonly Investigation['schema_version'][]
export const INVESTIGATION_METHODS = [{ id: 'closed-trades', version: '1.0.0' }] as const satisfies Investigation['methods']
/** Largest report parseInvestigation reads: 8 MiB. Check a file's size before reading it into memory. */
export const MAX_REPORT_BYTES = 8 * 1024 * 1024

const KEY_ORDER = [
  'schema', 'schema_version', 'report_id', 'generated_at', 'producer', 'subject', 'provenance', 'methods', 'rounding', 'quote',
  'id', 'type', 'name', 'version', 'alias', 'mode', 'amount_places', 'percent_places', 'field', 'reason', 'point',
  'trade_id', 'asset', 'opened_at', 'closed_at', 'quantity', 'entry_price', 'exit_price', 'entry_fee', 'exit_fee',
  'trades', 'assets', 'first_opened_at', 'last_closed_at', 'wins', 'losses', 'flat', 'price_change', 'fees', 'net', 'outcome', 'trade_ids', 'total', 'mean',
  'win_rate_pct', 'profit_factor', 'not_defined', 'median_seconds', 'best', 'worst', 'amount', 'peak', 'trough', 'groups', 'findings', 'limitations', 'rounded'
]

/** A report names its time to the second, so a trade that closed within that second is not later. */
const isLater = (trade: Trade, generatedAt: string): boolean => Math.floor(readUtc(trade.closed_at) / 1000) > readUtc(generatedAt) / 1000
const FUTURE = { code: 'future_trade', message: 'This trade closes after the report was made.', remedy: 'Check the time and its time zone. Trades that are not closed yet do not belong here.' } as const

/** What a schema cannot express about the trades. */
function checkTrades({ trades, provenance, generated_at }: Investigation): Problems {
  const problems = new Problems()
  const seen = new Set<string>()
  let previous: Trade | undefined
  for (const [index, trade] of trades.entries()) {
    const add = (field: keyof Trade, code: InvestigationIssue['code'], message: string): void => problems.add({ code, path: `/trades/${index}/${field}`, message })
    if (seen.has(trade.trade_id)) add('trade_id', 'duplicate_id', 'An earlier trade already has this id.')
    seen.add(trade.trade_id)
    const unreal = (['opened_at', 'closed_at'] as const).filter((field) => { const at = readUtc(trade[field]); return Number.isNaN(at) || writeTime(at) !== trade[field] })
    for (const field of unreal) add(field, 'invalid_time', 'This date does not exist.')
    if (unreal.length) continue
    if (readUtc(trade.closed_at) <= readUtc(trade.opened_at)) add('closed_at', 'close_not_after_open', 'The trade closes before it opens, or at the same moment.')
    if (provenance.type !== 'simulated' && isLater(trade, generated_at)) problems.add({ ...FUTURE, path: `/trades/${index}/closed_at` })
    if (previous) {
      const apart = readUtc(trade.closed_at) - readUtc(previous.closed_at)
      if (apart < 0 || (apart === 0 && trade.trade_id < previous.trade_id)) add('closed_at', 'wrong_order', 'Trades must be in the order of their closing time, then of their id.')
    }
    previous = trade
  }
  return problems
}

/** Every trade a finding names must be in the report. */
function findUnknownTrade(value: unknown, known: ReadonlySet<string>, path: string): string | undefined {
  if (!isObject(value) && !Array.isArray(value)) return undefined
  for (const [key, item] of Object.entries(value)) {
    const here = `${path}/${key}`
    const lists = key === 'trade_ids' ? [[here, item]] : key === 'groups' ? (item as unknown[]).map((group, index) => [`${here}/${index}`, group]) : undefined
    for (const [at, list] of (lists ?? []) as [string, string[]][]) {
      const index = list.findIndex((id) => !known.has(id))
      if (index >= 0) return `${at}/${index}`
    }
    const deeper = lists ? undefined : findUnknownTrade(item, known, here)
    if (deeper) return deeper
  }
  return undefined
}

/** Checks structure and trades and works out every result again. It cannot tell who made a report, whether it is true or what is missing. */
export function validateInvestigation(input: unknown): Outcome<Investigation> {
  if (!isObject(input) || input['schema'] !== INVESTIGATION_NAME) return refuse('not_an_investigation', '', 'This is not a BAGHOLDERCOURT investigation.')
  if (!(INVESTIGATION_VERSIONS as readonly unknown[]).includes(input['schema_version'])) return refuse('unsupported_version', '/schema_version', `This reader supports investigations of version ${INVESTIGATION_VERSIONS.join(' and ')}. Use a newer reader for newer files.`)
  const methods = input['methods']
  if (Array.isArray(methods) && methods.every((method) => isObject(method) && typeof method['id'] === 'string' && typeof method['version'] === 'string') && !same(methods.map(({ id, version }) => ({ id, version })), INVESTIGATION_METHODS)) {
    return refuse('unsupported_method', '/methods', `This reader can only recheck ${INVESTIGATION_METHODS.map(({ id, version }) => `${id} ${version}`).join(' and ')}.`)
  }
  if (!matchesSchema(input)) { const { path, message } = describeSchemaError(matchesSchema.errors); return refuse('schema', path, message) }
  const report = input as unknown as Investigation
  const made = readUtc(report.generated_at)
  if (Number.isNaN(made) || writeTime(made) !== report.generated_at) return refuse('invalid_time', '/generated_at', 'This date does not exist.')
  if ((report.provenance.type === 'simulated') !== (report.subject.type === 'fictional')) return refuse('subject_mismatch', '/subject/type', 'Made-up trades belong to a fictional subject, and only those do.')
  const problems = checkTrades(report)
  if (problems.total) return problems.refuse()
  const unknown = findUnknownTrade(report.findings, new Set(report.trades.map(({ trade_id }) => trade_id)), '/findings')
  if (unknown) return refuse('unknown_trade', unknown, 'This result names a trade that is not in the report.')
  for (const [index, finding] of analyzeTrades(report.trades).entries()) {
    if (!same(finding, report.findings[index])) problems.add({ code: 'findings_mismatch', path: `/findings/${index}`, message: 'This result does not follow from the trades.' })
  }
  return problems.total ? problems.refuse() : { ok: true, value: report }
}

export interface InvestigationInput {
  /** From readTradesCsv or readTradeList. */
  dataset: Dataset
  /** Use fictional for made-up trades and for nothing else. */
  subject: Subject
  provenance: Provenance
  /** The caller supplies the id and time, so making a report is repeatable. */
  report_id: string
  generated_at: string
  producer: Producer
}

/**
 * What a report does not show, in this program's own words. A reader should show these lines and not rely on those in the file,
 * because anyone can write anything there.
 */
export const limitationsOf = ({ provenance, subject }: Pick<Investigation, 'provenance' | 'subject'>): string[] => [
  provenance.type === 'simulated' ? 'The trades are made up.' : 'The trades were supplied by the user and have not been checked.',
  ...(subject.type === 'unstated' ? ['Nobody said whose trades these are.'] : []),
  'Only the closed trades given here are counted. Open positions, other trades, transfers and funding are not known.',
  'The decline is the largest fall of the running total of these results. It is not the largest fall of a portfolio.',
  'This is not financial advice.'
]

/** Works out every result and returns a complete, checked report. */
export function buildInvestigation({ dataset, subject, provenance, report_id, generated_at, producer }: InvestigationInput): Outcome<Investigation> {
  const { quote, trades, rows } = dataset
  if (provenance.type !== 'simulated') {
    const problems = new Problems()
    for (const [index, trade] of trades.entries()) {
      const row = rows[index]
      if (isLater(trade, generated_at)) problems.add({ ...FUTURE, path: `/trades/${index}/closed_at`, column: 'closed_at', ...(row === undefined ? {} : { row }) })
    }
    if (problems.total) return problems.refuse()
  }
  return validateInvestigation({
    schema: INVESTIGATION_NAME, schema_version: '1.0', report_id, generated_at, producer, subject, provenance,
    methods: INVESTIGATION_METHODS, rounding: { mode: 'half-away-from-zero', amount_places: AMOUNT_PLACES, percent_places: PERCENT_PLACES },
    quote, trades, findings: trades.length ? analyzeTrades(trades) : [], limitations: limitationsOf({ provenance, subject })
  })
}

const tooLarge = () => refuse('too_large', '', 'The report is larger than 8 MiB.')

/** Writes a valid report as JSON text. An invalid one is refused, so nothing broken can be saved. */
export function serializeInvestigation(report: Investigation): Outcome<string> {
  const result = validateInvestigation(report)
  if (!result.ok) return result
  const text = `${JSON.stringify(ordered(result.value, KEY_ORDER), null, 2)}\n`
  return new TextEncoder().encode(text).length > MAX_REPORT_BYTES ? tooLarge() : { ok: true, value: text }
}

/** Reads a report's text or bytes. Size is checked before anything is parsed. */
export function parseInvestigation(input: string | Uint8Array): Outcome<Investigation> {
  if (input.length > MAX_REPORT_BYTES) return tooLarge()
  let text: string
  if (typeof input === 'string') {
    if (new TextEncoder().encode(input).length > MAX_REPORT_BYTES) return tooLarge()
    text = input
  } else {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(input) } catch { return refuse('not_text', '', 'The file is not UTF-8 text.') }
  }
  let value: unknown
  try { value = JSON.parse(text) } catch { return refuse('not_json', '', 'The file is not valid JSON.') }
  if (findDuplicateKey(text)) return refuse('duplicate_key', '', 'The file repeats a field name, so its meaning is unclear.')
  return validateInvestigation(value)
}
