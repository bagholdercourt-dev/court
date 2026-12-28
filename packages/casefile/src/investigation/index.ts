export { ruleDetails, sizeDetails, type RuleDetail, type SizeDetail } from './behavior.ts'
export { readTradesCsv } from './csv.ts'
export type { InvestigationCode, InvestigationIssue, Outcome, Refused } from './problems.ts'
export {
  buildInvestigation, INVESTIGATION_METHODS, INVESTIGATION_NAME, INVESTIGATION_VERSIONS, limitationsOf, MAX_REPORT_BYTES, parseInvestigation, serializeInvestigation, validateInvestigation,
  type InvestigationInput
} from './report.ts'
export { MAX_COOLDOWN_SECONDS, MAX_RULES_BYTES, parseRules, readRules } from './rules.ts'
export { tradeResult, type TradeOutcome, type TradeResult } from './sums.ts'
export { MAX_INPUT_BYTES, MAX_TRADES, readTradeList, TRADE_COLUMNS, type Dataset, type TradeColumn } from './trades.ts'
export type * from './types.ts'
