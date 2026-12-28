# Avanza MCP

[Svenska](README.md) · **English**

Give your AI assistant a way to look up Swedish stocks, compare company reports and inspect holdings at Avanza. The server runs on your computer. You choose which accounts to share.

**[Try it without an account](#try-it-without-an-account)** · [Tools](docs/verktyg.md) · [Client setup](docs/klienter.md) · [Security](SECURITY.md) (guides in Swedish)

**How much of my account is in Fjällverk B?** In the demo, this fictional stock makes up **34.7%** of the stock portfolio. Include the 24,000 SEK in cash and it makes up **27.1%** of the whole account.

![Fjällverk B is worth 29,820 SEK. That is 34.7% of the shares or 27.1% of the entire demo account.](docs/portfolio.en.svg)

## Try it without an account

Download and extract the [source zip](https://github.com/HampusSE/avanza-mcp/archive/refs/heads/main.zip). Open a terminal in the folder containing `package.json`. You need [Node.js](https://nodejs.org/en/download) 24.14 or later and npm.

```sh
npm ci --ignore-scripts
npm run example -- --en
```

The [example client](examples/portfolio.ts) calls `account` and `holdings` over MCP and prints both percentages above. Each run starts with the same five fictional companies. No bank account, AI key or BankID is required. The account lives in memory for the duration of the example.

Run `npm run doctor` to check the market and portfolio tool lists without opening Chrome or contacting Avanza. The example supports English output. The interface, diagnostics and detailed reference are in Swedish.

## What is MCP?

[Model Context Protocol](https://modelcontextprotocol.io/docs/getting-started/intro) lets an AI client discover and call tools. Ask for the price of Volvo B and the client can identify the share class, then fetch the last trade, currency and timestamp. That gives you a way to check how old the price is.

## Choose a connection

| Connection                                                          | What it provides                                                                                                                                                                    |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Market data](docs/marknad.md)                                      | 30 tools covering stocks, funds, financial reports, order books and monitoring. `stock_quote` can read the last trade even when the chart is missing.                               |
| [Portfolio](docs/verktyg.md#portfölj)                               | 15 tools covering sharing, holdings, risk, transactions and dividends. You log in with BankID and select the accounts. Sharing lasts at most 15 minutes and can be stopped earlier. |
| [Separate session](docs/klienter.md#verktyg-för-demo-och-bankpanel) | 9 read tools. Explicitly enabling orders adds `preview_order` and `submit_order`. The local panel shows limits and order status.                                                    |

To try your own MCP client, start `npm run demo`. Keep that terminal open. Run `npm run config` in a second terminal in the same folder and use the generated entry for your client. Check that `status` on `avanza-demo` reports `environment: demo`. This interactive demo saves simulated trades locally. Keep the panel URL private. Stop the demo with Ctrl+C.

> [!WARNING]
> The market and portfolio servers cannot place orders. The [separate bank connection](docs/banklage.md) can submit real limit orders. In automatic mode an authorized client can send them without asking again for each trade. The order flow has only been tested against simulated responses. If an order result is uncertain, check directly with the bank before doing anything else.

## Why I built it

I’d been thinking about an MCP server for Avanza for a while. When [Nordnet opened its beta](https://nordnetab.com/press_release/nordnet-forst-i-norden-med-att-mojliggora-autonom-aktiehandel-via-ai-startar-betatest-med-kunder/), I finally sat down to build one.

I found [AnteWall’s Avanza MCP](https://github.com/AnteWall/avanza-mcp) through [MCPMarket](https://mcpmarket.com/server/avanza). It already covered much of what I wanted. I wanted to pin down the timing. When my assistant says a stock _just_ went up, does it mean two seconds ago or a whole trading day ago?

That’s why the server distinguishes the trade time from the retrieval time. You can fetch yesterday’s price one second ago.

## Before connecting to Avanza

This independent project uses unofficial web formats that may change. Browser tools require Chrome. Check [Avanza’s terms](https://www.avanza.se/sakerhet-villkor/anvandarvillkor.html) and your permissions before using automation or market data. Your client may forward account details to your AI provider. Never share credentials, panel links, account details or unredacted logs in an issue.

You are responsible for your costs and investment decisions. Hosting, advice and personal support are not included. The software is provided without warranties, subject to applicable law. Review the [cost and liability notice](ANSVAR.md) and [security guidance](SECURITY.md) in Swedish before connecting an account.

## Building on the project

Start with the [market server](src/market.ts), [portfolio server](src/codex.ts) or [example client](examples/portfolio.ts). The project uses TypeScript, MCP over stdio, Zod for validation and SQLite for the order journal.

[Architecture](docs/teknik.md) · [Tests](docs/lasprov.md) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)
