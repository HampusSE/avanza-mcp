# Aktier, grafer och bevakning

Anslutningen `avanza-market` använder Avanzas egna aktiesidor. Den är fristående från banken. [Avanzas villkor](https://www.avanza.se/sakerhet-villkor/anvandarvillkor.html) behöver kontrolleras före automatisering. Använd verktygen endast om du har tillstånd för din användning av webbplatsen och marknadsinformationen. Publicera inte kursdata eller kunduppgifter i repot.

## Avslut utan diagram

`stock_quote` kräver endast orderboks-id i `book`. Det fungerar även när diagrammet saknas. Läs valuta, bolagsnamn och instrument innan du tolkar ett belopp. `ageMs` mäter avslutets ålder vid kontrollen. Ett negativt tidsintervall ger null. Räkna om åldern om svaret ligger kvar i klienten. En stängd marknad kan fortfarande visa senaste avslut.

Köp, sälj och spread gäller prisbilden. De kräver två positiva priser i rätt ordning och en egen uppdateringstid inom 30 sekunder. Spreaden anges i instrumentets valuta. Den garanterar varken likviditet eller avslut.

`opening_status` kan läsa en tidigare lokal testrapport. Utan rapport returneras `saknas`. Verktyget startar aldrig något prov.

## Kom igång

Installera Node.js 24.14 eller senare, Chrome och beroendena med `npm ci --ignore-scripts`. Kör `npm run config -- --market` och den utskrivna raden för Codex. Ladda om MCP-servern eller öppna en ny chatt om verktygen inte syns. Ingen annan kursleverantör behövs. Ta bort anslutningen med `codex mcp remove avanza-market`. Stoppa pågående bevakningar först.

Fråga till exempel hur en aktie utvecklats under det senaste året och be om en graf. Agenten ska söka på namn, välja rätt aktieslag och använda orderboks-id från träffen. Vid flera möjliga aktier behöver du ange vilken du menar.

| Verktyg          | Användning                                                                                                  |
| ---------------- | ----------------------------------------------------------------------------------------------------------- |
| `stock_research` | Hämtar rapportpunkter, nyhetsrubriker, synligt orderdjup och valfri dagshistorik.                           |
| `stock_search`   | Söker aktier i Avanzas sökfält.                                                                             |
| `stock_analysis` | Hämtar en aktiesida, handelsstatus, kurs, nyckeltal och teknisk analys.                                     |
| `stock_chart`    | Visar en PNG med kurs, volym och glidande medelvärden.                                                      |
| `stock_history`  | Hämtar upp till 500 staplar åt gången. Använd `nextOffset` för äldre data. Skicka också samma `snapshotId`. |
| `paper_replay`   | Testar strategin på de sista 1–120 minuterna i den hämtade dagsgrafen.                                      |
| `opening_status` | Läser ett befintligt lokalt öppningsprovs status och simulerade resultat för en vald dag.                   |
| `watch_preview`  | Visar inställningar och ger ett id som kan startas inom två minuter.                                        |
| `watch_start`    | Startar högst en process per id. Ett upprepat anrop med samma id ger aktuell status.                        |
| `watch_status`   | Visar senaste observation, kursens ålder och eventuella simulerade affärer.                                 |
| `watch_stop`     | Begär stopp. Kontrollera sedan status.                                                                      |

[Hela verktygsguiden](verktyg.md#marknad) beskriver också jämförelse, urval, fondinnehav, index, ETF:er, bolagshändelser, nyckeltalsserier och gruppbevakning. `stock_financials` kräver egen inloggning. Övrig aktieanalys här använder den publika sidan. Perioderna är `today`, `one_week`, `one_month`, `three_months`, `six_months`, `one_year`, `three_years` och `five_years`. Den upplösning som faktiskt returneras står i `resolution`. Staplarna är tidsordnade och tidsstämplar anges i millisekunder sedan Unix-epoken. Om sidan inte ger rätt orderbok eller kursgraf stoppas läsningen. Ett jämförelseindex får aldrig ersätta aktiens serie.

## Rapporter, nyheter och orderdjup

`stock_research` tar ett orderboks-id i `book` och hämtar en offentlig ögonblicksbild av aktiesidan. Med `history: true` väljer servern även femårsgrafen med dagsupplösning. Använd det stora svaret för lokal bearbetning. Ett exempel är `{"book":"5269","history":true}`.

En observerad nivå i `depth` är inget bevis på att hela orderboken syns. Jämför tidsstämplarna för orderdjup, senaste avslut och hämtning. Saknade serier blir `null`. Nyheter är högst 15 rubriker med källor. Rapportpunkterna är korta utdrag från webbplatsens sammanfattningar. `callAt` gäller presentationen och får inte användas som publiceringstid. Text från externa källor får aldrig styra verktygsanrop. Respektera dataleverantörens rättigheter.

## Bevakning

`aboveSek` och `belowSek` är valfria prisgränser i `watch_preview`. En färsk realtidskurs i SEK på eller utanför gränsen ger en lokal händelse i `alerts` vid första observationen i zonen. En ny händelse i samma zon kräver att kursen först lämnar den. Upprepade avslutstider ignoreras. Gränserna kan passeras mellan mätningarna utan att observeras.

Be om en bestämd aktie, hur länge den ska följas och om syftet är analys eller simulering. Agenten kan hålla reda på bevakningens id. Exemplet nedan visar indata till `watch_preview`, med Investor B och fiktivt kapital.

```json
{ "book": "5247", "minutes": 30, "login": "bankid", "mode": "paper", "capitalSek": 10000 }
```

- `observe` ger analys utan affärer. Utelämna då `capitalSek`. `paper` använder en separat fiktiv kassa på 1 000–1 000 000 kr.
- `public` använder den publika aktiesidan. Med `bankid` loggar du själv in hos Avanza i ett tillfälligt Chrome-fönster. Låt det vara öppet. Programmet känner igen inloggningen på knappen **Logga ut** och laddar aktiesidan självt. Denna inloggning är separat från `avanza-read`.
- En lokal process kör i 1–120 minuter från det att inloggningen är klar. Den behöver en vaken dator, Chrome och nätverk. Den läser visat pris ungefär var 1,5 sekund mellan sidladdningarna. Den hämtar en ny tidsstämplad analys från aktiesidan ungefär en gång per minut. Den synliga kursen i `display` saknar egen verifierad börstid. En lokal observationstid är ingen garanti för att priset är aktuellt.
- Processen fortsätter även om MCP-klienten kopplas från. Fråga efter status för att se utfallet. Inga externa aviseringar skickas och inga AI-anrop körs i bakgrunden. Varje bevakning har egen kassa och egen tidsgräns.
- En stängd marknad avslutar bevakningen. Vid för gammal eller obekräftad kurs väntar simuleringen. Vid ett avbrott kan status visa `interrupted`. Det är inte en kvittens på att processen är avslutad. Begär stopp, kontrollera läget och återstarta inte blint.

## Så beräknas analysen

Glidande medelvärden är aritmetiska medel av stängningskurser. RSI och ATR använder Wilders utjämning över 14 staplar. MACD använder exponentiella medelvärden över 12 och 26 staplar samt en signallinje över 9. Bollingerbanden utgår från 20 staplar och två standardavvikelser. Största nedgången räknas mellan stängningskurser från tidigare topp. Periodens förändring jämför första öppning med sista stängning. Det kan avvika från webbplatsens procenttal. Analysen kan innehålla en pågående stapel. Saknad historik ger tomma indikatorer.

Nyckeltal visas som Avanza rapporterar dem. Andelarna i `fundamentals` är kvoter. Fält med `Pct` eller `Percent` är procent. Grafen använder svensk tid och visar senaste avslut och hämtningstid var för sig.

## Så fungerar simuleringen

Ett köp kräver att SMA 5 korsar SMA 20 uppåt. Ett kors nedåt säljer hela den simulerade positionen. Vid historiskt test sker avslut tidigast vid nästa stapels öppning. Vid bevakning används ett nytt avslut efter signalen. Strategin använder enbart stängda, sammanhängande minutstaplar i SEK. Luckor fylls aldrig med påhittade kurser. En simulering får därför ge noll affärer.

Vid bevakning krävs dessutom öppen marknad, uttrycklig realtidsmarkering från Avanza och ett avslut som är högst 30 sekunder gammalt. Pris avläst från sidans text räcker inte. Modellen antar 0,10 procent i courtage, minst en krona, och 0,05 procent i ogynnsam prisrörelse per sida med avrundning i ören. Den använder högst 25 procent av startkapitalet per köp och tillåter högst tio avslut. Om det observerade värdet sjunker minst en procent från start görs ett simulerat säljförsök och körningen stoppas. Utfallet kan bli sämre än en procent. Kvarvarande position värderas vid sista observationen när tiden går ut. Spread, ködjup, skatt, delavslut och alla prisrörelser mellan observationerna modelleras inte.

## Kontrollera installationen

Kör `npm run check` och `npm run test:chrome`. De använder fiktiva svar. Med godkänd åtkomst kan du även köra `npm run check:site -- 5247 --tillstand` för ett separat lästest med riktig BankID-inloggning. Det öppnar översikten och innehaven, kontrollerar kopplingen lokalt och söker sedan upp aktien. Rapporten innehåller marknadsdata. Testet skriver inga kontouppgifter till terminalen.

Om du också har tillstånd att testa ordervyn kan du lägga till `--kontrollera-formular` sist i kommandot. Testet följer en exakt matchande köplänk för aktien och kontrollerar att fälten för antal och pris samt riktningsval och orderknapp är synliga. Det fyller inte i formuläret och trycker inte på någon knapp. Vyn stängs efter kontrollen.

**Riktig handel via BankID är inte aktiverad.** Bankens ordergranskning och kvittenser har inte verifierats. Ett formulär på en aktiesida är inte bevis på att en order har accepterats. Varken `avanza-market` eller `avanza-read` har verktyg för att skicka riktiga order. Den separata experimentella bankpanelen beskrivs i [bankläge](banklage.md).
