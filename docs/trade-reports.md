# Trade reports 1.0

A trade report shows where the result of many closed trades came from: prices, fees, assets, wins and losses. You bring the trades as a CSV file or a list. The report is one JSON file that holds the trades and the results, so it can be opened later without the CSV.

It is not a Case File. It has its own [schema](../packages/casefile/schema/investigation.schema.json), its own version and its own reader. A Case File is about one decision and can have a verdict. A trade report has no verdict.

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

The report has eight results, always in this order:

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

**Order.** Trades are sorted by their close, then by their id. Results are in the order of the table above. Text is compared by character code, so T10 comes before T2. A `rounded` list names its fields in this order: `price_change`, `fees`, `net`, `total`, `mean`, `win_rate_pct`, `profit_factor`, `amount`. Another order is refused. Only the order of the fields inside an object never matters.

### Rounding

The rule is the same as in [Case Files](case-file.md#rounding-rule). Everything is worked out exactly and rounded once, when it is written. Amounts keep at most 18 decimal places. Percentages and the profit factor keep at most 4. Halves round away from zero. Each result lists the fields that were rounded.

- A total comes from the exact results. Adding up rounded values can give a slightly different number.
- A very small gain can be shown as 0. `outcome` still says that it is a win.

The results of single trades are not in the file, because they follow from it. `tradeResult(trade)` in the SDK works them out.

## The file

| Field | Content |
|---|---|
| `schema`, `schema_version` | `bagholdercourt.investigation` and `1.0` |
| `report_id`, `generated_at`, `producer` | Name of the report, when it was made and by which program |
| `subject` | Whose trades these are: `self`, `other`, `fictional`, or `unstated` when nobody said. A nickname is optional |
| `provenance` | `simulated` for made-up trades, `supplied` for trades the user gave and nobody checked |
| `methods` | `closed-trades` 1.0.0 |
| `rounding`, `quote` | The rounding rule and the currency |
| `trades` | Every trade |
| `findings` | The eight results |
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
| Unknown or missing fields, and numbers that are not text | `schema` |
| Repeated field names | `duplicate_key` |

Someone who changes a trade and works out all results again gets a valid report. The reader cannot notice that.

Check the size before reading a file, show every name as plain text, and do not follow anything that looks like a link.

## Examples

All of them are made up. [manifest.json](../packages/casefile/fixtures/investigation/manifest.json) lists them with the error each broken file must give.

| File | Shows |
|---|---|
| [trades.csv](../packages/casefile/fixtures/investigation/trades.csv) | Eight trades as a CSV file |
| [eight-trades.json](../packages/casefile/fixtures/investigation/eight-trades.json) | The report for them. Prices brought 26 USD and fees took 16, so 10 are left |
| [fees-turn-a-gain-into-a-loss.json](../packages/casefile/fixtures/investigation/fees-turn-a-gain-into-a-loss.json) | A higher price and still a loss |
| [same-moment-and-same-trade.json](../packages/casefile/fixtures/investigation/same-moment-and-same-trade.json) | Trades that close at the same moment, and two that may be the same |
