# Avanza MCP

**Svenska** · [English](README.en.md)

Låt din AI-assistent hämta kurser, jämföra bolagsrapporter och räkna på innehav hos Avanza. Servern körs på din dator. Du väljer vilka konton du delar.

**[Prova utan konto](#prova-utan-konto)** · [Verktyg](docs/verktyg.md) · [Koppla in en klient](docs/klienter.md) · [Säkerhet](SECURITY.md)

**Hur stor del av mitt konto är Fjällverk B?** På demokontot står det påhittade bolaget för **34,7 %** av aktiernas värde. Räknar du med de 24 000 kronorna i kassan blir andelen **27,1 %**.

![Fjällverk B är värt 29 820 kr. Det är 34,7 % av aktierna och 27,1 % av hela demokontot.](docs/portfolio.sv.svg)

## Prova utan konto

Hämta [källkoden som zip](https://github.com/HampusSE/avanza-mcp/archive/refs/heads/main.zip) och packa upp den. Öppna en terminal i mappen med `package.json`. Du behöver [Node.js](https://nodejs.org/en/download) 24.14 eller senare och npm.

```sh
npm ci --ignore-scripts
npm run example
```

[Exemplet](examples/portfolio.ts) frågar efter `account` och `holdings` via MCP. Du får båda procentsatserna ovan. Varje körning börjar med samma fem påhittade bolag. Inga kontouppgifter, AI-nycklar eller BankID behövs. När programmet stängs försvinner demokontot ur minnet.

Vill du kontrollera installationen? Kör `npm run doctor`. Den läser verktygslistorna för marknad och portfölj utan att öppna Chrome eller kontakta banken.

## Vad är MCP?

[Model Context Protocol](https://modelcontextprotocol.io/docs/getting-started/intro) är en standard som låter en AI-klient upptäcka och använda verktyg. Om du frågar vad Volvo B står i kan klienten slå upp rätt aktieslag och hämta senaste avslut, valuta och klockslag. Du kan då se hur gammal kursen är.

## Vad vill du ansluta?

| Anslutning                                                         | Vad den kan göra                                                                                                                                                                           |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Marknad](docs/marknad.md)                                         | 30 verktyg för bland annat aktier, fonder, rapporter, orderdjup och bevakning. `stock_quote` kan läsa ett avslut även om kursgrafen saknas.                                                |
| [Portfölj](docs/verktyg.md#portfölj)                               | 15 verktyg för delning, innehav, risk, transaktioner och utdelningar. Du loggar in med BankID, väljer konton och kan avsluta delningen när som helst. Den löper ut efter högst 15 minuter. |
| [Separat session](docs/klienter.md#verktyg-för-demo-och-bankpanel) | 9 läsverktyg. Vid särskild aktivering tillkommer `preview_order` och `submit_order`. Den lokala panelen visar gränser och orderstatus.                                                     |

För att prova med en egen MCP-klient kan du köra `npm run demo`. Låt terminalen vara öppen och kör `npm run config` i en andra terminal i samma mapp. Följ [klientguiden](docs/klienter.md) och kontrollera att `status` på `avanza-demo` visar `environment: demo`. Den här demon sparar simulerade affärer lokalt. Håll panellänken privat. Avsluta med Ctrl+C.

> [!WARNING]
> Marknads- och portföljservrarna kan inte skicka order. I den [separata bankanslutningen](docs/banklage.md) kan en behörig klient skicka riktiga limitorder. Automatiskt läge kräver inget nytt godkännande per affär. Orderflödet har bara testats med simulerade svar. Kontrollera alltid oklara svar direkt hos banken.

## Varför jag byggde det

Jag hade tänkt bygga en MCP-server för Avanza ett bra tag. Det var först när [Nordnet öppnade sitt betatest](https://nordnetab.com/press_release/nordnet-forst-i-norden-med-att-mojliggora-autonom-aktiehandel-via-ai-startar-betatest-med-kunder/) som jag satte mig ner och började bygga på allvar.

Via [MCPMarket](https://mcpmarket.com/server/avanza) hittade jag [AnteWalls Avanza MCP](https://github.com/AnteWall/avanza-mcp). Där fanns redan mycket av det jag letade efter. En sak jag ville ha bättre koll på var tiden. När min AI säger att en aktie _precis_ har gått upp, pratar vi om två sekunder eller en hel handelsdag?

Därför skiljer jag på när ett avslut gjordes och när kursen hämtades. Det går alldeles utmärkt att hämta gårdagens kurs för en sekund sedan.

## Innan du använder Avanza

Projektet är fristående från Avanza Bank och använder inofficiella webbformat som kan ändras. Webbläsarverktygen kräver Chrome. Kontrollera [Avanzas villkor](https://www.avanza.se/sakerhet-villkor/anvandarvillkor.html) och att du har tillstånd för det du vill göra. Uppgifter du delar kan skickas vidare till din AI-tjänst. Lägg aldrig upp inloggningsuppgifter, panellänkar, kontouppgifter eller oredigerade loggar i ett ärende på GitHub.

Du står för dina egna kostnader och investeringsbeslut. Ingen drift, rådgivning eller personlig support ingår. Koden tillhandahålls utan garantier i den utsträckning lagen tillåter. Läs [ansvar och kostnader](ANSVAR.md) och [säkerhet](SECURITY.md) innan du ansluter ett konto.

## För dig som bygger vidare

Börja i [marknadsservern](src/market.ts), [portföljservern](src/codex.ts) eller [den lilla exempelklienten](examples/portfolio.ts). Koden är skriven i TypeScript och använder MCP över stdio, Zod för formatkontroll och SQLite för orderjournalen.

[Teknik](docs/teknik.md) · [Tester](docs/lasprov.md) · [Bidra](CONTRIBUTING.md) · [MIT-licens](LICENSE)
