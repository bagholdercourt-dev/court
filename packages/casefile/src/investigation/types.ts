// Written by scripts/build.ts from schema/investigation.schema.json. Change the schema, not this file.

/** Unique name for one report. */
export type ReportId = string

/** Name of a trade, unique in this report. Capital and small letters differ. */
export type TradeId = string

/** What was traded, as the user names it. It is not looked up anywhere. */
export type Asset = string

/** Currency or unit of every amount in the report. Nothing is converted. */
export type Quote = string

/** Plain text. Show it as text and never as markup. Control, invisible and direction-changing characters are refused. */
export type Text = string

/** Short plain text, such as an alias or an asset name. */
export type Label = string

/** Three-part version number. */
export type Version = string

/** UTC time to the second, such as 2026-12-25T12:00:00Z. */
export type UtcTime = string

/** UTC. A whole second has no fraction, any other time has three decimals. */
export type TradeTime = string

/** Zero or more. Up to 18 digits before the point and 18 after. No sign, exponent, separator or trailing zero. */
export type Amount = string

/** An Amount greater than zero. */
export type PositiveAmount = string

/** A result in the quote currency, with at most 18 decimals. It can have more digits than any amount that went in. Losses are negative. */
export type Total = string

/** A percentage from 0 to 100 with at most 4 decimals. */
export type Share = string

/** How many times one amount is another, with at most 4 decimals. */
export type Ratio = string

/** A length of time in seconds, with at most 4 decimals. It is always exact. */
export type Seconds = string

/** A number of trades or assets. */
export type Count = number

/** Trades in the order of the report. */
export type TradeIds = (TradeId)[]

/** Names of the fields next to this list that were rounded. An empty list means every value is exact. */
export type RoundedFields = ("price_change" | "fees" | "net" | "total" | "mean" | "win_rate_pct" | "profit_factor" | "amount" | "ratio" | "violation_rate_pct")[]

/** Software that wrote the file. */
export interface Producer {
  name: Label
  version: Version
}

/** Whose trades these are. unstated means that nobody said. The alias is optional. Use a nickname, not a legal name or wallet address. */
export interface Subject {
  type: "fictional" | "self" | "other" | "unstated"
  alias?: Label
}

/** Where the trades came from. simulated means made up. supplied means given by the user and not checked. */
export interface Provenance {
  type: "simulated" | "supplied"
}

/** A method and its version. A reader checks a report with the same version. */
export interface Method {
  id: "closed-trades" | "trade-behavior" | "rule-check"
  version: "1.0.0"
}

/** How results are written. Everything is compared before it is rounded. */
export interface Rounding {
  mode: "half-away-from-zero"
  amount_places: 18
  percent_places: 4
}

/** One closed trade, bought and sold once. Prices are for one unit. Fees are totals in the quote currency. */
export interface Trade {
  trade_id: TradeId
  asset: Asset
  opened_at: TradeTime
  closed_at: TradeTime
  quantity: PositiveAmount
  entry_price: PositiveAmount
  exit_price: Amount
  entry_fee: Amount
  exit_fee: Amount
}

/** Whether an exact net result is above zero, below zero or zero. It is right even where the result is shown as 0 because it was rounded. */
export type Outcome = "win" | "loss" | "flat"

/** What the report covers. Trades outside it are unknown. */
export interface PeriodFinding {
  id: "trades.period"
  trades: Count
  assets: Count
  first_opened_at: TradeTime
  last_closed_at: TradeTime
}

/** price_change is what the prices did before fees. net is price_change minus fees. */
export interface ResultFinding {
  id: "trades.result"
  price_change: Total
  fees: Total
  net: Total
  outcome: Outcome
  rounded: RoundedFields
}

/** Trades that won, or trades that lost. mean is left out when there is none. */
export interface Group {
  trades: Count
  trade_ids: TradeIds
  total: Total
  mean?: Total
  rounded: RoundedFields
}

/** Trades that ended exactly where they started, after fees. */
export interface FlatGroup {
  trades: Count
  trade_ids: TradeIds
}

