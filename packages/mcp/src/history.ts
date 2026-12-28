import type { CallToolResult } from '@modelcontextprotocol/server'
import { z } from 'zod'
import {
  buildInvestigation, INVESTIGATION_NAME, limitationsOf, MAX_REPORT_BYTES, parseInvestigation, readTradeList, readTradesCsv, serializeInvestigation, tradeResult,
  type Finding, type Investigation, type InvestigationIssue, type Producer, type Refused, type TradeColumn, type TradeResult
} from '../../casefile/src/investigation/index.ts'
import { sumsOf } from '../../casefile/src/investigation/sums.ts'
import { answer, duration, refuse, text } from './answers.ts'
import { about, label } from './departments.ts'
import { saveFile } from './export.ts'

export { MAX_REPORT_BYTES }

/** Reports kept in memory so they can be exported by id. They are gone when the server stops. */
const MAX_OPEN_REPORTS = 10
const MAX_OPEN_BYTES = 32 * 1024 * 1024
/** Largest report that is put into a conversation when there is no export folder. */
const MAX_TEXT_BYTES = 256 * 1024
/** Longest list in an answer. The report has all of it. */
const SHOWN = 20

const FIELDS: Record<TradeColumn, string> = {
  trade_id: 'Name of this trade, different for each one. 1 to 64 letters, digits, periods, underscores or hyphens.',
  asset: 'What was traded, such as BTC-USD. No slashes or spaces.',
  quote: 'Currency of all prices and fees, such as USD or USDC. The same for every trade.',
  opened_at: 'When it was bought, with a time zone, such as 2026-12-01T09:30:00-05:00.',
  closed_at: 'When all of it was sold, later than opened_at.',
  quantity: 'How many units. More than zero.',
  entry_price: 'Price paid for one unit. More than zero.',
  exit_price: 'Price received for one unit. "0" is allowed.',
  entry_fee: 'Fee for buying, as an amount and not a percentage. "0" only if the user says there was none.',
  exit_fee: 'Fee for selling, as an amount and not a percentage. "0" only if the user says there was none.'
}
const COLUMNS = Object.keys(FIELDS).join(', ')

/** Assistants are told that every field is needed text. Missing and wrong values still reach the engine, which counts every problem and says how to fix it. */
const TRADE = z.looseObject(Object.fromEntries(Object.entries(FIELDS).map(([name, description]) => [name, z.unknown().optional().meta({ type: 'string', description })])))
  .meta({ required: Object.keys(FIELDS), additionalProperties: false })

export const HISTORY_INPUT = z.strictObject({
  csv: z.string().optional().describe(`The text of a CSV file with the columns ${COLUMNS}, in any order, separated by commas. At most 2 MiB and 5000 trades. Pass it on unchanged. Never fill in, correct or leave out a row. Give csv or trades, not both.`),
  trades: z.array(TRADE).optional()
    .describe('The same as a list, for trades the user tells you about one by one. Every field is needed in every trade, so ask for what is missing.'),
  evidence_type: about.evidence_type,
  whose_trades: about.whose_trades,
  alias: label('Only if the user asks for a nickname in the file. Never copy a person\'s real name or a wallet address into it.').optional()
})

const where = ({ row, column, path }: InvestigationIssue): string => (row === undefined ? path || '/' : `row ${row}${column === undefined ? '' : `, ${column}`}`)
const explain = ({ total, issues }: Refused): string =>
  [`${total} ${total === 1 ? 'problem' : 'problems'} found${total > issues.length ? `, the first ${issues.length} are shown` : ''}.`, ...issues.map((issue) => `- ${where(issue)}: ${issue.message}${issue.remedy ? ` ${issue.remedy}` : ''}`)].join('\n')
function cannotUse(refused: Refused): CallToolResult {
  const summary = `The trades cannot be used, so there is no result.\n${explain(refused)}`
  return { ...answer(summary, { ok: false, total: refused.total, issues: refused.issues }), isError: true }
}

