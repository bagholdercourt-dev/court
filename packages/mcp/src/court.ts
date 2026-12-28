import { randomUUID } from 'node:crypto'
import { McpServer, type CallToolResult } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { buildCaseFile, MAX_FILE_BYTES, normalizeDecimal, parseCaseFile, reviewRule, serializeCaseFile, type CaseFile, type Issue, type Producer, type Rule, type RuleReview } from '../../casefile/src/index.ts'
import { reviewEvidence } from '../../casefile/src/rule.ts'
import { answer, duration, listed, refuse, text } from './answers.ts'
import { ENTRY_INPUT, EXIT_INPUT, fileEntry, fileExit, fileHolding, fileStress, HOLDING_INPUT, STRESS_INPUT, type Filing } from './departments.ts'
import { saveFile } from './export.ts'
import { BEHAVIOR_INPUT, checkReport, HISTORY_INPUT, isReport, MAX_REPORT_BYTES, ReportStore } from './history.ts'

export interface CourtOptions {
  version: string
  /** Folder chosen by the user at start. Without it, cases are returned as text and nothing is written. */
  exportFolder?: string
  now?: () => Date
  newId?: () => string
}

/** Cases kept in memory so they can be exported by id. They are gone when the server stops. */
const MAX_OPEN_CASES = 100

/** Points a problem at the field the caller filled in, not at its place in the evidence list. */
const toInput = (issues: Issue[], { paths, shared, limit, whole }: Filing): Issue[] => issues.map((item) => {
  if (item.path === '/evidence') return { ...item, path: whole }
  if (item.path === '/subject/alias') return { ...item, path: '/alias' }
  const match = /^\/evidence\/([0-9]+)(\/.*)?$/.exec(item.path)
  if (!match) return item
  const field = (match[2] ?? '').replace(/\/(purchased_at|sold_at|observed_at)$/, '/at').replace('/threshold_pct', `/${limit}`)
  return { ...item, path: shared.includes(field) ? field : `${paths[Number(match[1])] ?? ''}${field}` }
})

const PLAIN_TEXT = 'Use plain text without control, invisible or direction-changing characters.'
const AMOUNT = 'Use plain digits such as "1250.5", with no commas, signs or symbols, and at most 18 digits on each side of the point.'
const WHAT_TO_TYPE: Record<string, string> = {
  quantity: AMOUNT, cost: AMOUNT, fees_included: AMOUNT, proceeds: AMOUNT, fees_deducted: AMOUNT, value: AMOUNT, price: AMOUNT,
  at: 'Use UTC to the second, such as 2026-12-25T12:00:00Z. The year must be from 2000 to 2099.',
  currency: 'Use 2 to 12 capital letters or digits, starting with a letter, such as USD or USDC.',
  asset: PLAIN_TEXT, alias: PLAIN_TEXT,
  reanalysis_of: 'Use the case_id exactly as the older case shows it.'
}
WHAT_TO_TYPE['declared_at'] = WHAT_TO_TYPE['at']!

/** The contract only says that a text has the wrong format. The caller also needs to know the right one. */
const explain = (issues: Issue[], input: unknown): Issue[] => issues.map((item) => {
  if (item.code !== 'schema') return item
  const steps = item.path.split('/').slice(1)
  const field = steps.at(-1) ?? ''
  const given = steps.reduce<unknown>((value, step) => (value as Record<string, unknown> | undefined)?.[step], input)
  if ((field === 'quantity' || field === 'cost') && typeof given === 'string' && normalizeDecimal(given) === '0') return { ...item, message: 'This must be more than zero.' }
  const message = field.endsWith('_pct') ? 'Use plain digits such as "12.5", with no commas or percent sign, at most 6 digits before the point and 4 after.' : WHAT_TO_TYPE[field]
  return message ? { ...item, message } : item
})

