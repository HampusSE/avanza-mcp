# Teknik och design

## Läsläget i Codex

[avanza-read](../src/codex.ts) startar [delningsfönstret](../src/share.ts) i en separat process. Delningen använder en egen port och nyckel per startad delningsprocess. Först efter ett lokalt knapptryck öppnas Avanza i en egen webbläsarkontext. [Läsaren](../src/read-check.ts) tar emot de två svar som sidan själv hämtar och slutar sedan lyssna. [Tillvalen](../src/extra-views.ts) aktiveras efter lokalt godkännande. Bevakningslistor kan redan komma under den första sidladdningen. Då sparas bara lokala alias och publika orderboks-id i minnet. Annars används Avanzas länk till bevakningslistorna när den finns eller översikten med en begränsad menysökning. Den äldre guidelänken gav en felsida och är spärrad. Vid särskilt tillval och uteblivet listanrop kan en entydig tabell i listvyn ge en ofullständig mängd synliga instrument-id. Detta utökar inte vilka datasvar som tas emot. Transaktioner läses i en separat vy. De vyerna och Nyckeltal får läsa statiska skript, stilmallar och typsnitt från särskilda sökvägar på `cdn.avanza.se`. Datasvar måste komma från den väntade sökvägen på `www.avanza.se` i rätt huvudram. [Den lokala sessionen](../src/access.ts) svarar på frågor om de [valda kontona](../src/portfolio.ts) i högst 15 minuter. Den saknar åtkomst till bankens inloggning och handelsfunktionerna.

[Historikens tabellkontroll](../src/visible-history.ts) jämför före lokal sidindelning. Den jämför datum och ören som en sorterad följd per valt konto för att behålla flera likadana transaktioner. Den skickar bara statuskoder vidare. [Jämförelsen mellan innehavsbilder](../src/recheck.ts) använder en separat läsflik och samma giltiga godkännande. Vid nekad åtkomst eller ofullständig identitet blir resultatet okänt. [Periodkontrollen](../src/automatic-views.ts) kräver synliga kontorader och periodrubriker. Om vyn växlar period krävs dessutom en entydigt kopplad knapp och uppdaterad tabell.

Kör `npm run test:chrome` för att prova flödet i installerade Chrome. Testet körs offline med fiktiva svar.

[Det lokala provet](../src/check-portfolio.ts) använder samma kontoval och läsvyer med en egen session i minnet. Ingen lokal webbserver för delning startas. Den lokala jämförelsen av sidstorlek 1 och 100 arbetar på samma underlag. Varken lika summor eller rätt antal synliga rader bevisar att hela historiken finns. Ett sent svar från ett tidigare datumfönster sorteras bort genom att knyta varje begäran till sitt eget fönster.

## Så går ett anrop till i panelen