/** A value that does not exist, and why. */
export interface NotDefined {
  field: "wins.mean" | "losses.mean" | "profit_factor" | "winners.median_seconds" | "losers.median_seconds" | "ratio" | "violation_rate_pct"
  reason: "no_wins" | "no_losses" | "nothing_judged"
}

/** A trade wins or loses by its exact net result, even if that is shown as 0. The win rate counts every trade, flat ones too. The profit factor is the total of the wins divided by the size of the total of the losses. */
export interface OutcomesFinding {
  id: "trades.outcomes"
  wins: Group
  losses: Group
  flat: FlatGroup
  win_rate_pct: Share
  profit_factor?: Ratio
  not_defined: (NotDefined)[]
  rounded: RoundedFields
}

/** The middle holding time. With an even number of trades it is halfway between the two in the middle. */
export interface HoldingTimeFinding {
  id: "trades.holding_time"
  median_seconds: Seconds
}

/** The trades in one asset. */
export interface AssetResult {
  asset: Asset
  trades: Count
  wins: Count
  losses: Count
  flat: Count
  price_change: Total
  fees: Total
  net: Total
  outcome: Outcome
  rounded: RoundedFields
}

/** Results by asset, the best net result first and then by name. */
export interface AssetsFinding {
  id: "trades.by_asset"
  assets: (AssetResult)[]
}

/** The trades that share one net result. */
export interface Extreme {
  net: Total
  trade_ids: TradeIds
  rounded: RoundedFields
}

/** The trades with the highest and the lowest net result. Equal results are all listed. */
export interface ExtremesFinding {
  id: "trades.extremes"
  best: Extreme
  worst: Extreme
}

/** Before the first close, at a total of zero. */
export interface StartPoint {
  point: "start"
  total: "0"
}

/** The running total after every trade that closed at this moment. */
export interface ClosePoint {
  point: "close"
  closed_at: TradeTime
  trade_ids: TradeIds
  total: Total
  rounded: RoundedFields
}

/** Where the largest decline began. */
export type Peak = StartPoint | ClosePoint

/** The largest fall of the running total of net results, from an earlier high. It starts at zero, and trades that close at the same moment count together. The first of equal highs and lows is given. Without a fall, amount is 0 and there is no peak or trough. It is not the largest fall of a portfolio. */
export interface DeclineFinding {
  id: "trades.decline"
  amount: Total
  peak?: Peak
  trough?: ClosePoint
  rounded: RoundedFields
}

/** Trades that are the same in everything but their id. They may be real, so all of them are counted. */
export interface DuplicatesFinding {
  id: "trades.possible_duplicates"
  groups: (TradeIds)[]
}

/** How long the winners or the losers were held. Their ids are in trades.outcomes. median_seconds is left out when there is none. */
export interface HeldGroup {
  trades: Count
  median_seconds?: Seconds
}

/** Middle holding times of winners and losers. ratio is that of the losers divided by that of the winners. Flat trades are only counted. */
export interface HoldingByOutcomeFinding {
  id: "behavior.holding_time"
  winners: HeldGroup
  losers: HeldGroup
  flat: Count
  ratio?: Ratio
  not_defined: (NotDefined)[]
  rounded: RoundedFields
}

/** A trade and the losing trade that closed last before it was opened. */
export interface Pair {
  trade_id: TradeId
  after: TradeId
}

/** In the order of the report. */
export type Pairs = (Pair)[]

/** Trades that are not compared, by reason. ambiguous means that a trade closed at the very moment of this entry, or that several closed last at one moment. */
export interface ExcludedTrades {
  no_earlier_close: TradeIds
  earlier_trade_not_a_loss: TradeIds
  ambiguous: TradeIds
}

/** Whether a trade was larger or smaller than the loss right before it, by quantity times entry price and without fees. It does not show why. */
export interface SizeAfterLossFinding {
  id: "behavior.size_after_loss"
  compared: Count
  larger: Pairs
  same: Pairs
  smaller: Pairs
  excluded: ExcludedTrades
}

