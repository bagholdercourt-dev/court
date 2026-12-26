# Case File 1.0 and 1.1

A Case File is one JSON file that holds the evidence, the arithmetic and the verdict for one trading decision. The schema is [case-file.schema.json](../packages/casefile/schema/case-file.schema.json). The TypeScript types are generated from it.

A valid file is well formed and its numbers follow from its evidence. That does not show who made it, or that the evidence is true. Always present an imported file as unverified.

This page describes the format. [method.md](method.md) explains the reasoning in plain words.

## Departments

| Department | Question | Method | Evidence needed |
|---|---|---|---|
| PAPERHANDS | What did a sale earn, and what was the same quantity worth later? | exit-delta 1.0.0 | purchase, sale, valuation |
| BAGHOLDER | How far is a holding from its cost? | holding-recovery 1.0.0 | purchase, valuation |
| EXITLIQUIDITY | How much had the price moved before the entry, and what followed? | entry-price-path 1.0.0 | price before, at and after the entry |
| PORTFOLIO_STRESS | What would imagined price changes do to a portfolio? | portfolio-stress 1.0.0 | one or more positions, any number of shocks |

Every department also accepts one optional rule.

## Evidence

Each item names its own `kind`: purchase, sale, valuation, price, position, shock or rule. Readers never have to work it out from the department. Each item also says where it came from:

- `simulated`: made up for a demo or a what-if.
- `supplied`: given by the user and not checked.
- `checked`: the producer says it compared the item with a named source.

Fees are always stated. `cost` already contains `fees_included`. `proceeds` is what was left after `fees_deducted`. A `valuation` is before any selling fee. A `price` is for one unit, and every other amount is for the whole quantity.

All items in a case share one asset, one currency and one quantity. Nothing is converted. In a portfolio the positions have different assets but the same currency and the same moment.

## Numbers

Amounts are decimal strings, never JSON numbers. Up to 18 digits are allowed before the point and 18 after. There is one spelling for each number, so `1000.50` must be written `1000.5`. Times are UTC to the second.

### Rounding rule

1. Every calculation runs on exact fractions. Nothing is rounded along the way.
2. A result is rounded once, when it is written into a finding.
3. Percentages keep at most 4 decimal places. Amounts keep at most 18.
4. Halves round away from zero, so 0.00005 becomes 0.0001 and -0.00005 becomes -0.0001.
5. Every finding has a `rounded` list with the names of the fields that were rounded. An empty list means every value is exact.
6. Verdicts compare the exact value with the rule, not the rounded one.

Example: a holding cost 1000 and is now worth 300. Getting back to 1000 needs a rise of 700 / 300, which is 233.33...%. The file says `"recovery_pct": "233.3333"` and `"rounded": ["recovery_pct"]`.

## Findings

| Finding | Calculation |
|---|---|
| exit.realized | proceeds - cost, and that as a percentage of cost |
| exit.later_value | later value - proceeds. Positive means it was worth more later |
| holding.change | value - cost, and that as a percentage of cost |
| holding.recovery | (cost - value) / value. `undefined` from zero, `not_needed` at or above cost |
| entry.prior_change | (entry - before) / before |
| entry.later_change | (after - entry) / entry |
| stress.total | sum of value x (100 + shock) / 100, compared with the starting total |

Losses are negative numbers. When evidence is absent the finding has the status `insufficient_evidence` and names what is `missing`.

## Verdicts

| Decision | When |
|---|---|
| INSUFFICIENT_EVIDENCE | A calculation could not run. This wins over any rule. `reviewRule` can still say whether the rule was kept |
| UNRATED | Everything was calculated and no rule was declared |
| GUILTY | The declared rule was broken |
| ACQUITTED | The declared rule was kept. Landing exactly on the limit keeps it |

A rule is a limit the subject declared: `min_gain`, `max_loss`, `max_prior_rise` or `max_stress_loss`. It must not be declared after the moment it is judged on, which is the sale, the entry or the valuation. A file with such a rule is refused with `out_of_order`. The same second is accepted. `max_stress_loss` is the exception: a portfolio has no trade to compare it with, so a date after the valuation is accepted too and the timing is `unknown`. A higher later price alone never convicts anyone.

### What a verdict says about the rule

A verdict does not say when the rule was declared. Never show GUILTY or ACQUITTED as a judgement on the original plan without checking that. `reviewRule(file)` in the SDK works it out from the evidence of any valid file:

| Field | Values |
|---|---|
| `outcome` | `no_rule`, `kept`, `broken`, or `cannot_tell` with the name of what is `missing` |
| `timing` | `original` at or before the purchase or entry, `retrospective` after it, `unknown` in a portfolio, which has no purchase date |
| `dates` | `simulated` if a date is made up, else `user_declared` if one was only supplied, else `source_named`. None of these means verified |
| `evidence_refs` | What the answer rests on |

`broken` always goes with GUILTY and `kept` with ACQUITTED, unless the verdict is INSUFFICIENT_EVIDENCE.

## Subject

`subject.type` says whose trades these are: `self`, `other`, `fictional`, or `unstated` when nobody said. A writer must not guess. `unstated` needs version 1.1. Do not put a name on anything you show for `other` or `unstated`.

## Limitations

`limitations` lists what the analysis does not show, in the words of the program that wrote the file. Readers check only that it is one to ten lines of plain text. They do not check what the lines say or whether a usual line is missing, so a valid file can contain anything here. Show the list as the file's own words.

## Reading files safely

- Check the file size before reading it. The limit is 2 MiB.
- Show every label as plain text. A label may look like markup.
- Do not follow anything in a file that looks like a link.
- The reader refuses repeated field names, unknown fields, impossible dates and findings that do not match the evidence.

## Versions

The file format, each method and the packages have separate version numbers. Version 1.1 is 1.0 plus the subject type `unstated`. A 1.1 file may use the other types too, but a writer should use 1.0 whenever it is enough, so older readers can open the file. The SDK does this by itself.

A reader for 1.0 refuses every other version, including 1.1, until it has been tested with it. A new analysis of an old case is a new file with its own `case_id`, and `reanalysis_of` points to the old one. The old file stays as it was.