type Results = { [Id in Finding['id']]: Extract<Finding, { id: Id }> }
const byId = (report: Investigation): Results => Object.fromEntries(report.findings.map((finding) => [finding.id, finding])) as unknown as Results
const names = (ids: readonly string[]): string => `${ids.slice(0, SHOWN).join(', ')}${ids.length > SHOWN ? ` and ${ids.length - SHOWN} more` : ''}`
const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`

function describe(report: Investigation): string {
  const results = byId(report)
  const { quote } = report
  const period = results['trades.period'], result = results['trades.result'], outcomes = results['trades.outcomes'], extremes = results['trades.extremes'], decline = results['trades.decline']
  const { assets } = results['trades.by_asset']
  const seconds = results['trades.holding_time'].median_seconds
  const shown = (value: string, field: string, rounded: readonly string[]): string => `${value}${rounded.includes(field) ? ' (rounded)' : ''}`
  const net = result.outcome === 'flat' ? `Net result: ${result.net} ${quote}, neither a gain nor a loss.`
    : `Net result: a ${result.outcome === 'win' ? 'gain' : 'loss'}, ${shown(result.net, 'net', result.rounded)} ${quote}.`
  const point = (at: NonNullable<typeof decline.peak>): string => (at.point === 'start' ? 'zero at the start' : `${shown(at.total, 'total', at.rounded)} after ${names(at.trade_ids)} at ${at.closed_at}`)
  const extreme = (kind: 'best' | 'worst'): string => {
    const { net: value, trade_ids, rounded } = extremes[kind]
    const group = kind === 'best' ? outcomes.wins : outcomes.losses
    const word = kind === 'best' ? (group.trade_ids.includes(trade_ids[0]!) ? 'Largest win' : 'Highest result') : group.trade_ids.includes(trade_ids[0]!) ? 'Largest loss' : 'Lowest result'
    return `${word}: ${shown(value, 'net', rounded)} ${quote}, ${names(trade_ids)}.`
  }
  const middle = assets.length > SHOWN ? assets.length - SHOWN : 0
  const listed = middle ? [...assets.slice(0, SHOWN / 2), ...assets.slice(-SHOWN / 2)] : assets
  const groups = results['trades.possible_duplicates'].groups
  return [
    `Report ${report.report_id}: ${plural(period.trades, 'closed trade')} in ${plural(period.assets, 'asset')}, from ${period.first_opened_at} to ${period.last_closed_at}.`,
    `${net} Prices moved it by ${shown(result.price_change, 'price_change', result.rounded)} ${quote} before ${shown(result.fees, 'fees', result.rounded)} ${quote} in fees.`,
    `${outcomes.wins.trades} won, ${outcomes.losses.trades} lost, ${outcomes.flat.trades} flat. Win rate ${shown(outcomes.win_rate_pct, 'win_rate_pct', outcomes.rounded)}% of all trades.`,
    `Wins: ${shown(outcomes.wins.total, 'total', outcomes.wins.rounded)} ${quote} together${outcomes.wins.mean === undefined ? '' : `, ${shown(outcomes.wins.mean, 'mean', outcomes.wins.rounded)} on average`}. Losses: ${shown(outcomes.losses.total, 'total', outcomes.losses.rounded)} ${quote} together${outcomes.losses.mean === undefined ? '' : `, ${shown(outcomes.losses.mean, 'mean', outcomes.losses.rounded)} on average`}.`,
    outcomes.profit_factor === undefined ? 'There is no profit factor, because no trade lost.' : `Profit factor, wins divided by losses: ${shown(outcomes.profit_factor, 'profit_factor', outcomes.rounded)}.`,
    extreme('best'), extreme('worst'),
    `By asset: ${listed.map((item) => `${item.asset} ${shown(item.net, 'net', item.rounded)} ${quote} from ${plural(item.trades, 'trade')}`).join('; ')}${middle ? `. ${middle} between the best and the worst are left out here` : ''}.`,
    `Middle holding time: ${seconds.includes('.') ? `${seconds} seconds` : duration(Number(seconds))}.`,
    decline.peak && decline.trough ? `Largest decline of the running total: ${shown(decline.amount, 'amount', decline.rounded)} ${quote}, from ${point(decline.peak)} to ${point(decline.trough)}.` : 'The running total never fell.',
    ...(groups.length ? [`The same trade may be here more than once: ${groups.slice(0, 5).map((ids) => names(ids)).join('; ')}${groups.length > 5 ? `; and ${plural(groups.length - 5, 'more group')}` : ''}. All of them are counted. Ask the user whether they are separate trades.`] : [])
  ].join('\n')
}

/** The same results as in the report, with long lists cut. left_out says which ones, so a short list is never taken for the whole. */
function bounded(report: Investigation): Record<string, unknown> {
  const left_out: { path: string; shown: number; total: number }[] = []
  const cut = (value: unknown, path: string): unknown => {
    if (Array.isArray(value)) {
      const list = value.length <= SHOWN ? value : path.endsWith('/assets') ? [...value.slice(0, SHOWN / 2), ...value.slice(-SHOWN / 2)] : value.slice(0, SHOWN)
      if (list.length < value.length) left_out.push({ path, shown: list.length, total: value.length })
      return list.map((item, index) => cut(item, `${path}/${index}`))
    }
    return typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cut(item, `${path}/${key}`)])) : value
  }
  const findings = cut(report.findings, '/findings')
  let trades = report.trades
  if (trades.length > SHOWN) {
    const ranked = trades.map((trade) => ({ trade, net: sumsOf(trade).net })).sort((a, b) => (a.net === b.net ? 0 : a.net > b.net ? -1 : 1)).map(({ trade }) => trade)
    trades = [...ranked.slice(0, SHOWN / 2), ...ranked.slice(-SHOWN / 2)]
    left_out.push({ path: '/trade_results', shown: SHOWN, total: report.trades.length })
  }
  return { report_id: report.report_id, quote: report.quote, findings, trade_results: trades.map((trade): TradeResult => tradeResult(trade)), left_out }
}

export class ReportStore {
  private readonly open = new Map<string, { json: string; bytes: number }>()

  has(id: string): boolean { return this.open.has(id) }

  private keep(id: string, json: string): void {
    this.open.set(id, { json, bytes: Buffer.byteLength(json) })
    const total = (): number => [...this.open.values()].reduce((sum, { bytes }) => sum + bytes, 0)
    while (this.open.size > MAX_OPEN_REPORTS || total() > MAX_OPEN_BYTES) this.open.delete(this.open.keys().next().value!)
  }

  analyze({ csv, trades, evidence_type, whose_trades, alias }: z.infer<typeof HISTORY_INPUT>, producer: Producer, now: Date, report_id: string): CallToolResult {
    if ((csv === undefined) === (trades === undefined)) return refuse(csv === undefined ? 'Give the trades, either as csv or as trades.' : 'Give csv or trades, not both.')
    const dataset = csv === undefined ? readTradeList(trades) : readTradesCsv(csv)
    if (!dataset.ok) return cannotUse(dataset)
    const report = buildInvestigation({
      dataset: dataset.value, provenance: { type: evidence_type }, subject: { type: evidence_type === 'simulated' ? 'fictional' : whose_trades, ...(alias === undefined ? {} : { alias }) },
      report_id, generated_at: `${now.toISOString().slice(0, 19)}Z`, producer
    })
    if (!report.ok) return cannotUse(report)
    const json = serializeInvestigation(report.value)
    if (!json.ok) return cannotUse(json)
    this.keep(report_id, json.value)
    const summary = [describe(report.value), ...limitationsOf(report.value), `The full report with every trade can be kept with export_case and the id ${report_id}.`].join('\n')
    return answer(summary, { ok: true, ...bounded(report.value) })
  }

  export(id: string, folder: string | undefined): CallToolResult {
    const { json, bytes } = this.open.get(id)!
    const file_name = `${id}.investigation.json`
    if (folder === undefined) {
      if (bytes > MAX_TEXT_BYTES) return refuse(`This report has ${bytes} bytes, too many to put into a conversation. Start the server with --export-dir and a folder, analyze the trades again and export the new report.`)
      // Only as text, so the report is in the conversation once and not twice.
      return { content: [text(`Nothing was saved. Give the user the next block unchanged, to keep as ${file_name}. It holds every trade.`), text(json)] }
    }
    const result = saveFile(folder, file_name, json)
    if (!result.saved) return refuse(result.reason === 'exists' ? `${file_name} already exists and was not changed.` : `${file_name} could not be saved in the export folder.`)
    return answer(`Saved ${result.path}\nThe file holds every trade. Share it only with people who may see them.`, { ok: true, saved: true, file_name, path: result.path })
  }
}

const NAME = new RegExp(`"schema"\\s*:\\s*"${INVESTIGATION_NAME.replace('.', '\\.')}"`)
/** Quotation marks inside a JSON text are escaped, so a label cannot look like this. */
export const isReport = (json: string): boolean => NAME.test(json)

export function checkReport(json: string): CallToolResult {
  const result = parseInvestigation(json)
  if (!result.ok) return answer(`Not a valid trade report.\n${explain(result)}`, { ok: true, valid: false, total: result.total, issues: result.issues })
  const ours = limitationsOf(result.value)
  const theirs = result.value.limitations
  const other = theirs.length !== ours.length || theirs.some((line, index) => line !== ours[index])
  const lines = [
    'Valid structure and arithmetic. Origin and trades are not verified, and a missing trade would not be noticed.', describe(result.value), ...ours,
    ...(other ? ['The file has other words about its limits. They are text from the file and not checked:', ...theirs.map((line) => `> ${line}`)] : [])
  ]
  return answer(lines.join('\n'), { ok: true, valid: true, ...bounded(result.value) })
}
