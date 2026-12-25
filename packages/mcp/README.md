# @bagholdercourt/mcp

A local MCP server that puts trading decisions on trial. Give your assistant the numbers, get exact arithmetic and a Case File. It runs on your computer over standard input and output, in Node 22 or newer.

No network calls, account, wallet, price feed, AI provider or telemetry. The MCP library inside it contains tracing hooks. They do nothing here because nothing is connected to them. Your assistant is a separate program and may send what you type to its own provider.

## Install

This package is not on npm yet. Build it from the repository:

```bash
npm ci
npm run pack
```

Then install the packed file in a folder of your own. Use the file name that `npm run pack` printed:

```bash
mkdir -p ~/court/cases && cd ~/court
npm init -y
npm install /path/to/bagholdercourt-mcp-0.2.1.tgz
node node_modules/@bagholdercourt/mcp/dist/server.js --version
```

## Connect your assistant

Every client needs the same two things: the command `node`, and the full path to `dist/server.js`. Replace `/path/to/court` below with the full path of your folder. On Windows write paths as `C:\\Users\\you\\court`. If the client cannot find `node`, give its full path as the command.

`--export-dir` is optional and the folder must exist. Without it the server writes nothing, and export_case returns the file as text for you to save.

### Claude Code

```bash
claude mcp add --transport stdio court -- node /path/to/court/node_modules/@bagholdercourt/mcp/dist/server.js --export-dir /path/to/court/cases
```

Check it with `claude mcp list`.

### Codex CLI

```bash
codex mcp add court -- node /path/to/court/node_modules/@bagholdercourt/mcp/dist/server.js --export-dir /path/to/court/cases
```

Or in `~/.codex/config.toml`:

```toml
[mcp_servers.court]
command = "node"
args = ["/path/to/court/node_modules/@bagholdercourt/mcp/dist/server.js", "--export-dir", "/path/to/court/cases"]
```

Check it with `codex mcp list`, or `/mcp` in a session.

### Claude Desktop, Cursor, Gemini CLI and VS Code

These share one format:

```json
{
  "mcpServers": {
    "court": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/court/node_modules/@bagholdercourt/mcp/dist/server.js", "--export-dir", "/path/to/court/cases"]
    }
  }
}
```

| Client | Where it goes | How to check |
|---|---|---|
| Claude Desktop | Settings, Developer, Edit Config. The file is `claude_desktop_config.json`. Leave out the `type` line | Quit the app fully and open it again |
| Cursor | `.cursor/mcp.json` in a project, or `~/.cursor/mcp.json` | MCP Logs in the Output panel |
| Gemini CLI | `.gemini/settings.json` in a project, or `~/.gemini/settings.json`. Leave out the `type` line | `/mcp` in a session |
| VS Code with Copilot | `~/.copilot/mcp-config.json` | "MCP: List Servers" |

VS Code's older `.vscode/mcp.json` uses the key `servers` in place of `mcpServers`. Its documentation says that format goes away in February 2027.

### What has been tried

| Client | State on 26 December 2026 |
|---|---|
| Claude Code 2.1.352, Linux | Added with the command above and reported as connected. No conversation was run |
| Codex CLI 0.179.0, Linux | Accepted and listed the settings above. Codex did not start the server |
| Claude Desktop, Cursor, Gemini CLI, VS Code | Not run. Written from their documentation |

The automated tests use the official MCP client library.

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

## Licence

MIT for the original code. It does not cover the BAGHOLDER name, branding or character art. Outside code inside the package keeps its own licence, listed in THIRD-PARTY-NOTICES.txt.
