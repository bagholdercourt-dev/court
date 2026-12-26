// Written by scripts/build.ts from schema/case-file.schema.json. Change the schema, not this file.

/** Unique name for one analysis. */
export type CaseId = string

/** Name of an evidence item inside its case. */
export type EvidenceId = string

/** Plain text. Show it as text and never as markup. Control, invisible and direction-changing characters are refused. */
export type Text = string

/** Short plain text, such as an alias or an asset name. */
export type Label = string

/** Currency or unit of account. Amounts in different currencies are never combined. */
export type Currency = string

/** UTC time to the second, such as 2026-12-25T12:00:00Z. */
export type UtcTime = string

/** Three-part version number. */
export type Version = string

/** Zero or more. Up to 18 digits before the point and 18 after. No sign, exponent, separator or trailing zero. */
export type Amount = string

/** An Amount greater than zero. */
export type PositiveAmount = string

/** A percentage given as evidence. Up to 6 digits before the point and 4 after. */
export type InputPercent = string

/** A calculated amount, negative for a loss. */
export type ResultAmount = string

/** A calculated percentage with at most 4 decimal places, negative for a fall. */
export type ResultPercent = string

/** Time between two observations. */
export type Seconds = number

/** Software that wrote the file. */
export interface Producer {
  name: Label
  version: Version
}

/** Whose decision is on trial. unstated means that nobody said whose trades these are, and needs version 1.1. Use an alias, not a legal name or wallet address. */
export interface Subject {
  type: "fictional" | "self" | "other" | "unstated"
  alias: Label
}

/** How calculated values were rounded. See docs/case-file.md. */
export interface Rounding {
  mode: "half-away-from-zero"
  percent_places: 4
  amount_places: 18
}

/** Made up for a demo or a what-if. */
export interface Simulated {
  type: "simulated"
}

/** Given by the user and not checked. */
export interface Supplied {
  type: "supplied"
}

/** The producer says it compared this item with a named source. Readers must still treat an imported file as unverified. */
export interface Checked {
  type: "checked"
  source: Text
  checked_at: UtcTime
}

/** Where an evidence item came from. */
export type Provenance = Simulated | Supplied | Checked

/** One completed purchase. cost is everything paid, with fees_included already inside it. */
export interface Purchase {
  id: EvidenceId
  kind: "purchase"
  provenance: Provenance
  asset: Label
  quantity: PositiveAmount
  currency: Currency
  cost: PositiveAmount
  fees_included: Amount
  purchased_at: UtcTime
}

/** One completed sale. proceeds is what was received after fees_deducted was taken off. */
export interface Sale {
  id: EvidenceId
  kind: "sale"
  provenance: Provenance
  asset: Label
  quantity: PositiveAmount
  currency: Currency
  proceeds: Amount
  fees_deducted: Amount
  sold_at: UtcTime
}

/** What the whole quantity was worth at one moment, before any selling fee. */
export interface Valuation {
  id: EvidenceId
  kind: "valuation"
  provenance: Provenance
  asset: Label
  quantity: PositiveAmount
  currency: Currency
  value: Amount
  observed_at: UtcTime
}

/** Price of one unit before, at or after the entry. */
export interface Price {
  id: EvidenceId
  kind: "price"
  provenance: Provenance
  point: "before" | "entry" | "after"
  asset: Label
  currency: Currency
  price: Amount
  observed_at: UtcTime
}

/** Value of one unleveraged holding in a portfolio snapshot. */
export interface Position {
  id: EvidenceId
  kind: "position"
  provenance: Provenance
  asset: Label
  currency: Currency
  value: Amount
  observed_at: UtcTime
}

/** An imagined price change for one asset. Always simulated. */
export interface Shock {
  id: EvidenceId
  kind: "shock"
  provenance: Simulated
  asset: Label
  change_pct: InputPercent
}

/** A limit the subject declared. declared_at says when, and that can be after the purchase. Without a rule there is no guilty or acquitted. */
export interface Rule {
  id: EvidenceId
  kind: "rule"
  provenance: Provenance
  rule: "min_gain" | "max_loss" | "max_prior_rise" | "max_stress_loss"
  threshold_pct: InputPercent
  declared_at: UtcTime
}

export type PaperhandsEvidence = (Purchase | Sale | Valuation | Rule)[]

export type BagholderEvidence = (Purchase | Valuation | Rule)[]

export type ExitLiquidityEvidence = (Price | Rule)[]

export type PortfolioStressEvidence = (Position | Shock | Rule)[]

export type EvidenceRefs = (EvidenceId)[]

/** A calculation that could not run because evidence is absent. */
export interface InsufficientFinding {
  rule_id: "exit.later_value" | "holding.change" | "holding.recovery" | "entry.prior_change" | "entry.later_change"
  status: "insufficient_evidence"
  evidence_refs: EvidenceRefs
  missing: "valuation" | "price.before" | "price.after"
}

/** proceeds minus cost. */
export interface ExitRealizedFinding {
  rule_id: "exit.realized"
  status: "computed"
  evidence_refs: EvidenceRefs
  currency: Currency
  profit: ResultAmount
  profit_pct: ResultPercent
  rounded: RoundedFields
}

