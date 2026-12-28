# Trade reports 1.0 and 1.1

A trade report shows where the result of many closed trades came from: prices, fees, assets, wins and losses. You bring the trades as a CSV file or a list. The report is one JSON file that holds the trades and the results, so it can be opened later without the CSV.

It is not a Case File. It has its own [schema](../packages/casefile/schema/investigation.schema.json), its own version and its own reader. A Case File is about one decision and can have a verdict. A trade report has no verdict. It can also describe how the trades were made and compare them with rules you had. That is version 1.1.

A valid report is well formed and its results follow from its trades. That does not show who made it, that the trades are true, or that none is missing. Always present an imported report as unverified.

## The trades

One row is one trade that was bought once and sold once, completely. Every column is needed, in any order:

```csv
trade_id,asset,quote,opened_at,closed_at,quantity,entry_price,exit_price,entry_fee,exit_fee
T01,ALFA,USD,2026-12-01T00:00:00Z,2026-12-01T00:30:00Z,10,100,110.2,1,1
T02,BETA,USD,2026-12-01T03:00:00Z,2026-12-01T04:30:00Z,10,100,94.2,1,1
```

| Column | Form |
|---|---|
| `trade_id` | 1 to 64 letters, digits, periods, underscores or hyphens, different for every trade |
| `asset` | The same, and a colon inside is allowed. Write BTC-USD and not BTC/USD |
| `quote` | The currency of all prices and fees, 2 to 12 capital letters or digits. The same in every row, because nothing is converted |
| `opened_at`, `closed_at` | Date, time and time zone, to the millisecond at most. The close is later than the opening |
| `quantity`, `entry_price` | Plain numbers above zero |
| `exit_price`, `entry_fee`, `exit_fee` | Plain numbers, zero is allowed. Fees are amounts in the quote currency, not percentages |

Numbers have at most 18 digits before the point and 18 after. No signs, spaces, thousands separators or exponents. The file is UTF-8, separated by commas, with at most 5,000 trades and 2 MiB. A list of trades has the same fields as text, and is measured as if it were written as CSV, so the same trades have the same limit.

**All or nothing.** If one row is wrong, there is no result. You get the number of problems and the first 20 of them, each with its row, its column and what to do. An empty fee is a problem and not a zero, because "no fee" is a fact you state.

**Not supported:** open positions, part sales, orders that still have to be matched, short sales, leverage, funding, transfers, taxes and several currencies. If your exchange gives you separate buys and sells, you first have to turn them into closed trades.

## The results

For each trade:

| Value | Calculation |
|---|---|
| Price change | quantity x (exit price - entry price) |
| Fees | entry fee + exit fee |
| Net result | price change - fees |
| Return | net result / (quantity x entry price + entry fee), as a percentage |

A trade is a win if its exact net result is above zero, a loss if it is below zero, and flat if it is zero. So a trade that gained on the price can still be a loss after fees.

Every report has these eight results, always in this order:

| Result | What it holds |
|---|---|
| `trades.period` | Number of trades and assets, first opening and last close |
| `trades.result` | Price change, fees and net result of all trades together |
| `trades.outcomes` | Wins, losses and flat trades with their ids. Totals and averages of wins and losses. Win rate, which is wins divided by all trades, flat ones too. Profit factor, which is the total of the wins divided by that of the losses without its sign |
| `trades.holding_time` | The median time between opening and close, in seconds |
| `trades.by_asset` | The same sums for each asset, best net result first, then by name |
| `trades.extremes` | The highest and the lowest net result, with every trade that has it |
| `trades.decline` | The largest fall of the running total of net results |
| `trades.possible_duplicates` | Trades that are the same except for their id. All of them are counted. It is only a hint |

**What cannot be worked out is left out.** Without a loss there is no profit factor and no average loss. The field is missing and `not_defined` gives the reason. It is never shown as zero or infinite.

**The running total** starts at zero and changes when a trade closes. Trades that close at the same moment count together, because nothing shows which came first. If several falls are equally large, the earliest is shown. The peak and the trough name their time and trades, or the start. This is not the largest fall of a portfolio, because open positions and deposits are not known.

**Order.** Trades are sorted by their close, then by their id. Results are in the order of the table above. Text is compared by character code, so T10 comes before T2. A `rounded` list names its fields in this order: `price_change`, `fees`, `net`, `total`, `mean`, `win_rate_pct`, `profit_factor`, `amount`, `ratio`, `violation_rate_pct`. A `not_defined` list names its fields in this order: `wins.mean`, `losses.mean`, `profit_factor` in `trades.outcomes`, and `winners.median_seconds`, `losers.median_seconds`, `ratio` in `behavior.holding_time`. Another order is refused. Only the order of the fields inside an object never matters.

