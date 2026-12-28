# @bagholdercourt/mcp

A local MCP server that puts trading decisions on trial. Give your assistant the numbers, get exact arithmetic and a Case File. It can also show where the result of many closed trades came from. It runs on your computer over standard input and output, in Node 22 or newer.

No network calls, account, wallet, price feed, AI provider or telemetry. The MCP library inside it contains tracing hooks. They do nothing here because nothing is connected to them. Your assistant is a separate program and may send what you type to its own provider.

## Install

Install it in a folder of your own:

```bash
mkdir -p ~/my-court/cases && cd ~/my-court
npm init -y
npm install @bagholdercourt/mcp@0.5.0
node node_modules/@bagholdercourt/mcp/dist/server.js --version
```

If npm says that it cannot find the package, this version is not published yet. Then build it from the repository. Building needs Node 22.18 or newer:

```bash
git clone https://github.com/bagholdercourt-dev/court.git
cd court
npm ci
npm run pack
```

The packed file is now in the `artifacts` folder of that repository. Go back to your own folder and install that file. Replace `/path/to` with where you cloned the repository:

```bash
cd ~/my-court
npm install /path/to/court/artifacts/bagholdercourt-mcp-0.5.0.tgz
node node_modules/@bagholdercourt/mcp/dist/server.js --version
```

## Connect your assistant

Every client needs the same two things: the command `node`, and the full path to `dist/server.js`. Replace `/path/to/my-court` below with the full path of your folder. On Windows write paths as `C:\\Users\\you\\my-court`. If the client cannot find `node`, give its full path as the command.

`--export-dir` is optional and the folder must exist. Without it the server writes nothing, and export_case returns the file as text for you to save.

### Claude Code

```bash
claude mcp add --scope user --transport stdio court -- node /path/to/my-court/node_modules/@bagholdercourt/mcp/dist/server.js --export-dir /path/to/my-court/cases
```

`--scope user` makes the court available in every folder. Without it, only in the folder where you ran the command. Check it with `claude mcp list`. If that says "Not checked", run `claude` in the folder once and trust it.

### Codex CLI

```bash
codex mcp add court -- node /path/to/my-court/node_modules/@bagholdercourt/mcp/dist/server.js --export-dir /path/to/my-court/cases
```

Or in `~/.codex/config.toml`:

