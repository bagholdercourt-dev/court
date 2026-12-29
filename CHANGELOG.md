# Changes

The versions released on npm are mcp 0.3.1 and 0.5.0, and casefile 0.2.0 and 0.4.0. Every other version named here only existed as a local build.

## mcp 0.5.0 and casefile 0.4.0

These versions also bring everything listed below under mcp 0.4.0 and casefile 0.3.0.

- **How were my trades made?** The new tool `investigate_behavior` takes the same trades. It shows how long winners and losers were held, whether trades got larger after a loss, and which assets lost more than once. It describes the trades and does not explain them.
- **Did I keep my rules?** Give a limit on the size of a trade, a pause after a loss, or both. Every trade is kept, broken, not applicable or not enough known. A rule declared after a trade began is only compared with it and is never counted.
- Without rules nothing is judged. An empty list of rules is refused.
- Trade reports 1.1 hold these results. A report without them is still written as 1.0, and this version opens both. casefile 0.2.0 opens neither, because it only knows Case Files.
- A trade report may have 10 MiB. In casefile 0.3.0 it was 8, but the longest reports with rules need more.
- New in casefile: `parseRules`, `readRules`, `ruleDetails` and `sizeDetails`.

Case Files, the departments and `analyze_trade_history` are unchanged.

## mcp 0.4.0 and casefile 0.3.0, never on npm

These changes came out with mcp 0.5.0 and casefile 0.4.0.

- **Where did my result come from?** The new tool `analyze_trade_history` takes a CSV file or a list of up to 5,000 closed trades. It shows how prices and fees make up the net result, wins and losses, the result of each asset, the best and worst trades and the largest fall of the running total.
- **All or nothing.** If one row is wrong, there is no result. The answer names the row, the column and what to do.
- **A trade report** holds the trades and every result, so it opens again without the CSV. The reader works everything out again and refuses a file that was changed. It is a new kind of file with its own version, described in [trade reports](docs/trade-reports.md).
- `export_case` and `validate_case` also work with trade reports.
- casefile has a second entry point, `investigation`, which works in a browser. The main entry point does not load it.

The four departments, Case Files 1.0 and 1.1, their methods and their verdicts are unchanged. Every other tool answers as before.

## mcp 0.3.1 and casefile 0.2.0

### What is new

- **A rule is judged by when it was declared.** Only a rule from at or before the purchase counts as the original plan. A rule declared later, up to the sale or the valuation, is still judged and marked as declared later.
- **A rule no longer waits for a later price.** A rule about a sale needs only the purchase and the sale. A rule about a purchase needs only the price before it and the price paid. The verdict on the whole case can still be open.
- **A rule made after the sale gets an answer.** It used to be refused. You now hear whether the sale would have met it, marked as hindsight. The rule is left out of the case, its file and its verdict. The same goes for a rule made after a purchase or a valuation it is about.
- **Several buys have one purchase time.** It is the time of the first buy, so a rule made after buying began never counts as the original plan.
- **The answer names the limit.** It says what the rule was. If the percentage shown equals the limit only because of rounding, it says that the exact value decides.
- **Nobody is assumed to be the trader.** Say whether the trades are yours or someone else's. If you do not say, the file states that nobody did.
- **Dates say where they come from.** The answer tells you when the date of a rule rests only on the user's word.
- **Clearer answers for assistants.** The summary is in both parts of every answer, the file is sent once instead of twice, and lengths of time are in words. Tool descriptions say when to use which tool.
- New guides: [how the court decides](docs/method.md) and [examples](docs/examples.md).

### For programs that use the packages

- `reviewRule(file)` is new in casefile. It works on every valid file, old ones too.
- Case File 1.1 adds one value, the subject type `unstated`. Only files that need it are written as 1.1. Every other file stays 1.0 and opens in older readers. This version reads both.
- [The contract](docs/case-file.md) now describes the order inside a file, which evidence may be missing, and every refusal. None of this is new behaviour.
- The methods, findings and verdicts are unchanged. Files from every earlier build open with the result they were given.
- `SCHEMA_VERSION` is now the list `SCHEMA_VERSIONS`.
- Analysis tools return `summary`, `rule_review` and `case_file`, and `rule_set_afterwards` when a rule came too late. That one is only in the answer, never in a file. casefile still refuses a file with such a rule. The text part no longer repeats the file. `export_case` returns the file's text only when it could not save it.
- Two standard notes in new files were reworded, so they also fit when the later price was lower. Older files keep their text.

| Department | Before | Now |
|---|---|---|
| PAPERHANDS | A higher later price does not show that selling was a bad decision when it was made. | What the price did after the sale does not show whether selling was a good decision when it was made. |
| EXITLIQUIDITY | Price changes do not show what any other trader intended. | Only the prices given here are compared. They do not show the moves in between, or what any other trader intended. |