const MISSING = { valuation: 'a later value and its time', 'price.before': 'a price from before the entry and its time', 'price.after': 'a price from after the entry and its time' } as const
const VERDICTS: Record<CaseFile['verdict']['decision'], string> = {
  GUILTY: 'Guilty. The declared rule was broken.',
  ACQUITTED: 'Acquitted. The declared rule was kept.',
  UNRATED: 'Unrated. No rule was declared, so there is nothing to judge against.',
  INSUFFICIENT_EVIDENCE: 'Insufficient evidence for a verdict on the whole case.'
}
const TIMING = {
  original: 'It was declared at or before the purchase, so it counts as the original plan.',
  retrospective: 'It was declared after the purchase. It is not the original plan, and this does not show whether the original plan was followed.',
  unknown: 'The case has no purchase date, so it does not show whether the rule came before the purchases.'
} as const
const DATES = {
  simulated: 'Its dates are made up.',
  user_declared: 'Its dates come from the user and were not checked.',
  source_named: 'The file names a source for its dates. That was not checked here.'
} as const

/** The word acquitted sounds like the plan was kept, so a verdict on a later rule says at once that it was not. */
function describeVerdict(file: CaseFile, review: RuleReview): string {
  const { decision } = file.verdict
  if (review.outcome === 'no_rule' || review.timing !== 'retrospective' || (decision !== 'GUILTY' && decision !== 'ACQUITTED')) return VERDICTS[decision]
  return `${decision === 'GUILTY' ? 'Guilty' : 'Acquitted'}, but only on a rule declared after the purchase. This is no answer to whether the original plan was followed.`
}

/**
 * A rule set after the sale, the purchase or the valuation it is about. It did not exist yet, so it was neither kept nor broken.
 * It gets this comparison in the answer. It is not in the case, its file or its verdict.
 */
export interface RuleSetAfterwards {
  outcome: 'would_meet' | 'would_not_meet' | 'cannot_tell'
  missing?: keyof typeof MISSING
  set_after: 'sale' | 'purchase' | 'valuation'
  limit: string
  limit_pct: string
  declared_at: string
  dates: keyof typeof DATES
  in_case_file: false
}

/** Undefined if the rule was set in time. The contract's own check decides that, so there is one definition of too late. */
function setAfterwards({ department, evidence, limit }: Filing, issues: Issue[]): RuleSetAfterwards | undefined {
  const index = evidence.findIndex((item) => item.kind === 'rule')
  const rule = evidence[index]
  if (rule?.kind !== 'rule' || !issues.some(({ code, path }) => code === 'out_of_order' && path === `/evidence/${index}/declared_at`)) return undefined
  const review = reviewEvidence(department, evidence)
  if (review.outcome === 'no_rule') return undefined
  return {
    outcome: ({ kept: 'would_meet', broken: 'would_not_meet', cannot_tell: 'cannot_tell' } as const)[review.outcome],
    ...(review.outcome === 'cannot_tell' ? { missing: review.missing } : {}),
    set_after: department === 'PAPERHANDS' ? 'sale' : department === 'EXITLIQUIDITY' ? 'purchase' : 'valuation',
    limit, limit_pct: rule.threshold_pct, declared_at: rule.declared_at, dates: review.dates, in_case_file: false
  }
}

const RULES: Record<Rule['rule'], (pct: string) => string> = {
  min_gain: (pct) => `sell only at a gain of at least ${pct}%`,
  max_loss: (pct) => `accept a loss of at most ${pct}%`,
  max_prior_rise: (pct) => `buy only after a rise of at most ${pct}%`,
  max_stress_loss: (pct) => `accept a loss of at most ${pct}% in this test`
}

/** A broken rule next to a percentage that equals its limit looks like a mistake, so the answer says that the shown number is rounded. */
function onlyRounded(file: CaseFile, rule: Rule['rule'], pct: string, result: string): string {
  const same = file.findings.some((finding) => {
    if (finding.status !== 'computed' || finding.rule_id === 'entry.later_change') return false
    const [field, shown] = 'profit_pct' in finding ? ['profit_pct', finding.profit_pct] as const : 'change_pct' in finding ? ['change_pct', finding.change_pct] as const : ['', ''] as const
    return (finding.rounded as string[]).includes(field) && (rule === 'max_loss' || rule === 'max_stress_loss' ? shown.replace('-', '') : shown) === pct
  })
  return same ? ` The percentage shown equals the limit only because it is rounded. The exact value decides, and it ${result} the rule.` : ''
}