```toml
[mcp_servers.court]
command = "node"
args = ["/path/to/my-court/node_modules/@bagholdercourt/mcp/dist/server.js", "--export-dir", "/path/to/my-court/cases"]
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
      "args": ["/path/to/my-court/node_modules/@bagholdercourt/mcp/dist/server.js", "--export-dir", "/path/to/my-court/cases"]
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
| Claude Code 2.1.352, Linux | Version 0.3. Real conversations with the Sonnet and Haiku models, in all four departments. It picked the right tool each time, asked for missing facts, corrected refused input and exported files. The server was given for one session at a time. The command above was only used to add and list it |
| Codex CLI 0.179.0, Linux | Accepted and listed the settings above. Codex did not start the server |
| Claude Desktop, Cursor, Gemini CLI, VS Code | Not run. Written from their documentation |

On 28 December `analyze_trade_history` was tried in three short conversations in Claude Code with made-up trades: a good file, a file with a missing fee, and an export of single orders. The assistant gave the right numbers for the first, asked for the fee in the second and declined the third. `investigate_behavior` was tried in three more: two rules with dates, the question "Am I revenge trading?" without rules, and a rule without a date. The assistant gave the right answers for the first, said that the trades cannot show it in the second, and did not make up a date in the third. The automated tests use the official MCP client library.

## Try it

Say this to your assistant:

> I bought 10 TEST for 1,000 USD on 20 December 2026 at 12:00 UTC, with no fees. I sold all of it for 1,250 USD a day later, with no fees. A day after that it was worth 1,800 USD. Analyze the sale and export the case.

The case should show a gain of 250 USD (25%), a later value 550 USD above the sale, and the verdict Unrated, because no rule was declared.

Keep the exported `.bhc.json` file. `validate_case` can check it at any time. There are more [example conversations](https://github.com/bagholdercourt-dev/court/blob/main/docs/examples.md) in the repository.

You can also start with a plain question such as "Did I sell too early?". The assistant should then ask for what is missing.

### Many closed trades

Put your trades into a CSV file with these columns, one row for each trade that was bought once and sold once:

```csv
trade_id,asset,quote,opened_at,closed_at,quantity,entry_price,exit_price,entry_fee,exit_fee
T01,ALFA,USD,2026-12-01T00:00:00Z,2026-12-01T00:30:00Z,10,100,110.2,1,1
T02,BETA,USD,2026-12-01T03:00:00Z,2026-12-01T04:30:00Z,10,100,94.2,1,1
```

Then ask "Where did my result come from?" and give your assistant the file. You get the net result, what prices and fees did to it, wins and losses, the result of each asset and the largest fall of the running total. For the two trades above the net result is 40 USD, from 44 USD of price changes and 4 USD of fees. If one row is wrong, you get no result, but you do get the row, the column and what to do.

**Your assistant reads the whole file and may send it to its own provider.** This server has no way to open the file itself. If your history is private or long, use the browser entry of the [SDK](https://www.npmjs.com/package/@bagholdercourt/casefile) instead, which needs no assistant. An assistant can also shorten or miscopy a long file, so compare the number of trades in the answer with your own.

You can also ask "Do I trade larger after a loss?" or give rules you had, such as "never more than 1,500 USD in one trade" and "two hours of pause after a loss", with the time you decided on them. Every trade then gets an answer: kept, broken, not applicable, or not enough known. A rule from after a trade is only compared with it and never counts as kept or broken. The court cannot check when you made a rule, and says so.

The [guide to trade reports](https://github.com/bagholdercourt-dev/court/blob/main/docs/trade-reports.md) has the columns, the calculations and what is not supported.

## Before you give it numbers

- **Several buys or a part sale.** A case covers one quantity with one cost. Give the cost of only the quantity in the case. How you work that out, for example first in first out or an average, is your choice. The court does not choose a method.
- **Time of several buys.** Give the time of the first buy that belongs to the quantity. A rule made after buying began then counts as declared later.
- **Fees.** Enter 0 only if there were none. The case states them as evidence, so do not guess. If you do not know them, look them up first.
- **Currencies.** Use one currency for the whole case, written as 2 to 12 capital letters or digits starting with a letter, such as USD or USDC. Nothing is converted.
- **Times.** Say which time zone you mean. Your assistant turns it into UTC and should show you the result, so check it. Times are in whole seconds, so a sale in the same second as the purchase is refused. That can happen with very fast trades and is a known limit for now.
- **Whose trades.** Say whether they are yours or someone else's. If you do not, the file states that nobody said. Leave out real names.
- **Your rule.** Give one only if you really had it, with the time you decided it. The court cannot check that time and says so.

## Tools

| Tool | What it does |
|---|---|
| `analyze_exit` | PAPERHANDS. What a sale earned, and what the same quantity was worth later |
| `analyze_holding` | BAGHOLDER. How far a holding is from its cost, and the rise needed to get back |
| `analyze_entry` | EXITLIQUIDITY. How far the price had moved before the entry, and what followed |
| `stress_test_portfolio` | PORTFOLIO_STRESS. What imagined price changes would leave of a portfolio |
| `analyze_trade_history` | Where the result of up to 5,000 closed trades came from, from a CSV file or a list |
| `investigate_behavior` | The same, and holding times, size after a loss, repeat losses and, if you had any, your rules |
| `export_case` | Saves a Case File or trade report from this session, or returns its text without `--export-dir`. Never replaces a file |
| `validate_case` | Checks the text of any Case File or trade report |

Only a declared rule can lead to guilty or acquitted. Its limit is a percentage from 0 to 999999.9999.

- **At or before the purchase,** a rule counts as your original plan.
- **After the purchase,** `analyze_exit` still judges it up to the sale, and `analyze_holding` up to the valuation. It is marked as declared later.
- **After that,** it came too late to be kept or broken. For `analyze_entry` that is any time after the purchase. You hear whether it would have been met, marked as hindsight. It is left out of the case, its file and its verdict.
- **In a portfolio** there is no purchase date, so the rule is always judged and its timing is unknown.
- If a value is unknown, leave it out. The verdict is then insufficient evidence, but a rule that does not need that value is still judged.

Every analysis of a decision returns a `summary` in words, a `rule_review` and the `case_file`. If the rule came too late, it also returns `rule_set_afterwards`, which is not part of the file. The server keeps the latest 100 cases in memory and forgets them when it stops.

`analyze_trade_history` and `investigate_behavior` return a `summary` and the results. Long lists are cut to 20 entries, and `left_out` names each list that was cut. The full report is only in the export. Without `--export-dir` a report of up to 256 KiB is returned as text. The server keeps the latest 10 reports, up to 32 MiB together.

Files you export contain the numbers you gave. Use an alias, not your legal name or wallet address.

## Licence

MIT for the original code. It does not cover the BAGHOLDER name, branding or character art. Outside code inside the package keeps its own licence, listed in THIRD-PARTY-NOTICES.txt.
