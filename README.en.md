# Avanza MCP

[Svenska](README.md) · **English**

Your AI assistant can look up share prices, compare company reports and analyze your holdings at Avanza. You can check when a trade happened and when the quote was fetched.

**[Try it without an account](#try-it-without-an-account)** · [Connect your assistant](docs/klienter.md) · [Security](SECURITY.md) (guides in Swedish)

**How much of my portfolio is in Fjällverk B?** In the demo account, this fictional company represents **34.7%** of the value of the stocks. Include the 24,000 SEK in cash and its share falls to **27.1%**.

![Fjällverk B is worth 29,820 SEK. That is 34.7% of the shares or 27.1% of the entire demo account.](docs/portfolio.en.svg)

## Try it without an account

You need [Node.js](https://nodejs.org/en/download) 24.14 or later and npm. The example runs without an Avanza account, BankID or an API key.

1. [Download the source](https://github.com/HampusSE/avanza-mcp/archive/refs/heads/main.zip) and extract the ZIP.
2. Open a terminal in the folder containing `package.json` and run the following commands.

```sh
npm ci --ignore-scripts
npm run example -- --en
```

You should see the figures in the chart. The [example client](examples/portfolio.ts) reads the balance and holdings through `account` and `holdings`. Each run starts with the same five fictional companies. The demo account exists only in memory while the example runs.

Run `npm run doctor` to check the market and portfolio tool lists without opening Chrome or contacting Avanza. The interface, diagnostics and detailed guides are in Swedish.

## Try it with your AI assistant

1. Run `npm run demo` in the same folder and leave the terminal open. Keep the panel URL private.
2. In a second terminal in that folder, run `npm run config` and follow the [client setup guide](docs/klienter.md).
3. Check that `status` on `avanza-demo` reports `environment: demo`. Then ask what percentage of the account is in Fjällverk B, with and without cash.

This interactive demo saves simulated trades on your computer. Press **Ctrl+C** to stop it.

## Why I built it

I’d been thinking about an MCP server for Avanza for a while. When [Nordnet opened its beta](https://nordnetab.com/press_release/nordnet-forst-i-norden-med-att-mojliggora-autonom-aktiehandel-via-ai-startar-betatest-med-kunder/), I finally sat down to build one.

I found [AnteWall’s Avanza MCP](https://github.com/AnteWall/avanza-mcp) through [MCPMarket](https://mcpmarket.com/server/avanza). It already covered much of what I wanted. I wanted to pin down the timing. When my assistant says a stock _just_ went up, does it mean two seconds ago or a whole trading day ago?

A quote fetched a second ago can still be yesterday’s price.

> **[Seeberg Terminal](https://github.com/HampusSE/seeberg-terminal-desktop/blob/main/README.en.md)** is my Windows app for stock analysis and paper trading. When you fetch a quote through Avanza MCP, the app shows the time of the last trade (**Senaste avslut**) alongside the time it fetched the quote (**Hämtad**). [See how the app calls `stock_quote`](https://github.com/HampusSE/seeberg-terminal-desktop/blob/v1.0.0/market-link.mjs#L66-L81).

## What is MCP?

[Model Context Protocol](https://modelcontextprotocol.io/docs/getting-started/intro) lets an AI client discover and call tools. Ask for the price of Volvo B and the client can identify the share class, then fetch the last trade, currency and timestamp. That gives you a way to check how old the price is.

## Choose a connection

The servers run on your computer. You choose which accounts to share. [Browse the read tools in Swedish](docs/verktyg.md).

- **[Market data](docs/marknad.md)** · 30 tools for stocks, funds, reports, order books and monitoring. Use `stock_quote` to retrieve the last trade even when the price chart is unavailable.
- **[Portfolio](docs/verktyg.md#portfölj)** · 15 tools covering holdings, risk, transactions, dividends and account sharing. Sign in with BankID and select the accounts to share. You can stop sharing at any time. Access expires after at most 15 minutes.
- **[Separate session with a local panel](docs/klienter.md#verktyg-för-demo-och-bankpanel)** · 9 tools for reading data. The panel shows limits and order status. The order tools `preview_order` and `submit_order` require explicit activation.

> [!WARNING]
> The market and portfolio servers cannot place orders. The [separate bank connection](docs/banklage.md) can submit real limit orders. In automatic mode an authorized client can send them without asking again for each trade. The order flow has only been tested against simulated responses. If an order result is uncertain, check directly with the bank before doing anything else.

## Before connecting to Avanza

This independent project uses unofficial web formats that may change. Browser tools require Chrome. Check [Avanza’s terms](https://www.avanza.se/sakerhet-villkor/anvandarvillkor.html) and your permissions before using automation or market data. Your client may forward account details to your AI provider. Never share credentials, panel links, account details or unredacted logs in an issue.

You are responsible for your costs and investment decisions. Hosting, advice and personal support are not included. The software is provided without warranties, subject to applicable law. Review the [cost and liability notice](ANSVAR.md) and [security guidance](SECURITY.md) in Swedish before connecting an account.

## Building on the project

Start with the [market server](src/market.ts), [portfolio server](src/codex.ts) or [example client](examples/portfolio.ts). The project uses TypeScript, MCP over stdio, Zod for validation and SQLite for the order journal.

[Architecture](docs/teknik.md) · [Read-only examples without BankID](docs/lasprov.md) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)
