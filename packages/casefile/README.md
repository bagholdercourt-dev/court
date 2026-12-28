# @bagholdercourt/casefile

Read, check and write BAGHOLDERCOURT Case Files and trade reports. Runs in a browser or in Node 22 and newer. It has no dependencies, makes no network calls and never turns text into code, so it works under a strict content security policy.

```js
import { MAX_FILE_BYTES, parseCaseFile } from '@bagholdercourt/casefile'

if (file.size > MAX_FILE_BYTES) throw new Error('Too large')
const result = parseCaseFile(new Uint8Array(await file.arrayBuffer()))
if (result.ok) show(result.value)
else explain(result.issues) // [{ code, path, message }]
```

| Export | Purpose |
|---|---|
| `parseCaseFile(textOrBytes)` | Checks size, JSON, structure, evidence and arithmetic |
| `validateCaseFile(value)` | The same checks for a value that is already parsed |
| `serializeCaseFile(file)` | Writes a valid case. The same case always gives the same bytes |
| `buildCaseFile(input)` | Runs a department's method on evidence and returns a complete case |
| `reviewRule(file)` | Whether the declared rule was kept, whether it was declared before the purchase, and who says so |
| `normalizeDecimal(text)` | Turns `1000.50` into `1000.5`, the spelling a case uses |

`schema.json` and `fixtures/` ship with the package. `fixtures/manifest.json` lists every valid file and the error each invalid file must give. `SHA256SUMS` has the digests.

The reader opens Case File 1.0 and 1.1. `buildCaseFile` writes 1.0 unless the subject is `unstated`, which needs 1.1.

`GUILTY` and `ACQUITTED` do not say when the rule was declared. Use `reviewRule` before you say that anyone kept to a plan:

```js
const review = reviewRule(result.value)
// { outcome: 'kept', timing: 'retrospective', dates: 'user_declared', evidence_refs: [...] }
```

## Closed trades

A second entry point turns a CSV file of closed trades into a report, and opens such a report again without the CSV. The columns, calculations and limits are in [the guide](https://github.com/bagholdercourt-dev/court/blob/main/docs/trade-reports.md).

```js
import { buildInvestigation, MAX_INPUT_BYTES, readTradesCsv, serializeInvestigation } from '@bagholdercourt/casefile/investigation'

if (file.size > MAX_INPUT_BYTES) throw new Error('Too large')
const dataset = readTradesCsv(new Uint8Array(await file.arrayBuffer()))
if (!dataset.ok) explain(dataset.total, dataset.issues) // [{ code, path, message, remedy, row, column }]
else {
  const report = buildInvestigation({
    dataset: dataset.value,
    subject: { type: 'self' },
    provenance: { type: 'supplied' },
    report_id: `BHI-${crypto.randomUUID().toUpperCase()}`,
    generated_at: `${new Date().toISOString().slice(0, 19)}Z`,
    producer: { name: 'my-program', version: '1.0.0' }
  })
  if (report.ok) save(serializeInvestigation(report.value))
}
```

| Export | Purpose |
|---|---|
| `readTradesCsv(textOrBytes)`, `readTradeList(list)` | Read closed trades, all or nothing |
| `parseRules(textOrBytes, quote)`, `readRules(value, quote)` | Read the rules to compare the trades with, all or nothing |
| `buildInvestigation(input)` | Works out every result and returns a complete report. `behavior: true` adds the observations, `rules` also the rules |
| `parseInvestigation(textOrBytes)`, `validateInvestigation(value)` | Check a report and work out every result again |
| `serializeInvestigation(report)` | Writes a valid report. The same report always gives the same bytes |
| `ruleDetails(trades, rule)`, `sizeDetails(trades)` | The values behind each answer about a rule or about size after a loss |
| `limitationsOf(report)` | What a report does not show. Show these lines, because those in a file can say anything |
| `tradeResult(trade)` | Price change, fees, net result and return of one trade |

Its schema is `investigation.schema.json`, and `fixtures/investigation/manifest.json` lists its examples. The main entry point does not load any of this.

## What a valid file does not show

A valid file is not proof of who made it or that its evidence is true. Show imported files as unverified, and show labels as plain text.

MIT licence for the code. It does not cover the BAGHOLDER name, branding or character art.