function describeAfterwards({ outcome, missing, set_after, limit, limit_pct, dates }: RuleSetAfterwards, file: CaseFile): string {
  const rule = limit.replace('_pct', '') as Rule['rule']
  const subject = set_after === 'valuation' ? 'holding' : set_after
  const compared = outcome === 'cannot_tell' ? `The ${subject} cannot be compared with it without ${MISSING[missing!]}.` : `The ${subject} would${outcome === 'would_meet' ? '' : ' not'} have met it.${outcome === 'would_not_meet' ? onlyRounded(file, rule, limit_pct, 'does not meet') : ''}`
  return `Rule set after the ${set_after}, to ${RULES[rule](limit_pct)}: ${compared} This is hindsight and not a ruling. The rule did not exist yet, so it was neither kept nor broken. It is left out of the case, its file and its verdict. ${DATES[dates]}`
}

function describeRule(file: CaseFile, review: RuleReview): string[] {
  const rule = (file.evidence as readonly { kind: string }[]).find((item): item is Rule => item.kind === 'rule')
  if (review.outcome === 'no_rule' || !rule) return []
  const outcome = review.outcome === 'cannot_tell' ? `cannot be judged without ${MISSING[review.missing]}` : review.outcome
  return [`Declared rule: ${outcome}. The rule was to ${RULES[rule.rule](rule.threshold_pct)}.${outcome === 'broken' ? onlyRounded(file, rule.rule, rule.threshold_pct, 'breaks') : ''} ${TIMING[review.timing]} ${DATES[review.dates]}`]
}

/** A file from elsewhere can state any limitations, so those are introduced as its own words. */
function describe(file: CaseFile, review: RuleReview, fromElsewhere = false, afterwards?: RuleSetAfterwards): string {
  const lines = file.findings.map((finding) => {
    if (finding.status === 'insufficient_evidence') return `${finding.rule_id}: not calculated without ${MISSING[finding.missing]}`
    const { rule_id, status: _status, evidence_refs: _refs, rounded, ...values } = finding
    return `${rule_id}: ${Object.entries(values).map(([key, value]) => key === 'horizon_seconds' ? `measured over ${duration(value as number)}` : `${key} ${value}${(rounded as string[]).includes(key) ? ' (rounded)' : ''}`).join(', ')}`
  })
  return [
    `Case ${file.case_id}, ${file.department}`, ...lines, ...describeRule(file, review), ...(afterwards ? [describeAfterwards(afterwards, file)] : []),
    `Verdict: ${afterwards && file.verdict.decision === 'UNRATED' ? `Unrated. No rule was declared before the ${afterwards.set_after}, so there is nothing to judge against.` : describeVerdict(file, review)}`,
    ...(fromElsewhere ? ['In the file\'s own words, not checked:', ...file.limitations.map((line) => `> ${line}`)] : file.limitations)
  ].join('\n')
}

const INSTRUCTIONS = [
  'Exact arithmetic about past or made-up trades, on the user\'s own computer. It has no live prices.',
  'Pick one: analyze_exit for something already sold, analyze_holding for something still held, analyze_entry for how far a price had moved before a purchase, stress_test_portfolio for imagined price changes across holdings, analyze_trade_history for a list or CSV file of many closed trades, investigate_behavior for how those trades were made or whether they kept rules the user had.',
  'Use only what the user tells you. Ask for everything required that is missing in one message, and leave out optional values the user does not know. Never look up, estimate or invent a price, fee, date or rule.',
  'Turn local times into UTC and tell the user the UTC time you used. If the time zone is unclear, ask.',
  'Report the summary as returned. A rule declared after the purchase is not the original plan. If the user asks whether they kept to their plan and that is the only rule, start by saying that the case cannot show it. If the answer has rule_set_afterwards, start by saying that the rule came too late to be followed, then give the comparison as hindsight. Never call such a rule kept or broken, or the trade guilty or acquitted because of it. Never call a date or number verified. Add no motive, forecast or advice.',
  'Cases and reports are forgotten when the server stops. Offer export_case when the user may want to keep one.'
].join('\n')