1. Agenten startar [MCP-servern](../src/mcp.ts) över stdio med [MCP:s TypeScript-SDK](https://github.com/modelcontextprotocol/typescript-sdk). Klienten får nio läsverktyg och vid handel ytterligare två orderverktyg.
2. Ett anrop går till [den lokala processen](../src/http.ts) med en sessionsbunden agentnyckel. Servern kontrollerar namnet och argumenten igen. Panelen har en separat nyckel. Det finns inget MCP-verktyg för att ändra behörigheter eller fatta manuella beslut.
3. [Orderflödet](../src/desk.ts) kontrollerar gränser och tillgängliga medel, först vid förslag och sedan före sändning. En paus spärrar även en order som fortfarande väntar på kontroller. Ett förslag förfaller efter två minuter eller vid dygnsskifte.
4. [Journalen](../src/journal.ts) använder SQLite med villkorade statusändringar. Ett nytt anrop med samma id returnerar befintlig status eller stoppas om en sändning redan behandlas. En likadan väntande order och en likadan nyligen skickad order spärras också.
5. [Demot](../src/demo.ts) beräknar innehav och kassa från simulerade avslut. Ett köp måste nå upp till den fasta kursen och en försäljning ligga på eller under den. Avslutet bokförs till limitpriset. Modellen saknar ködjup, delavslut, prisförbättring och avgifter.

## Läs orderstatus rätt

| Status                | Betydelse                                                                |
| --------------------- | ------------------------------------------------------------------------ |
| `preview`             | Ett tidsbegränsat förslag utan sändning                                  |
| `pending`             | Väntar på människans beslut                                              |
| `declined`, `expired` | Avslag i panelen eller utgånget förslag                                  |
| `sending`             | Reserverad i journalen, sändning pågår                                   |
| `submitted`           | Positiv bankkvittens med ordernummer. Avslut måste kontrolleras separat. |
| `simulated`           | Avslut i demot                                                           |
| `rejected`            | Avvisad av banken eller ej matchad i demot                               |
| `unknown`, `reviewed` | Utfallet behöver kontrolleras eller har markerats som kontrollerat       |

## Underlag och avgränsning

[Nordnets pressmeddelande den 17 december 2026](https://nordnetab.com/press_release/nordnet-forst-i-norden-med-att-mojliggora-autonom-aktiehandel-via-ai-startar-betatest-med-kunder/) beskriver läsläge, manuell handel och autonom aktiehandel. Projektet har samma tre arbetssätt. Bankavtal, fjärranslutning och full funktionell överensstämmelse med betan är inte verifierade.

[Bankadaptern](../src/avanza.ts) utgår från de inofficiella formaten i [Qluxzz/avanza](https://github.com/Qluxzz/avanza) och [nielsbosma/avanza-cli](https://github.com/nielsbosma/avanza-cli). Den använder en engångskod som skrivs in för varje session. [En rapporterad ändring av kursformatet](https://github.com/Qluxzz/avanza/pull/167) visar varför servern måste kunna hantera okända branscher och avstå från order vid saknade uppgifter. Källorna är inga garantier från Avanza.

## Panelens regler

[Designreferensen](https://x.com/maxinspo/status/2136754550472056863) ligger bakom följande val i [stilmallen](../public/panel.css).

- Tydliga knappar, tangentbordsfokus och text för varje status. Centrala åtgärder har minst 44 pixlars träffyta. Se [Apple HIG](https://developer.apple.com/design/human-interface-guidelines/accessibility).
- En gemensam skala med 4 px som minsta steg och 8 px som grundrytm. Samma variabler används för kort, rader och kontroller. Se [Fluent](https://fluent2.microsoft.design/layout), [Atlassian](https://atlassian.design/foundations/spacing/) och [Carbon](https://carbondesignsystem.com/elements/spacing/overview/).
- 24 kolumner på större skärmar. När utrymmet blir smalt flyttas orderbeslut före diagrammet. Tabellens andelskolumn döljs på små skärmar. Se [Ant Design](https://ant.design/components/grid/) och [Googles riktlinjer för adaptiva layouter](https://developer.android.com/develop/ui/compose/layouts/adaptive/use-window-size-classes).
- Belopp följer svensk talformatering med fasta sifferbredder. Ingen extern analys, inga externa typsnitt och inga marknadsgrafer byggda på påhittad kurshistorik.

## Kontroll före ändringar

Kör `npm run check` och `npm run test:chrome`. [Protokolltestet](../tests/protocol.test.ts) provar äldre `initialize` och nyare `server/discover` direkt över stdio på läs- och marknadsservern. Se [MCP:s TypeScript-SDK v2](https://ts.sdk.modelcontextprotocol.io/v2/protocol-versions). Vid ändringar av gränssnittet, prova demot med tangentbord, både smal och bred skärm. Kontrollera att ett avslag lämnar kassan oförändrad och att ett godkännande ger ett enda avslut. Lägg till ett test med simulerade svar när ett nytt bankformat behöver stöd. Skriv korta commitmeddelanden på svenska.
