# Avanza MCP

**Svenska** · [English](README.en.md)

Din AI-assistent kan hämta aktiekurser, jämföra bolagsrapporter och räkna på dina innehav hos Avanza. Avanza MCP skiljer på när ett avslut gjordes och när kursen hämtades.

**[Prova utan konto](#prova-utan-konto)** · [Koppla in din AI-assistent](docs/klienter.md) · [Säkerhet](SECURITY.md)

**Hur stor andel av portföljen ligger i Fjällverk B?** På demokontot står det påhittade bolaget för **34,7 %** av aktiernas värde. Räknar du med de 24 000 kronorna i kassan blir andelen **27,1 %**.

![Fjällverk B är värt 29 820 kr. Det är 34,7 % av aktierna och 27,1 % av hela demokontot.](docs/portfolio.sv.svg)

## Prova utan konto

Du behöver [Node.js](https://nodejs.org/en/download) 24.14 eller senare och npm. Du kan köra exemplet utan Avanza-konto, BankID eller API-nyckel.

1. [Hämta källkoden](https://github.com/HampusSE/avanza-mcp/archive/refs/heads/main.zip) och packa upp ZIP-filen.
2. Öppna en terminal i mappen med `package.json` och kör följande kommandon.

```sh
npm ci --ignore-scripts
npm run example
```

Du ska få samma siffror som i bilden. [Exempelklienten](examples/portfolio.ts) hämtar kontots saldo och innehav via `account` och `holdings`. Varje körning börjar med samma fem påhittade bolag. Demokontot finns bara i minnet medan exemplet körs.

Vill du även kontrollera installationen? Kör `npm run doctor`. Det kontrollerar vilka verktyg som finns för marknad och portfölj utan att öppna Chrome eller kontakta banken.

## Prova med din AI-assistent

1. Kör `npm run demo` i samma mapp och låt terminalen vara öppen. Håll länken till panelen privat.
2. Öppna en andra terminal i samma mapp och kör `npm run config`. Följ [guiden för din AI-klient](docs/klienter.md).
3. Kontrollera att `status` på `avanza-demo` visar `environment: demo`. Fråga sedan hur stor andel av demokontot som ligger i Fjällverk B, med och utan kassan.

Den här demon sparar simulerade affärer på din dator. Avsluta med **Ctrl+C**.

## Varför jag byggde det

Jag hade länge tänkt bygga en MCP-server för Avanza. När [Nordnet öppnade sitt betatest](https://nordnetab.com/press_release/nordnet-forst-i-norden-med-att-mojliggora-autonom-aktiehandel-via-ai-startar-betatest-med-kunder/) satte jag mig ner och började bygga på allvar.

Via [MCPMarket](https://mcpmarket.com/server/avanza) hittade jag [AnteWalls Avanza MCP](https://github.com/AnteWall/avanza-mcp). Där fanns redan mycket av det jag letade efter. Men när min AI säger att en aktie _precis_ har gått upp vill jag veta vad det betyder. Två sekunder eller en hel handelsdag?

Det går alldeles utmärkt att hämta gårdagens kurs för en sekund sedan.

> **[Seeberg Terminal](https://github.com/HampusSE/seeberg-terminal-desktop)** är min Windows-app för aktieanalys och simulerad handel. När du hämtar en kurs via Avanza MCP visar appen **Senaste avslut** och **Hämtad** bredvid varandra. [Se hur appen anropar `stock_quote`](https://github.com/HampusSE/seeberg-terminal-desktop/blob/v1.0.0/market-link.mjs#L66-L81).

## Vad är MCP?

[Model Context Protocol](https://modelcontextprotocol.io/docs/getting-started/intro) är en standard som låter en AI-klient upptäcka och använda verktyg. Frågar du vad Volvo B står i kan assistenten slå upp rätt aktieslag och visa pris, valuta och tidpunkt för det senaste avslutet.

## Vad vill du ansluta?

Servrarna körs på din dator. Du väljer vilka konton du delar. [Se alla läsverktyg](docs/verktyg.md).

- **[Marknad](docs/marknad.md)** · 30 verktyg för bland annat aktier, fonder, rapporter, orderdjup och bevakning. Med `stock_quote` kan du hämta det senaste avslutet även när kursgrafen saknas.
- **[Portfölj](docs/verktyg.md#portfölj)** · 15 verktyg för bland annat innehav, risk, transaktioner och utdelningar. Logga in med BankID och välj vilka konton du vill dela. Du kan stoppa delningen när som helst. Den avslutas automatiskt efter högst 15 minuter.
- **[Separat session med lokal panel](docs/klienter.md#verktyg-för-demo-och-bankpanel)** · 9 verktyg för att läsa uppgifter. Panelen visar gränser och orderstatus. Orderverktygen `preview_order` och `submit_order` kräver att du aktiverar dem separat.

> [!WARNING]
> Marknads- och portföljservrarna kan inte skicka order. I den [separata bankanslutningen](docs/banklage.md) kan en behörig klient skicka riktiga limitorder. Automatiskt läge kräver inget nytt godkännande per affär. Orderflödet har bara testats med simulerade svar. Kontrollera alltid oklara svar direkt hos banken.

## Innan du använder Avanza

Projektet är fristående från Avanza Bank och använder inofficiella webbformat som kan ändras. Webbläsarverktygen kräver Chrome. Kontrollera [Avanzas villkor](https://www.avanza.se/sakerhet-villkor/anvandarvillkor.html) och att du har tillstånd för det du vill göra. Uppgifter du delar kan skickas vidare till din AI-tjänst. Lägg aldrig upp inloggningsuppgifter, panellänkar, kontouppgifter eller oredigerade loggar i ett ärende på GitHub.

Du står för dina egna kostnader och investeringsbeslut. Ingen drift, rådgivning eller personlig support ingår. Koden tillhandahålls utan garantier i den utsträckning lagen tillåter. Läs [ansvar och kostnader](ANSVAR.md) och [säkerhet](SECURITY.md) innan du ansluter ett konto.

## För dig som bygger vidare

Börja i [marknadsservern](src/market.ts), [portföljservern](src/codex.ts) eller [den lilla exempelklienten](examples/portfolio.ts). Koden är skriven i TypeScript och använder MCP över stdio, Zod för formatkontroll och SQLite för orderjournalen.

[Teknik](docs/teknik.md) · [Läsprov utan BankID](docs/lasprov.md) · [Bidra](CONTRIBUTING.md) · [MIT-licens](LICENSE)