/** Later value minus proceeds. Positive means the later value was higher. */
export interface ExitLaterValueFinding {
  rule_id: "exit.later_value"
  status: "computed"
  evidence_refs: EvidenceRefs
  currency: Currency
  difference: ResultAmount
  horizon_seconds: Seconds
  rounded: RoundedFields
}

/** Current value minus cost. */
export interface HoldingChangeFinding {
  rule_id: "holding.change"
  status: "computed"
  evidence_refs: EvidenceRefs
  currency: Currency
  change: ResultAmount
  change_pct: ResultPercent
  horizon_seconds: Seconds
  rounded: RoundedFields
}

/** Rise needed to get back to cost. recovery_pct is present only when outcome is required. From zero no finite rise is enough, so outcome is undefined. */
export interface HoldingRecoveryFinding {
  rule_id: "holding.recovery"
  status: "computed"
  evidence_refs: EvidenceRefs
  outcome: "required" | "not_needed" | "undefined"
  recovery_pct?: ResultPercent
  rounded: RoundedFields
}

/** Price change into the entry (entry.prior_change) or after it (entry.later_change). */
export interface EntryChangeFinding {
  rule_id: "entry.prior_change" | "entry.later_change"
  status: "computed"
  evidence_refs: EvidenceRefs
  change_pct: ResultPercent
  horizon_seconds: Seconds
  rounded: RoundedFields
}

/** Portfolio total before and after every shock is applied once. */
export interface StressTotalFinding {
  rule_id: "stress.total"
  status: "computed"
  evidence_refs: EvidenceRefs
  currency: Currency
  before: ResultAmount
  after: ResultAmount
  change: ResultAmount
  change_pct: ResultPercent
  rounded: RoundedFields
}

/** Fields of this finding whose exact value did not fit and was rounded. Empty means every value is exact. */
export type RoundedFields = ("profit_pct" | "change_pct" | "recovery_pct" | "after" | "change")[]

/** GUILTY means the declared rule was broken and ACQUITTED means it was kept. UNRATED means no rule was declared. INSUFFICIENT_EVIDENCE means a calculation could not run. evidence_refs names what the decision rests on. */
export interface Verdict {
  decision: "GUILTY" | "ACQUITTED" | "UNRATED" | "INSUFFICIENT_EVIDENCE"
  evidence_refs: EvidenceRefs
}

/** What the analysis does not show. */
export type Limitations = (Text)[]

export interface PaperhandsMethodology {
  id: "exit-delta"
  version: "1.0.0"
  rounding: Rounding
}

export interface BagholderMethodology {
  id: "holding-recovery"
  version: "1.0.0"
  rounding: Rounding
}

export interface ExitLiquidityMethodology {
  id: "entry-price-path"
  version: "1.0.0"
  rounding: Rounding
}

export interface PortfolioStressMethodology {
  id: "portfolio-stress"
  version: "1.0.0"
  rounding: Rounding
}

/** Was a completed sale early, and by how much? */
export interface PaperhandsCase {
  schema: "bagholdercourt.case"
  schema_version: "1.0" | "1.1"
  case_id: CaseId
  reanalysis_of?: CaseId
  generated_at: UtcTime
  producer: Producer
  subject: Subject
  department: "PAPERHANDS"
  methodology: PaperhandsMethodology
  evidence: PaperhandsEvidence
  findings: (ExitRealizedFinding | ExitLaterValueFinding | InsufficientFinding)[]
  verdict: Verdict
  limitations: Limitations
}

/** How far is a holding from what it cost? */
export interface BagholderCase {
  schema: "bagholdercourt.case"
  schema_version: "1.0" | "1.1"
  case_id: CaseId
  reanalysis_of?: CaseId
  generated_at: UtcTime
  producer: Producer
  subject: Subject
  department: "BAGHOLDER"
  methodology: BagholderMethodology
  evidence: BagholderEvidence
  findings: (HoldingChangeFinding | HoldingRecoveryFinding | InsufficientFinding)[]
  verdict: Verdict
  limitations: Limitations
}

/** How much had the price already moved before the entry, and what followed? */
export interface ExitLiquidityCase {
  schema: "bagholdercourt.case"
  schema_version: "1.0" | "1.1"
  case_id: CaseId
  reanalysis_of?: CaseId
  generated_at: UtcTime
  producer: Producer
  subject: Subject
  department: "EXITLIQUIDITY"
  methodology: ExitLiquidityMethodology
  evidence: ExitLiquidityEvidence
  findings: (EntryChangeFinding | InsufficientFinding)[]
  verdict: Verdict
  limitations: Limitations
}

/** What would imagined price falls do to a portfolio? */
export interface PortfolioStressCase {
  schema: "bagholdercourt.case"
  schema_version: "1.0" | "1.1"
  case_id: CaseId
  reanalysis_of?: CaseId
  generated_at: UtcTime
  producer: Producer
  subject: Subject
  department: "PORTFOLIO_STRESS"
  methodology: PortfolioStressMethodology
  evidence: PortfolioStressEvidence
  findings: (StressTotalFinding)[]
  verdict: Verdict
  limitations: Limitations
}

/** A Case File, version 1.0 or 1.1. Version 1.1 only adds the subject type unstated. Amounts are decimal strings, times are UTC, and every evidence item names its own kind. A valid file is well formed and its sums add up. That does not prove who made it or that the evidence is true. */
export type CaseFile = PaperhandsCase | BagholderCase | ExitLiquidityCase | PortfolioStressCase