/** An asset with at least two losing trades. Its net result can still be a gain. */
export interface RepeatLoss {
  asset: Asset
  trades: Count
  losses: Count
  net: Total
  outcome: Outcome
  rounded: RoundedFields
}

/** Assets with at least two losing trades, by name. All assets are in trades.by_asset. */
export interface RepeatLossesFinding {
  id: "behavior.repeat_losses"
  assets: (RepeatLoss)[]
}

/** Name of a rule, or the version of a set of rules, as the user gave it. */
export type RuleId = string

/** The most that may be spent on one trade: quantity times entry price, without fees. Exactly the limit is allowed. */
export interface EntryNotionalRule {
  id: RuleId
  type: "max_entry_notional"
  quote: Quote
  limit: PositiveAmount
  declared_at?: TradeTime
  effective_from?: TradeTime
}

/** The least time between the last losing close and the next entry, in any asset. Exactly this time is enough. A win in between does not end it. */
export interface CooldownRule {
  id: RuleId
  type: "cooldown_after_loss"
  seconds: number
  declared_at?: TradeTime
  effective_from?: TradeTime
}

/** One rule. Its dates are the user's own words. A date that nobody gave is left out. */
export type Rule = EntryNotionalRule | CooldownRule

/** The rules the trades are compared with, at most one of each type. They apply to every trade in the report. */
export interface RuleSet {
  scope: "submitted_book"
  version: RuleId
  rules: (Rule)[]
}

/** Every trade is in exactly one of these. Only pass and violation were judged. */
export interface RuleCounts {
  pass: Count
  violation: Count
  not_applicable: Count
  retrospective: Count
  insufficient_evidence: Count
}

/** Trades with the same answer. comparison is only there for RETROSPECTIVE. It says what the rule would have meant, had it existed, and never counts as a pass or violation. */
export interface RuleGroup {
  result: "PASS" | "VIOLATION" | "NOT_APPLICABLE" | "RETROSPECTIVE" | "INSUFFICIENT_EVIDENCE"
  comparison?: "would_meet" | "would_not_meet" | "cannot_tell"
  reason?: "before_effective" | "no_observed_loss" | "no_dates" | "no_declared_at" | "no_effective_from" | "loss_at_entry"
  trade_ids: TradeIds
}

/** One rule against every trade. violation_rate_pct is violations divided by violations and passes. It is left out when nothing was judged. */
export interface RuleCheckFinding {
  id: "rules.check"
  rule_id: RuleId
  counts: RuleCounts
  groups: (RuleGroup)[]
  violation_rate_pct?: Share
  not_defined: (NotDefined)[]
  rounded: RoundedFields
}

/** Violations of all rules together, and the trades they belong to. One trade can violate more than one rule. It is not a verdict on a person. */
export interface RuleSummaryFinding {
  id: "rules.summary"
  violations: number
  affected_trades: Count
  trade_ids: TradeIds
}

/** One result, worked out from the trades. */
export type Finding = PeriodFinding | ResultFinding | OutcomesFinding | HoldingTimeFinding | AssetsFinding | ExtremesFinding | DeclineFinding | DuplicatesFinding | HoldingByOutcomeFinding | SizeAfterLossFinding | RepeatLossesFinding | RuleCheckFinding | RuleSummaryFinding

/** What the analysis does not show. */
export type Limitations = (Text)[]

/** A report about closed trades. Version 1.1 adds behavior and rules, and a report without them is written as 1.0. Amounts are decimal text and times are UTC. A valid report is well formed and its results follow from its trades. That does not prove who made it, that the trades are true, or that none is missing. */
export interface Investigation {
  schema: "bagholdercourt.investigation"
  schema_version: "1.0" | "1.1"
  report_id: ReportId
  generated_at: UtcTime
  producer: Producer
  subject: Subject
  provenance: Provenance
  methods: (Method)[]
  rounding: Rounding
  quote: Quote
  rules?: RuleSet
  trades: (Trade)[]
  findings: (Finding)[]
  limitations: Limitations
}