export function createCourt({ version, exportFolder, now = () => new Date(), newId = () => `BHC-${randomUUID().toUpperCase()}` }: CourtOptions): McpServer {
  const producer: Producer = { name: 'court-mcp', version }
  const open = new Map<string, string>()
  const reports = new ReportStore()

  const present = (file: CaseFile, afterwards?: RuleSetAfterwards): CallToolResult => {
    const rule_review = reviewRule(file)
    return answer(describe(file, rule_review, false, afterwards), { ok: true, rule_review, ...(afterwards ? { rule_set_afterwards: afterwards } : {}), case_file: file })
  }

  const server = new McpServer({ name: 'court-mcp', title: 'BAGHOLDERCOURT', version }, {
    instructions: INSTRUCTIONS
  })

  const readOnly = { readOnlyHint: true, openWorldHint: false }

  function hear(filing: Filing, about: { evidence_type: 'supplied' | 'simulated'; whose_trades: 'self' | 'other' | 'unstated'; alias: string; reanalysis_of?: string | undefined }): CallToolResult {
    const build = (evidence: Filing['evidence']) => buildCaseFile({
      department: filing.department, evidence, producer, case_id: newId(), generated_at: `${now().toISOString().slice(0, 19)}Z`,
      subject: { type: about.evidence_type === 'simulated' ? 'fictional' : about.whose_trades, alias: about.alias },
      ...(about.reanalysis_of === undefined ? {} : { reanalysis_of: about.reanalysis_of })
    })
    const whole = build(filing.evidence)
    const afterwards = whole.ok ? undefined : setAfterwards(filing, whole.issues)
    const result = afterwards ? build(filing.evidence.filter(({ kind }) => kind !== 'rule') as Filing['evidence']) : whole
    if (!result.ok) return refuse('The evidence cannot be used. No case was made.', explain(toInput(result.issues, filing), about))
    const json = serializeCaseFile(result.value)
    if (!json.ok) return refuse('The case could not be written.', json.issues)
    if (open.size >= MAX_OPEN_CASES) open.delete(open.keys().next().value!)
    open.set(result.value.case_id, json.value)
    return present(result.value, afterwards)
  }

  server.registerTool('analyze_exit', {
    title: 'PAPERHANDS: analyze a sale',
    description: 'For something already sold: what the sale earned, whether a declared minimum gain was kept, and what the same quantity was worth later. The later value is optional and the rule is judged without it. A later rise alone is never a guilty verdict. Returns a Case File.',
    inputSchema: EXIT_INPUT, annotations: readOnly
  }, (input) => hear(fileExit(input), input))

  server.registerTool('analyze_holding', {
    title: 'BAGHOLDER: analyze a holding',
    description: 'For something still held: how far it is from its cost, the rise needed to get back, and whether a declared maximum loss was kept. The change is between two points and is not the largest fall along the way. Returns a Case File.',
    inputSchema: HOLDING_INPUT, annotations: readOnly
  }, (input) => hear(fileHolding(input), input))

  server.registerTool('analyze_entry', {
    title: 'EXITLIQUIDITY: analyze an entry',
    description: 'For the timing of a purchase: how far the price had moved before it, whether a declared limit on that rise was kept, and what the price did afterwards. Uses prices of one unit, not totals. It says nothing about what any other trader intended. Returns a Case File.',
    inputSchema: ENTRY_INPUT, annotations: readOnly
  }, (input) => hear(fileEntry(input), input))

  server.registerTool('stress_test_portfolio', {
    title: 'Stress test a portfolio',
    description: 'For what-if questions about several holdings: applies imagined price changes once and works out what would be left. The changes come from the user and are never a forecast. Leverage and debt are not supported. Returns a Case File.',
    inputSchema: STRESS_INPUT, annotations: readOnly
  }, (input) => hear(fileStress(input), input))

  server.registerTool('analyze_trade_history', {
    title: 'Analyze closed trades',
    description: 'For many trades that are already closed: how prices and fees make up the net result, wins and losses, results by asset, best and worst trades, and the largest fall of the running total. One row is one trade, bought once and sold once. Open positions, short sales, leverage, unmatched buys and sells and several currencies are not supported, so say so and do not rework them. If one row is wrong, there is no result at all. Returns a short answer. export_case saves the full report.',
    inputSchema: HISTORY_INPUT, annotations: readOnly
  }, (input) => reports.analyze(input, producer, now(), `BHI-${newId().replace(/^BHC-/, '')}`))

  server.registerTool('investigate_behavior', {
    title: 'Look at trading behavior and rules',
    description: 'For many closed trades: everything from analyze_trade_history, and also how long winners and losers were held, whether trades got larger after a loss, and which assets lost more than once. With rules, it says for each trade whether a limit on size or a pause after a loss was kept. A rule set after a trade is only compared and never counts as kept or broken. Without rules nothing is judged, so do not judge either. The results describe trades. Never conclude feelings, reasons or character from them, and never say that keeping a rule would have earned more.',
    inputSchema: BEHAVIOR_INPUT, annotations: readOnly
  }, (input) => reports.analyze(input, producer, now(), `BHI-${newId().replace(/^BHC-/, '')}`, true))

  server.registerTool('export_case', {
    title: 'Export a Case File',
    description: exportFolder
      ? 'Saves a case or a trade report from this session in the export folder the user chose, and returns the path. Never replaces a file. A trade report holds every trade, so tell the user before they share it.'
      : 'Returns the exact text of a case or a trade report from this session, for the user to save as a file. This server was started without an export folder, so it writes nothing, and a large trade report cannot be returned.',
    inputSchema: z.strictObject({ case_id: z.string().max(64).describe('case_id or report_id returned by one of the analysis tools.') }),
    annotations: { readOnlyHint: !exportFolder, destructiveHint: false, idempotentHint: !exportFolder, openWorldHint: false }
  }, ({ case_id }) => {
    if (reports.has(case_id)) return reports.export(case_id, exportFolder)
    const json = open.get(case_id)
    if (json === undefined) return refuse('There is no case with this id in this session. Analyze it again.')
    const file_name = `${case_id}.bhc.json`
    if (!exportFolder) return { content: [text(`Save the next block unchanged as ${file_name}.`), text(json)], structuredContent: { ok: true, saved: false, file_name, json, summary: `Nothing was saved. Give the user the text in json unchanged, to keep as ${file_name}.` } }
    const result = saveFile(exportFolder, file_name, json)
    if (!result.saved) return refuse(result.reason === 'exists' ? `${file_name} already exists and was not changed.` : `${file_name} could not be saved in the export folder.`)
    return answer(`Saved ${result.path}`, { ok: true, saved: true, file_name, path: result.path })
  })

  server.registerTool('validate_case', {
    title: 'Check a Case File',
    description: 'Checks the text of a Case File or a trade report: structure, evidence and arithmetic. A valid file can still contain false evidence, and nothing shows who made it.',
    inputSchema: z.strictObject({ json: z.string().max(MAX_REPORT_BYTES).check((context) => {
      if (context.value.length > MAX_FILE_BYTES && !isReport(context.value)) context.issues.push({ code: 'too_big', origin: 'string', maximum: MAX_FILE_BYTES, inclusive: true, input: context.value })
    }).describe('The whole text of the file.') }),
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
  }, ({ json }) => {
    if (isReport(json)) return checkReport(json)
    const result = parseCaseFile(json)
    if (!result.ok) return answer(listed('Not a valid Case File.', result.issues), { ok: true, valid: false, issues: result.issues })
    const { case_id, department, verdict } = result.value
    const rule_review = reviewRule(result.value)
    return answer(`Valid structure and arithmetic. Origin and evidence are not verified.\n${describe(result.value, rule_review, true)}`, { ok: true, valid: true, case_id, department, decision: verdict.decision, rule_review })
  })

  return server
}