## Behavior

Version 1.1 adds three observations after the eight results, in the order of this table. They describe the trades and nothing else. They do not show why you made a trade, and with a few trades they show little.

| Result | What it holds |
|---|---|
| `behavior.holding_time` | The median holding time of winners and of losers, and how many times as long losers were held. Flat trades are only counted |
| `behavior.size_after_loss` | For each trade that began right after a loss: whether it was larger, the same or smaller. Size is quantity x entry price, without fees |
| `behavior.repeat_losses` | Assets with at least two losing trades, by name. Such an asset can still have made money overall |

"Right after a loss" means that the last trade closed before this entry, in any asset, lost. Every other trade is listed with the reason why it is not compared:

| Reason | Meaning |
|---|---|
| `no_earlier_close` | Nothing in this file closed before |
| `earlier_trade_not_a_loss` | The last trade closed before did not lose |
| `ambiguous` | A trade closed at the very moment of this entry, or several closed last at one moment. Nothing shows the order, so it is not guessed |

## Rules

You can add rules you had for these trades, at most one of each type. [rules.json](../packages/casefile/fixtures/investigation/rules.json) is an example.

| Type | Values | Kept when |
|---|---|---|
| `max_entry_notional` | `quote`, `limit` as text | Quantity x entry price, without fees, is at most the limit |
| `cooldown_after_loss` | `seconds`, a whole number from 1 to 31536000 | At least this time lies between the last losing close and the entry, in any asset. A win in between does not end it |

Each rule has an `id` and two dates. `declared_at` is when you decided on it, and `effective_from` is from when it applied. Leave a date out if you do not know it. An empty date is an error. The `scope` is always `submitted_book`, which means that the rules apply to every trade in the file. `version` is your own name for this set of rules.

For each trade the first line that fits decides:

| Case | Answer |
|---|---|
| The trade began before `effective_from` | `NOT_APPLICABLE`, `before_effective` |
| One of the dates is missing | `INSUFFICIENT_EVIDENCE`, `no_dates`, `no_declared_at` or `no_effective_from` |
| The rule was declared after the trade began | `RETROSPECTIVE`, with `would_meet`, `would_not_meet` or `cannot_tell` beside it |
| Cooldown, and a loss closed at the very moment of the entry | `INSUFFICIENT_EVIDENCE`, `loss_at_entry` |
| Cooldown, and no loss closed before in this file | `NOT_APPLICABLE`, `no_observed_loss` |
| The rule was kept | `PASS` |
| The rule was broken | `VIOLATION` |

- The same moment counts as in time, for both dates. Exactly the limit is allowed. Exact values are compared, not the rounded ones.
- The violation rate is violations / (violations + passes). Nothing else is counted in it. If nothing could be judged, there is no rate.
- A cooldown also looks at losses from before the rule was declared, as long as the rule was there when the trade began.
- No observed loss only means that there is none in this file.
- One trade can break two rules. `rules.summary` counts the violations and names the trades they belong to.
- A trade can break a rule and win, or keep it and lose. Nothing here shows what you would have earned with other trades.
- The dates are your own word. Nobody checked them.

**No rules is not the same as an empty list.** Without rules, nothing is judged. A file with an empty list is refused, because it does not say whether something is missing. So are an unknown type, two rules of one type, a limit of zero and another currency.

The results are `rules.check` for each rule, in the order of your rules, and then `rules.summary`.

**Order of the groups.** Each `rules.check` puts trades with the same answer into one group. The groups are in this order, and a group without trades is left out. A report with another order is refused.

| | `result` | `comparison` | `reason` |
|---|---|---|---|
| 1 | `PASS` | | |
| 2 | `VIOLATION` | | |
| 3 | `NOT_APPLICABLE` | | `before_effective` |
| 4 | `NOT_APPLICABLE` | | `no_observed_loss` |
| 5 | `RETROSPECTIVE` | `would_meet` | |
| 6 | `RETROSPECTIVE` | `would_not_meet` | |
| 7 | `RETROSPECTIVE` | `cannot_tell` | `no_observed_loss` |
| 8 | `RETROSPECTIVE` | `cannot_tell` | `loss_at_entry` |
| 9 | `INSUFFICIENT_EVIDENCE` | | `no_dates` |
| 10 | `INSUFFICIENT_EVIDENCE` | | `no_declared_at` |
| 11 | `INSUFFICIENT_EVIDENCE` | | `no_effective_from` |
| 12 | `INSUFFICIENT_EVIDENCE` | | `loss_at_entry` |

