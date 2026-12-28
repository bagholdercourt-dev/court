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
export type RoundedFields = ("price_change" | "fees" | "net" | "total" | "mean" | "win_rate_pct" | "profit_factor" | "amount")[]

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
  id: "closed-trades"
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
  field: "wins.mean" | "losses.mean" | "profit_factor"
  reason: "no_wins" | "no_losses"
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

/** One result, worked out from the trades. */
export type Finding = PeriodFinding | ResultFinding | OutcomesFinding | HoldingTimeFinding | AssetsFinding | ExtremesFinding | DeclineFinding | DuplicatesFinding

/** What the analysis does not show. */
export type Limitations = (Text)[]

/** A report about closed trades. Amounts are decimal text and times are UTC. A valid report is well formed and its results follow from its trades. That does not prove who made it, that the trades are true, or that none is missing. */
export interface Investigation {
  schema: "bagholdercourt.investigation"
  schema_version: "1.0"
  report_id: ReportId
  generated_at: UtcTime
  producer: Producer
  subject: Subject
  provenance: Provenance
  methods: (Method)[]
  rounding: Rounding
  quote: Quote
  trades: (Trade)[]
  findings: (Finding)[]
  limitations: Limitations
}
