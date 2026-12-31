# BAGHOLDERCOURT MCP

Let your AI assistant investigate your trades. This is a free, local MCP server. Ask about a sale, a list of closed trades or a rule you set yourself. The server does the arithmetic, and your assistant explains the result. You can save the result as a Case File or a trade report and check it again later.

MCP stands for Model Context Protocol, a common way to give an AI assistant extra tools.

**[Set it up](packages/mcp/README.md)** · [Examples](docs/examples.md) · [npm](https://www.npmjs.com/package/@bagholdercourt/mcp) · [bagholdercourt.com](https://bagholdercourt.com/mcp/)

No account, wallet, price feed, AI provider or telemetry. Nothing here uses the network when it runs. Your AI assistant is a separate program and may send what you type to its own provider.

| Folder | What it is |
|---|---|
| [packages/casefile](packages/casefile) | `@bagholdercourt/casefile`, the file format, checks and calculations |
| [packages/mcp](packages/mcp) | `@bagholdercourt/mcp`, the local MCP server with a tool for each department and two for closed trades |
| [docs/method.md](docs/method.md) | How the court decides, and what a verdict does not mean |
| [docs/examples.md](docs/examples.md) | Example conversations and files |
| [docs/case-file.md](docs/case-file.md) | The Case File contract, including the rounding rule |
| [docs/trade-reports.md](docs/trade-reports.md) | Closed trades from a CSV file: the columns, the calculations and the report |
| [docs/dependencies.md](docs/dependencies.md) | Licence of every dependency |
| [CHANGELOG.md](CHANGELOG.md) | What changed in each version |

To use the court with your AI assistant, start with [packages/mcp](packages/mcp/README.md).

On npm the packages are called `@bagholdercourt/casefile` and `@bagholdercourt/mcp`.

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
