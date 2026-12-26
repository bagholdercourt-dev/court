# @bagholdercourt/casefile

Read, check and write BAGHOLDERCOURT Case Files. Runs in a browser or in Node 22 and newer. It has no dependencies, makes no network calls and never turns text into code, so it works under a strict content security policy.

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

A valid file is not proof of who made it or that its evidence is true. Show imported files as unverified, and show labels as plain text.

MIT licence for the code. It does not cover the BAGHOLDER name, branding or character art.
