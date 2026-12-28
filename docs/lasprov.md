# Läsprov utan BankID

## Helt lokalt

`npm run check:readiness` kör typkontroll, formatering, Node-tester och Chrome mot påhittade svar. Protokolltesterna använder egna tillfälliga kataloger. Ingen bevakning startar. Kör efter varje ändring av en läsvy. Kontrollera även att avbrutna och hoppade tester är noll.

För de 19 ursprungliga kontrollerna utanför börstid finns `npm run check:closed`. Urvalet bygger på kontroll-id i testnamnen. Behåll id när ett prov byter namn. Två isolerade Chrome-simuleringar testar listläsning och städning. Verklig stabilitet kräver två separata godkända prov mot samma synliga medlemskap.

### Kontrollräkna egna testfall

Skicka ett JSON-objekt på standard in. Verktyget läser inga filer, ansluter inte till banken och sparar inget resultat. Använd påhittade underlag i terminalen eftersom skalet kan spara kommandon.

```powershell
'{"operation":"gain","start":10000,"end":15000,"external":[5000],"complete":true}' | npm run --silent check:figures
'{"operation":"xirr","flows":[{"date":"2025-01-01","ore":-10000},{"date":"2026-01-01","ore":11000}],"complete":true}' | npm run --silent check:figures
'{"operation":"dividendNet","gross":10000,"withheld":1500,"linked":true,"currency":"SEK"}' | npm run --silent check:figures
```

