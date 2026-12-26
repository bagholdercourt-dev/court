# How the court decides

The court does arithmetic on the facts you give it and compares the result with a rule you declared yourself. It has no prices, opinions or forecasts of its own. The same facts always give the same findings and verdict.

## Four questions

| Department | Question | Compared with your rule |
|---|---|---|
| PAPERHANDS | What did a sale earn, and what was it worth later? | The gain of the sale, against the smallest gain you would sell for |
| BAGHOLDER | How far is a holding from its cost? | The loss so far, against the largest loss you would accept |
| EXITLIQUIDITY | How far had the price moved before you bought? | The rise before the purchase, against the largest rise you would still buy after |
| WORSTCASE (PORTFOLIO_STRESS in files) | What would imagined price changes do? | The loss in the test, against the largest loss you would accept |

The formulas and the rounding rule are in [case-file.md](case-file.md).

## The rule

Only a declared rule can be broken. A price that went up after you sold never convicts you.

**When it was declared matters.** Someone who is already down 60% can always declare that 70% is fine. So the court says when each rule was made:

| Timing | Meaning |
|---|---|
| Original | Declared at or before the purchase, to the second. Only this can show that you kept to your original plan |
| Retrospective | Declared after the purchase, but not after the sale or the valuation. It is still judged, and marked as declared later |
| Unknown | A portfolio has no purchase date, so nothing shows which came first |

What each tool does with a rule, by when it was declared:

| Tool | Original | Declared later, still judged | Too late, compared as hindsight |
|---|---|---|---|
| `analyze_exit` | Up to the purchase | After the purchase, up to the sale | After the sale |
| `analyze_holding` | Up to the purchase | After the purchase, up to the valuation | After the valuation |
| `analyze_entry` | Up to the purchase | Never | After the purchase |

The same second still counts as in time.

`stress_test_portfolio` always judges its rule. A portfolio has no purchase date, so the timing is unknown.

**Exactly on the limit** keeps the rule. The court compares exact values, not the rounded ones it shows. If a loss is shown as 33.3333% and the limit is 33.3333%, the exact loss can still be larger and break the rule. The answer then says so.

**Several buys.** The purchase time is the time of the first buy that belongs to the quantity. This is the strict choice. A rule made after buying began then never counts as the original plan.

**A rule made after the decision itself gets a comparison, not a ruling.** If you sold on Monday and made the rule on Tuesday, the rule did not exist yet. It could be neither kept nor broken. The MCP server says whether the sale would have met it, marks that as hindsight, and leaves the rule out of the case, its file and its verdict. The same goes for a rule made after a purchase it is about, or after the value a holding is judged by. A Case File never holds such a rule, and a file that does is refused. Portfolios are the exception, because they have no trade to compare the rule with.

**It is judged as soon as its own facts are there.** A rule about the gain of a sale needs the purchase and the sale. It does not need a later price. If that is missing, the answer says whether the rule was kept, and the verdict on the whole case stays "insufficient evidence".

| Rule about | Needs | Does not need |
|---|---|---|
| A sale | Purchase and sale | The later value |
| A holding | Purchase and current value | |
| A purchase after a rise | Price before, and price at the purchase | The price afterwards |
| A portfolio | Positions and imagined changes | |

## Who says so

The court cannot check a date or a price. It only says where each one comes from:

| Word | Meaning |
|---|---|
| Simulated | Made up for an example |
| Supplied by the user | You said so and nobody checked it. This is what the MCP server writes for real trades |
| Source named, `checked` in the file | Whoever made the file says they compared it with a source they name. This does not mean verified. You still have to trust them |

The timing of a rule is only as good as the weakest date behind it. Two dates count: that of the rule and that of the purchase. In a portfolio it is only that of the rule. If you supplied one date and the other has a source, the result says that the dates come from the user. This says nothing about where the amounts come from.

## Whose trades

A case can be about your own trades, someone else's, or made-up ones. If nobody said whose they are, the file says exactly that. The MCP server never fills this in by itself, and files should carry a nickname at most, never a legal name.

## Very fast trades

Times are in whole seconds. A sale in the same second as the purchase is refused, because the case could not show which came first. This is a known limit for now.

## What is missing stays missing

A value nobody gave is named as missing. It is never estimated, looked up or replaced with zero. That includes fees, because "no fees" is a fact you state.

## What a verdict does not mean

- Guilty means that a declared rule was broken. It does not mean that the trade was bad.
- Acquitted means that the rule was kept. It does not mean that the trade was good.
- Two prices say nothing about what happened between them.
- No price shows what another trader intended.
- Nothing here is financial advice.
