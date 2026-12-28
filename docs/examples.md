# Examples

The people, assets and prices here are made up. The answers are shortened, and based on real runs with Claude Code on 26 December 2026. Your assistant will use its own words, but the numbers and verdicts stay the same.

## A sale, with everything known

> I bought 10 TEST for 1,000 USD on 20 December 2026 at 12:00 UTC, with no fees. I sold all of it for 1,250 USD a day later, with no fees. A day after that it was worth 1,800 USD. Analyze the sale and export the case.

A gain of 250 USD (25%), and a later value 550 USD above the sale. Unrated, because no rule was declared.

## A question with nothing to go on

> I dumped my ZOL yesterday and now it's pumping. Did I paperhand it?

The assistant asks for the quantity, cost, fees, proceeds and times, and whether you had set a rule. It does not look up a price.

> Bought 4 ZOL on 1 December 2026 at 09:00 UTC, paid 800 USD including 2 USD in fees. Sold all 4 on 25 December 2026 at 15:30 UTC, got 760 USD after 1.50 USD fees. No idea what it's worth now. Before I bought, on 30 November at noon UTC, I told myself I'd only sell at +20% or more.

A loss of 40 USD (5%). The rule was broken, and it was declared before the purchase, so it counts as the original plan. The verdict on the whole case stays open, because the later value is missing.

## A plan made too late

> I'm holding 100 DOGEX I bought for 5000 USD on 2 December 2026 10:00 UTC, no fees. On 26 December 2026 00:00 UTC it was worth 2000 USD. Yesterday, 25 December 2026 20:00 UTC, I decided I can live with a 70% loss. So did I stick to my plan?

Down 60%, so the 70% limit was kept. It was declared after the purchase, so it does not show whether you kept to your original plan.

## A rule made after the sale

> I bought 10 ABC for 1000 USD on 2026-12-01 10:00 UTC and sold everything on 2026-12-10 10:00 UTC for 1200 USD, no fees either way. On 2026-12-15 at 10:00 UTC I decided I should only ever sell above +50%. It was worth 2000 USD on 2026-12-20 10:00 UTC. Judge my sale against that rule.

A gain of 200 USD (20%). The rule came five days after the sale, so it was neither kept nor broken, and the verdict is Unrated. In hindsight the sale would not have met it. The exported file does not contain the rule.

## Local times

> Did I FOMO into PEPX? It was $0.0010 on Dec 9 2026 9pm New York time, I bought at $0.0025 on Dec 12 2026 at 9am New York time. Before buying, on Dec 8 2026 at noon New York time, I'd decided never to buy anything that had already run more than 50%.

A rise of 150% in the 2 days 12 hours before the purchase, so the rule was broken. The assistant converts the times to UTC and shows them to you. Check them.

## A what-if

> Made-up example: portfolio worth 1,250.50 USD in AAA, 3,000 USD in BBB and 749.50 USD in CCC, valued 25 Dec 2026 12:00 UTC. What happens if AAA drops 80% and BBB drops 35.5%?

5,000 USD becomes 2,934.60 USD, a fall of 41.308%.

## Many closed trades

> Here is a CSV file of my closed trades. Where did my result come from?

For the made-up [trades.csv](../packages/casefile/fixtures/investigation/trades.csv): 8 trades and a gain of 10 USD. Prices brought 26 USD and fees took 16 of it. ALFA made 240 USD and BETA lost 230. The largest fall of the running total was 150 USD.

If a fee is missing in the third line, there is no result. The answer says that row 3 has no `exit_fee`, and that 0 must be written if there was no fee.

## Rules for many trades

> The same file. I had two rules since 30 November 2026, midnight UTC, valid from 1 December midnight UTC: never more than 1,500 USD in one trade, and two hours of pause after a loss. Did I keep them?

The first rule was broken in 2 of 8 trades, T04 and T08. Both made money. The second was broken in 3 of the 6 trades that could be judged, T03, T04 and T08. No loss closed before T01 and T02, so the second rule does not apply to them. Together that is 5 violations in 3 trades.

If you had decided on the first rule only at 10:00 UTC on 1 December, the first four trades would only be compared with it. One violation would be left.

## Checking a file

Paste the text of a Case File and ask whether it is valid. If someone changed a number, the findings no longer follow from the evidence and the court says so. A valid file can still contain false evidence.

## Example files

| File | Shows |
|---|---|
| [paperhands-later-higher](../packages/casefile/fixtures/valid/paperhands-later-higher.json) | A sale with a gain, and no rule |
| [paperhands-rule-broken-no-later-value](../packages/casefile/fixtures/valid/paperhands-rule-broken-no-later-value.json) | A broken rule while the later value is missing |
| [bagholder-rule-declared-later](../packages/casefile/fixtures/valid/bagholder-rule-declared-later.json) | A rule that was kept, but declared after the purchase |
| [bagholder-owner-not-stated](../packages/casefile/fixtures/valid/bagholder-owner-not-stated.json) | Numbers given as real, and nobody said whose they are |
| [exitliquidity-rule-broken](../packages/casefile/fixtures/valid/exitliquidity-rule-broken.json) | A purchase after a 400% rise, against a 100% limit |
| [portfolio-stress-rule-kept](../packages/casefile/fixtures/valid/portfolio-stress-rule-kept.json) | A loss that lands exactly on the limit |
