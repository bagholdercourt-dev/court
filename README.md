# BAGHOLDERCOURT court

Tools that put a trading decision on trial, on your own computer. You supply the numbers, the court does exact arithmetic, and you get a Case File you can keep, check and share. It can also show where the result of many closed trades came from.

No account, wallet, price feed, AI provider or telemetry. Nothing here uses the network when it runs. Your AI assistant is a separate program and may send what you type to its own provider.

| Folder | What it is |
|---|---|
| [packages/casefile](packages/casefile) | `@bagholdercourt/casefile`, the file format, checks and calculations |
| [packages/mcp](packages/mcp) | `@bagholdercourt/mcp`, the local MCP server with a tool for each department and one for closed trades |
| [docs/method.md](docs/method.md) | How the court decides, and what a verdict does not mean |
| [docs/examples.md](docs/examples.md) | Example conversations and files |
| [docs/case-file.md](docs/case-file.md) | The Case File contract, including the rounding rule |
| [docs/trade-reports.md](docs/trade-reports.md) | Closed trades from a CSV file: the columns, the calculations and the report |
| [docs/dependencies.md](docs/dependencies.md) | Licence of every dependency |
| [CHANGELOG.md](CHANGELOG.md) | What changed in each version |

To use the court with your AI assistant, start with [packages/mcp](packages/mcp/README.md).

On npm the packages are called `@bagholdercourt/casefile` and `@bagholdercourt/mcp`. If npm does not know a version, build it from this repository.

## Development

Needs Node 22.18 or newer.

```bash
npm ci
npm test
npm run pack
```

`npm run pack` writes the packed files to `artifacts/` and prints their SHA-256. The schema and fixture digests are in [packages/casefile/SHA256SUMS](packages/casefile/SHA256SUMS). The npm scope is set once in package.json, and `npm run scope -- @new-scope` changes it everywhere.

## Licence

The original software in this repository is under the [MIT licence](LICENSE). The licence does not cover the BAGHOLDER name, branding or character art, and there is no art in this repository. Outside code keeps its own licence.

This is entertainment and arithmetic, not financial advice.
