# @bagholdercourt/mcp

A local MCP server that puts trading decisions on trial. Give your assistant the numbers, get exact arithmetic and a Case File. It runs on your computer over standard input and output, in Node 22 or newer.

No network calls, account, wallet, price feed, AI provider or telemetry. The MCP library inside it contains tracing hooks. They do nothing here because nothing is connected to them.

## Set up

The package is not on npm yet. Install the packed file, then point your MCP client at it:

```json
{
  "mcpServers": {
    "court": { "command": "court-mcp", "args": ["--export-dir", "/path/to/your/cases"] }
  }
}
```

`--export-dir` is optional and the folder must exist. Without it the server writes nothing, and export_case returns the file as text for you to save.

## Tools

| Tool | What it does |
|---|---|
| `analyze_exit` | PAPERHANDS. What a sale earned, and what the same quantity was worth later |
| `analyze_holding` | BAGHOLDER. How far a holding is from its cost, and the rise needed to get back |
| `analyze_entry` | EXITLIQUIDITY. How far the price had moved before the entry, and what followed |
| `stress_test_portfolio` | PORTFOLIO_STRESS. What imagined price changes would leave of a portfolio |
| `export_case` | Saves or returns the Case File for a case from this session. Never replaces a file |
| `validate_case` | Checks the text of any Case File |

A guilty or acquitted verdict needs a rule that was declared in advance. Its limit is a percentage from 0 to 999999.9999. If a needed value is unknown, leave it out and the verdict is insufficient evidence. The server keeps the latest 100 cases in memory and forgets them when it stops.

Files you export contain the numbers you gave. Use an alias, not your legal name or wallet address.

MIT licence for the code. It does not cover the BAGHOLDER name, branding or character art. Outside code inside the package keeps its own licence, listed in THIRD-PARTY-NOTICES.txt.