| Val           | Underlag och tolkning                                                                                                                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gain`        | Start, slut och externa nettoflöden i heltalsören. Insättning positiv. Kräver avstämda flöden.                                                                                                                                        |
| `twr`         | `interval` med `from` och `to` samt `parts` med samma datumfält och `rate` som kvot. Delperioderna måste mötas vid samma gräns.                                                                                                       |
| `xirr`        | Pengaviktad årstakt som kvot med 365 dagar per år. Insättning negativ ur spararens perspektiv. Räkna med slutvärdet som positivt flöde. Kräver en teckenväxling efter summering per datum och en lösning inom det stödda intervallet. |
| `dividendNet` | `gross` och `withheld` i ören. Kräver styrkt koppling mellan brutto och skatt.                                                                                                                                                        |
| `saleGain`    | `proceeds`, `cost`, `fee` i ören, `currency` lika med `SEK` och `feeIncluded` som anger om avgiften ingår i försäljningsbeloppet. Använd null för okänd kostnad eller avgiftshantering.                                               |

`complete` och `linked` är uttryckliga uppgifter från den som räknar. En infångad transaktionssida räcker inte för att styrka dem. Kontrollräkningen skriver aldrig tillbaka ett värde till portföljen.

`reversal` stämmer av en ursprungsrad mot uttryckligen länkade återföringar i ören. Använd enbart lokala alias i samma underlag. [Historiktestet](../tests/history.test.ts) visar formatet. En dubblett, fel referens, annat konto eller större återföring än ursprungsbeloppet stoppar beräkningen. Verktyget försöker aldrig härleda länkarna ur belopp eller fritext.

### Rapportsiffror

Ange `operation` och en lista `points` enligt [schemat](../src/statements.ts). [Testfallen](../tests/statements.test.ts) visar kvartal, tillväxt, rörelsemarginal, balansavvikelse, rullande år, P/E och substansrabatt. Exempel för ett fristående kvartal

```json
{
  "operation": "quarter",
  "points": [
    {
      "book": "123",
      "year": 2026,
      "quarter": 1,
      "date": "2026-03-31",
      "field": "netSales",
      "value": 5,
      "currency": "SEK",
      "scale": "million",
      "scope": "group",
      "basis": "year_to_date",
      "onlyEstimate": false
    }
  ]
}
```

Ange samma valuta, enhet, koncernavgränsning och aktieslag. `date` är jämförelsedatum. Uppgifter per aktie kräver uttrycklig kontroll av split. `null` och en orsakskod betyder att resultatet inte gick att styrka. Tjänsten gissar inga enheter från Avanzas nyckeltalsserier. [Periodkontrollen i MCP](verktyg.md#flera-perioder-vid-samma-inloggning) kan köras vid nästa separata bolagsprov.

Resultatet från rapportkontrollen visar de kontrollerade punkterna i `inputs`. `returnOnEquity` använder rullande tolv månaders resultat och medelvärdet av ingående och utgående eget kapital ett år isär. Detta är en förenklad kontroll. Exempelvis använder [Avanza Bank Holding](https://investors.avanza.se/files/mfn/7330d528-1e07-428c-aa0c-2719f6e778c9/avanza-bank-holding-ab-publ-bokslutskommunike-2025.pdf#page=31) kvartalsbalanser i sin egen definition. `liabilitiesToEquity` delar samtliga skulder med eget kapital på samma balansdag. `equityRatio` visar eget kapital i procent av tillgångarna.

### Rapportdag och periodslut

`reportCheck` i [check:figures](../src/check-figures.ts) jämför ett mått åt gången. Följ [schemat](../src/report-check.ts) och [exemplen](../tests/report-check.test.ts). Ange balansdag eller periodslut i `reference.date` och vid behov en oberoende bekräftad publiceringsdag i `reference.published`. `dateBasis` anger vilken dag som stämde. Ange okända enheter, skala och koncernavgränsning som `null`. Vid `unverified` visar `rawWithinRounding` bara om talen ligger inom angiven avrundning. `value` förblir okänt. Använd aldrig en uppskattning som utfall.

I provet med Volvo B den 27 december 2026 sammanföll Avanzas datum för de senaste tre perioderna med rapporternas publiceringsdagar. [Bokslutet](https://www.volvogroup.com/content/dam/volvo-group/markets/master/investors/reports-and-presentations/interim-reports/2025/volvo-group-q4-2025-eng.pdf) publicerades [28 januari 2026](https://www.volvogroup.com/en/news-and-media/events/2026/jan/fourth-quarter-and-full-year-2025.html) och [tredje kvartalet](https://www.volvogroup.com/content/dam/volvo-group/markets/master/news/2026/oct/5449150-volvo-group---report-on-the-third-quarter-2026.pdf) publicerades [23 oktober 2026](https://www.volvogroup.com/en/news-and-media/events/2026/oct/third-quarter-2026.html). Tabellen visar referenser från koncernrapporterna. Balansposter avser sista dagen, även i den rullande serien.

| Period                              | Resultat per aktie, kr | Tillgångar, Mkr | Skulder inkl. avsättningar, Mkr | Kassaflöde från löpande verksamhet, Mkr |
| ----------------------------------- | ---------------------: | --------------: | ------------------------------: | --------------------------------------: |
| 2025                                |                  16,94 |         648 590 |                         470 113 |                                  45 595 |
| Kvartal 3, 2026                     |                   5,29 |         706 345 |                         514 922 |                                  10 440 |
| Tolv månader till 30 september 2026 |                  19,21 |         706 345 |                         514 922 |                                  51 467 |

Koncernens tillgångar minus eget kapital på 178 477 respektive 191 423 Mkr ger tabellens skulder. Rullande kassaflöde är 24 179 Mkr för sista kvartalet 2025 plus 27 288 Mkr för de första nio månaderna 2026. Se sidorna 19–20, 23–24 och 27 i båda rapporterna.

Om råbeloppen läses som kronor stämmer 11 av 12 tal numeriskt. För 2025 motsvarar `operatingCashFlow` då 28 584 Mkr. Det avviker både från 45 595 Mkr för den löpande verksamheten och från Volvos eget mått _Operating cash flow_ på 20 135 Mkr. Definition, skala och koncernavgränsning kunde inte styrkas i Avanzas svar. Bolagets balansidentitet får därför inte användas för att fylla ut saknade bankfält.

### Kontroll av kassaflöde mellan perioder

Med `operatingCashFlow` i `metricsByPeriod` jämför [kassaflödeskontrollen](../src/cash-flow.ts) ett och samma fält i samma grupp från ett enda svar. Den testar senaste utfallsåret mot rullande år i fjärde kvartalet och summan av dess fyra kvartal. Ett senare rullande år jämförs separat med de fyra kvartal som slutar där. Bara faktiska utfall får ingå. Inget värde hämtas från andra bolag eller fält.

Som jämförelse visar Volvokoncernens rapporter följande för kassaflöde från den löpande verksamheten i Mkr. Beloppen är publicerade i hela miljoner. Summering av avrundade delperioder kan ge en liten differens.

| Period                           | Kvartalsbelopp i ordning         |  Summa | Rapporterat eller härlett |
| -------------------------------- | -------------------------------- | -----: | ------------------------: |
| 2025                             | 6 457 + 6 146 + 8 814 + 24 179   | 45 596 |                    45 595 |
| Oktober 2025 till september 2026 | 24 179 + 10 635 + 6 213 + 10 440 | 51 467 |                    51 467 |

Källor för kvartalsbeloppen är [första kvartalet](https://www.volvogroup.com/content/dam/volvo-group/markets/master/investors/reports-and-presentations/interim-reports/2026/volvo-group-q1-2026-eng.pdf#page=22), [andra kvartalet](https://www.volvogroup.com/content/dam/volvo-group/markets/master/investors/reports-and-presentations/interim-reports/2026/volvo-group-q2-2026-eng.pdf.coredownload.pdf#page=23) och [tredje kvartalet 2026](https://www.volvogroup.com/content/dam/volvo-group/markets/master/news/2026/oct/5449150-volvo-group---report-on-the-third-quarter-2026.pdf#page=23) inklusive jämförelsetal, samt [bokslutet 2025](https://www.volvogroup.com/content/dam/volvo-group/markets/master/investors/reports-and-presentations/interim-reports/2025/volvo-group-q4-2025-eng.pdf#page=23). Kontrollera koncernens kolumn. Kontrollen gissar aldrig att en viss differens beror på avrundning.

För Volvo B gav bankens `operatingCashFlow` samma råsumma för helår 2025, rullande år vid fjärde kvartalet och fyra separata kvartal. Ett oberoende prov med `npm run check:figures` och `operation=flowBasis` visade ändå `mixed_basis`.

| Kvartal | Råtal delat med en miljon | Från den löpande verksamheten, Mkr | Volvos Operating cash flow, Mkr |
| ------- | ------------------------: | ---------------------------------: | ------------------------------: |
| 2025 Q1 |                       506 |                              6 457 |                             506 |
| 2025 Q2 |                       403 |                              6 146 |                             403 |
| 2025 Q3 |                     3 496 |                              8 814 |                           3 496 |
| 2025 Q4 |                    24 179 |                             24 179 |                          15 730 |
| 2026 Q1 |                    10 635 |                             10 635 |                           4 376 |
| 2026 Q2 |                     6 213 |                              6 213 |                             319 |
| 2026 Q3 |                    10 440 |                             10 440 |                           5 164 |

Första tre kvartalen 2025 matchar alltså ett annat mått än fjärde kvartalet. Beloppen är förenliga med ett byte av definition. Orsaken och enheten är obekräftade. Använd inte 28 584 Mkr som jämförbart årsbelopp. Rullande år till september 2026 matchar samma referensrad i samtliga fyra kvartal.

[Exemplet med fyra kvartal](../tests/cash-flow.test.ts) anger orderbok, år, kvartal, utfall, två referensmått, rapportvaluta, decimaler och en enda antagen faktor. `consistent_pattern` anger samma numeriska mönster genom hela perioden. `inconclusive` betyder att en entydig matchning saknas. Överlappande kvartal, olika orderböcker och estimat stoppar kontrollen. Varken `flowBasis` eller `cashFlowChecks` kan verifiera enhet eller definition på egen hand.

I rapporten för [Q3 2026](https://www.volvogroup.com/content/dam/volvo-group/markets/master/news/2026/oct/5449150-volvo-group---report-on-the-third-quarter-2026.pdf#page=23) är `Operating cash flow` 5 164 Mkr. Det är en tidigare delsumma än `Cash flow after net investments` på 5 401 Mkr. Fältet `afterInvestment` i `flowBasis` avser här den första delsumman. Använd den andra i `statementAudit`.

### Balans och förändring i likvida medel

`statementAudit` i `npm run check:figures` kontrollerar heltal i samma valuta, skala och rapportavgränsning. Se [indata](../src/statement-audit.ts) och [körbara exempel](../tests/statement-audit.test.ts). Ange publicerade poster med tecken och använd `null` om en post saknas. Skulderna i detta schema anges exklusive de avsättningar som redovisas separat. Investeringsflödet är skillnaden mellan kassaflödet efter nettoinvesteringar och flödet från löpande verksamhet. Finansieringsflödet härleds från förändringen före valutaeffekt och kontrolleras mot en egen lista med delposter. Avvikelser redovisas i rapportens enhet.

I [Volvokoncernens rapport för Q3 2026](https://www.volvogroup.com/content/dam/volvo-group/markets/master/news/2026/oct/5449150-volvo-group---report-on-the-third-quarter-2026.pdf#page=19) stämmer balansidentiteten både 31 december 2025 och 30 september 2026. Kassan vid kvartalets början stämmer med [rapporten för Q2](https://www.volvogroup.com/content/dam/volvo-group/markets/master/investors/reports-and-presentations/interim-reports/2026/volvo-group-q2-2026-eng.pdf.coredownload.pdf#page=23). [Kassaflödestabellerna för kvartalet och januari–september](https://www.volvogroup.com/content/dam/volvo-group/markets/master/news/2026/oct/5449150-volvo-group---report-on-the-third-quarter-2026.pdf#page=23) ger följande avstämning i Mkr.

| Period            | Löpande | Investeringar, härlett | Finansiering, härlett | Finansiering, delposter | Utgående kassa minus beräknad |
| ----------------- | ------: | ---------------------: | --------------------: | ----------------------: | ----------------------------: |
| Q3                |  10 440 |                 −5 039 |                 1 416 |                   1 414 |                             0 |
| Januari–september |  27 288 |                −24 829 |               −23 441 |                 −23 441 |                             1 |

Differenserna behålls utan antagen orsak. Underlaget gäller rapporterna. Enhet, avgränsning och alla motsvarande bankfält måste styrkas separat.

### Omsättning och nettoresultat

I ett andra prov med Volvo B gav `sales` och `netProfit` följande belopp när råtalen delades med en miljon. Alla sex värden stämmer numeriskt med rapporternas belopp för koncernen under antagandet att råtalen är kronor. Inga bekräftade enhetskoder följde med. Årsetiketten var `FULL_YEAR`. Fälten ska inte automatiskt tolkas som rörelseresultat eller resultat hänförligt enbart till moderbolagets ägare.

| Period                          | Omsättning, Mkr | Periodens resultat, Mkr |
| ------------------------------- | --------------: | ----------------------: |
| 2025                            |         479 183 |                  34 707 |
| 2026 Q3                         |         119 525 |                  10 768 |
| Rullande år till september 2026 |         480 366 |                  39 073 |

Det rullande året består av [fjärde kvartalet 2025](https://www.volvogroup.com/content/dam/volvo-group/markets/master/investors/reports-and-presentations/interim-reports/2025/volvo-group-q4-2025-eng.pdf#page=17) plus [första nio månaderna 2026](https://www.volvogroup.com/content/dam/volvo-group/markets/master/news/2026/oct/5449150-volvo-group---report-on-the-third-quarter-2026.pdf#page=18). Omsättningen blir 123 803 + 356 563 och resultatet 9 614 + 29 459 Mkr. Bankens separata kvartalsserie motsvarar i stället 9 615 + 29 458 Mkr. Differenserna tar ut varandra. Varken det avvikande kvartalet eller en saknad publiceringsdag för det får korrigeras automatiskt.

### Historisk split

För Saab B, orderbok 5401 på XSTO, gav `stock_research` 151,90 kr den 29 december 2023 i historiken. [Ålandsbankens årsrapport](https://assets.alandsbanken.com/pdf/Koncern_Fonder_arsrapport_2023_FI.pdf#page=62) visar 607,60 kr före [Saabs split 4:1](https://www.saab.com/investors/the-share/41-share-split). Resultat per aktie före utspädning för 2023 var 25,44 kr i [årsrapporten 2023](https://www.saab.com/globalassets/corporate/corporate-governance/annual-general-meeting/2024/en-post/appendix-4-a---saab-annual-and-sustainability-report--2023.pdf) och 6,36 kr i det omräknade jämförelsetalet i [årsrapporten 2024](https://www.saab.com/globalassets/corporate/corporate-governance/annual-general-meeting/2025/sv-post/bilaga-4-a-saabs-ars-och-hallbarhetsredovisning-2024.pdf). Både kursen och resultatet per aktie är därmed förenliga med samma faktor i det här stickprovet. Använd aldrig ett senare publicerat utfall som om det varit känt på kursdagen.

### Direkta och indirekta innehav

`exposure` tar en lokal observation med `asOf`, `direct` och `funds`. För varje fond anges orderbok, vikt, rapportdatum och rader med andelar i procent. [Testfallen](../tests/exposure.test.ts) visar format och kontrollsummor. Skicka bara uttryckligen valda publika id till marknadsservern. Själva kontrollräkningen gör inga nätanrop.

Gruppera på ISIN eller styrkt orderboks-id. Två aktieslag förenas aldrig på namn. Summera identifierad vikt, okänd del och vikt utanför urvalet till 100 procent. Rapportbidrag visas med egna datum. En fond räknas en gång. [Jämförelsen mellan två bilder](../src/position-changes.ts) är en separat lokal funktion med återkontroll av giltighet. Den sparar inga bilder och exponeras inte via MCP.

## Publikt prov under handel

```powershell
npm run check:market -- 5247
npm run check:market -- 5247 --run
```

För ett tillfälligt passagetest på ett instrument kan `--level=100` läggas före ett eventuellt `--run`. Utan `--run` visas bara planen. En passage kräver två färska observationer på var sin sida av gränsen eller fram till gränsen. Ett avbrott bryter följden. Testet visar högst en passage och skickar inga aviseringar.

Första raden förhandsvisar provet utan hämtning. Den andra kräver tillstånd att läsa publika data. Välj ett till tre unika orderboks-id för vanliga aktier på XSTO i SEK. Tre omgångar med tio sekunders paus mellan omgångarna, högst nio sidläsningar. Ingen automatisk omstart, ingen inloggning och ingen sparad bevakning. Om provet avbryts kan en pågående sidläsning behöva avslutas.

Kalendern gäller [Nasdaq Stockholm Main Market, Equities](https://www.nasdaq.com/european-market-activity/trading-hours?market=stockholm) 2026–2027 i svensk tid. Ordinarie tid är 09.00–17.30 och halvdagar 09.00–13.00. Provet undviker de sista fem minuterna. Förnya både helgdagar i `opening.ts` och halvdagar i `trading-hours.ts` inför nästa kalenderår. Okänt år blockerar provet.

`observed_realtime` kräver två olika färska avslutstider i rätt session, öppen marknadsstatus och Avanzas realtidsflagga. En enskild nyligen uppdaterad nivå i orderdjupet räcker inte. `complete` kräver dessutom färska observationer i samtliga planerade omgångar. `coveredMinutes` räknar distinkta minuter med prov, inte sammanhängande täckning. `longestWithoutFreshSampleMs` mäter tid mellan prov och inkluderar intervallets ytterkanter. Ett kort stickprov bevisar inte kontinuerlig leverans.

`npm run check:market -- 5247 --extended` förhandsvisar ett längre prov för en aktie. Lägg `--run` sist för att starta det under handel. Bara ett komplett kortprov inom två minuter tillåter fem ytterligare observationer med 60 sekunders mellanrum, totalt högst åtta omgångar inom åtta minuter. `depth` har egen tidsstämpel, ålder och kvalitetsbedömning. Samma avslut tre gånger ger `insufficient` och `complete=false`. Olika priser på samma tidsstämpel ger `price_conflict` och blockerar passage.

Jämför `depth.visibleTop` med `depth.timing`. `same_top` kräver att högsta köppris, lägsta säljpris och båda volymerna stämmer. Det kan även ett gammalt orderdjup göra. Den separata funktionen `compareQuotes` behöver två skilda observationer för samma aktie i SEK, samma avslutstid under handel och högst tio sekunder mellan avläsningarna. Den startar ingen inloggning och kan inte ensam bevisa hur de två observationerna hämtades.

## Nästa inloggade kontroll

För ett [lokalt läsprov med resultatkoder](banklage.md#lokalt-läsprov-med-resultatkoder) utan MCP-delning, förhandsvisa först med `npm run check:portfolio`. Följande steg gäller i stället prov med ordinarie MCP-delning.

1. Kontrollera rätt serverversion och frånkopplad status. Välj [tillval och konton lokalt](banklage.md). Använd **Välj läsprov** för att förbereda två intervall utan manuell datumväxling.
   Tillvalet **Tillåt delhistorik** innebär att en begränsad del av första sidan kan visas om intervallen överlappar. Det krävs ett separat val även när läsprovet har valts. Bekräfta att `partial_page` aldrig märks som en fullständig period.
2. Låt programmet kontrollera perioder och listor. Samla bara kontroll-id och resultatkod. Vid saknad källa, behörighetsfel eller ofullständigt intervall behåll markeringen. Starta inte om inloggningen automatiskt.
3. Koppla från, verifiera status och nekad läsning. Bolagets nyckeltal kräver en separat session. Marknadsprovet ovan kan köras oberoende av båda.

## När en läsvy förändras

| Observation                           | Kontroll före nytt liveprov                                                                                                                                                                                                                                 |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inget känt listsvar trots laddad sida | [Chrome-proven](../tests/browser.ts) skiljer avsaknad av mål, tvetydiga knappar, laddad sida, saknat svar och felstatus. Endast ett godkänt inloggat prov kan visa hur den riktiga vyn ser ut. Använd aldrig en oprövad adress som reserv.                  |
| Fel period eller okänd procentskala   | Testa två märkta fält, felaktiga fält och bankens källintervall. En synlig rad för rätt konto och två olika entydiga periodvärden krävs för kontroll av procentskala.                                                                                       |
| Motstridiga annulleringar             | [Historikproven](../tests/history.test.ts) testar båda ordningarna och konflikt mellan två sidor. Bekräfta att ingen summa skapas.                                                                                                                          |
| Läsning direkt efter frånkoppling     | Kör [protokollprovet](../tests/codex.test.ts). Delningen ska vara borta före kvittens.                                                                                                                                                                      |
| Kalender eller substansvärde saknas   | [Publika formatprov](../tests/research.test.ts) och [felmatrisen](../tests/view-matrix.test.ts) skiljer tomt, saknat, ogiltigt och delvis läsbart. Bevara resultatet från varje försök. En tillfällig laddningsstörning kan kräva ett separat publikt prov. |
| Uppgifter saknas för ett av två bolag | Testa separata orderböcker och isolerade flikar. Kontrollera period, estimat och saknade datum per serie.                                                                                                                                                   |

Vid ändrat format, lägg till det minsta fiktiva exempel som återskapar felet. Kör `npm run check:readiness` och kontrollera Windows och Ubuntu i GitHub Actions. Vid byte av MCP-SDK, kör även testerna för stödda protokollversioner och verktygslistor. Granska handelskalendern innan ett nytt år tas i bruk. Inga schemalagda bankanrop behövs.