An empty cell means that the field is not there. Inside a group the trades are in the order of the report.

`ruleDetails(trades, rule)` and `sizeDetails(trades)` in the SDK give the values behind each answer.

## Rounding

The rule is the same as in [Case Files](case-file.md#rounding-rule). Everything is worked out exactly and rounded once, when it is written. Amounts keep at most 18 decimal places. Percentages, the profit factor and the ratio of holding times keep at most 4. Halves round away from zero. Each result lists the fields that were rounded.

- A total comes from the exact results. Adding up rounded values can give a slightly different number.
- A very small gain can be shown as 0. `outcome` still says that it is a win.

The results of single trades are not in the file, because they follow from it. `tradeResult(trade)` in the SDK works them out.

## The file

| Field | Content |
|---|---|
| `schema`, `schema_version` | `bagholdercourt.investigation`, and `1.0` or `1.1` |
| `report_id`, `generated_at`, `producer` | Name of the report, when it was made and by which program |
| `subject` | Whose trades these are: `self`, `other`, `fictional`, or `unstated` when nobody said. A nickname is optional |
| `provenance` | `simulated` for made-up trades, `supplied` for trades the user gave and nobody checked |
| `methods` | `closed-trades` 1.0.0. In version 1.1 also `trade-behavior` 1.0.0, and `rule-check` 1.0.0 if there are rules |
| `rounding`, `quote` | The rounding rule and the currency |
| `rules` | The rules, only if there are any |
| `trades` | Every trade |
| `findings` | The results |
| `limitations` | What the report does not show, in the words of the program that wrote it. Readers do not check these lines, so anything can stand there. `limitationsOf(report)` in the SDK gives the lines to show for any report. If those in the file differ, show them only as text from the file |

The usual file name is the report id with `.investigation.json`. A report has at most 10 MiB. The largest one that the input limits allowed in our tests has 9.2 MB.

**A report holds every trade you gave.** Share it only with people who may see them.

## Opening a report

The reader works out every result again and refuses the file if anything differs. These are refused too:

| What | Code |
|---|---|
| A result that does not follow from the trades | `findings_mismatch` |
| A result that names a trade which is not in the report | `unknown_trade` |
| Two trades with the same id | `duplicate_id` |
| Trades in another order | `wrong_order` |
| A supplied trade that closes after the report was made | `future_trade` |
| Made-up trades that are called someone's own, or the other way round | `subject_mismatch` |
| A version or method this reader does not know | `unsupported_version`, `unsupported_method` |
| Two rules of one type, or a rule in another currency | `duplicate_rule_type`, `mixed_quote` |
| A rule for supplied trades that was declared after the report was made | `future_evidence` |
| Unknown or missing fields, and amounts that are not text | `schema` |
| Repeated field names | `duplicate_key` |

A reader for version 1.0 refuses a 1.1 report with `unsupported_version`. A report without behavior and rules is still written as 1.0, so older readers can open it.

Someone who changes a trade and works out all results again gets a valid report. The reader cannot notice that.

Check the size before reading a file, show every name as plain text, and do not follow anything that looks like a link.

## Examples

All of them are made up. [manifest.json](../packages/casefile/fixtures/investigation/manifest.json) lists them with the error each broken file must give.

| File | Shows |
|---|---|
| [trades.csv](../packages/casefile/fixtures/investigation/trades.csv) | Eight trades as a CSV file |
| [eight-trades.json](../packages/casefile/fixtures/investigation/eight-trades.json) | The report for them. Prices brought 26 USD and fees took 16, so 10 are left |
| [eight-trades-behavior.json](../packages/casefile/fixtures/investigation/eight-trades-behavior.json) | The same trades with the three observations |
| [eight-trades-rules.json](../packages/casefile/fixtures/investigation/eight-trades-rules.json) | The same trades and two rules. Five violations in three trades, two of which won |
| [eight-trades-rule-declared-later.json](../packages/casefile/fixtures/investigation/eight-trades-rule-declared-later.json) | A rule that came too late for the first four trades |
| [fees-turn-a-gain-into-a-loss.json](../packages/casefile/fixtures/investigation/fees-turn-a-gain-into-a-loss.json) | A higher price and still a loss |
| [same-moment-and-same-trade.json](../packages/casefile/fixtures/investigation/same-moment-and-same-trade.json) | Trades that close at the same moment, and two that may be the same |
