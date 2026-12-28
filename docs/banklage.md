# Bankläge

**Experimentell anslutning.** [Avanzas användarvillkor](https://www.avanza.se/sakerhet-villkor/anvandarvillkor.html) behöver kontrolleras innan du använder automatiska verktyg. Projektet har ingen verifierad överenskommelse med banken. Använd demot om du saknar särskilt tillstånd. Det gäller även läsning.

## Dela med Codex

[Koppla in läsläget en gång](klienter.md). Anslutningen `avanza-read` har fyra grundverktyg och [elva frågor om delade data](verktyg.md#portfölj).

| Verktyg      | Vad som händer                                                                                                                                               |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `connect`    | Öppnar en lokal delningsvy i Chrome. Avanza öppnas först när du bekräftar. Upprepade anrop visar befintlig status.                                           |
| `status`     | Visar `disconnected`, `pending`, `shared`, `failed` eller `unreachable`. Inga belopp.                                                                        |
| `portfolio`  | Hämtar en ögonblicksbild vid `shared`. `asOf` och `expires` är i UTC. `totalSek` är summan av kassa och innehav, som kan skilja sig från bankens kontovärde. |
| `disconnect` | Rensar delningen och stänger de tillfälliga fönstren.                                                                                                        |

Välj tillval före inloggning. Utan tillval delas ett enda valbart konto automatiskt om ägarflaggan är positiv. Om ägaruppgift saknas måste du själv välja kontot. Ett uttryckligt nej från banken utesluter det. Vid flerval markerar du kontona och bekräftar urvalet. Bevakningslistor gäller hela användaren. När tillvalet är valt kan programmet ta emot listsvar under inloggningen och kontovalet. Programmet letar självt efter bankens listlänk, meny eller flik. Om ett tillval misslyckas kan grunduppgifterna fortfarande läsas. Kontrollera `portfolio_quality`. `historyError` och `watchlistsError` kan visa `timeout` om inget godkänt svar kom i tid, `format` om svaret inte gick att tolka eller `read_failed` vid övriga läsfel. Ett misslyckat tillval är aldrig ett bekräftat tomt resultat.

**Datum** · Lämna båda fälten tomma för en synlig sida. Ett eget intervall får omfatta högst 186 kalenderdagar till och med i dag. Programmet försöker ställa in datumfiltren i bankvyn automatiskt. **Välj läsprov** fyller i de senaste 32 kalenderdagarna och markerar även listor och procentkontroll. Granska urvalet innan du ansluter. Varje vy omfattar högst 31 dagar och måste bekräftas av ett matchande svar. Vid tecken på bortfall kan intervall delas upp. Högst åtta vyer, 18 sekunders väntan på svar per vy och fyra minuter totalt. Du kan avbryta och dela det som gick att läsa. `ambiguous_account` betyder att en kontokoppling var oklar. `conflicting_rows` betyder att samma transaktion hade motstridiga uppgifter.

**Delhistorik** · Frivilligt vid eget datumval. Om bara bankens första svar kommer, med ett annat men överlappande intervall, kan läsaren visa den gemensamma delen. Både handelsdatum och källans datum måste ligga inom intervallet när de finns. Avbrott, nekat svar, oklara uppgifter och förlorad åtkomst ger ingen sådan reserv. Vid start med både `--read-checks` och `--allow-partial` är tillvalet förvalt och går att ändra före godkännandet.

**Lokal innehavskontroll** · Som ett separat tillval kan läsaren jämföra första valda kontots innehav med en redan öppen tabell i innehavsvyn. Inga nya sidor öppnas för kontrollen. Den kräver fullständig kontomatchning, samma instrument-id, antal och belopp i SEK. GAV och anskaffningsvärde jämförs separat om de finns. Själva kontrollen lämnar bara resultatkoder. De vanliga läsverktygen delar fortfarande uppgifter för de valda kontona.

Med `node src/codex.ts --read-checks --check-positions` är innehavskontrollen förvald. För att föreslå endast historik och listor utöver grunddelningen, använd `node src/codex.ts --read-checks --views-only`. Då förväljs varken procentskala eller synliga innehav. Du kan ändra alla val före godkännandet.

**Andra innehavsbilden** · Tillvalet `--repeat-positions` ihop med `--read-checks` föreslår en extra läsning i samma godkända delning. Inget extra besök görs om kontot saknar innehav. Programmet kräver samma konto, minst en gemensam orderbok och jämförbara instrument. Det jämför antal och marknadsvärde oberoende av ordning. Varken köp eller försäljning kan utläsas av en skillnad. Vid båda tillvalen kan även den andra tabellen användas för en saknad radkontroll.

**Lokal procentkontroll** · Gäller första valda kontot. I en separat översiktsflik kan programmet växla mellan perioder om knapparna hör till en enda identifierad tabell. Aktiv knapp, uppdaterad rubrik och nytt värde måste stämma överens. Programmet letar efter en entydig synlig kontorad i översikten. Det krävs två olika perioder med entydiga procentsatser och exakt kontomatchning. Maskerad identitet eller oklart format lämnar skalan obekräftad. Skicka inga siffror i chatten. Kontrollen går ut med delningen.

`connect` öppnar en egen delning per MCP-process om ingen manuell delning redan finns. `npm run connect` öppnar en gemensam lokal delning. Vid `unreachable` är frånkopplingen obekräftad. Stäng delningsfliken och kontrollera att processen avslutats. Läs om [åtkomst och utloggning](../SECURITY.md#delning-med-codex-via-bankid).

**Bevakningslistor är fortfarande experimentella.** Vid inloggat test fick `watchlists` timeout trots att transaktionerna kunde läsas. Om `watchlistsError` är `timeout` saknas ett verifierat svar i den tillåtna vyn. Det säger inget om antalet listor hos Avanza. Starta inte automatiskt en ny BankID-inloggning.

Vid `pending` visar `waitingFor` vilket steg som återstår.

| Steg          | Vad du gör                                                                                               |
| ------------- | -------------------------------------------------------------------------------------------------------- |
| `consent`     | Bekräfta i delningsfönstret om du har tillstånd.                                                         |
| `bank`        | Logga in hos Avanza. Programmet öppnar vyerna när inloggningen är klar.                                  |
| `overview`    | Vänta medan kontoöversikten laddas.                                                                      |
| `holdings`    | Kontolistan har kommit fram och programmet hämtar innehaven.                                             |
| `account`     | Välj egna konton i delningsfönstret. Vid flerval klickar du också på **Dela valda konton** under listan. |
| `extras`      | Vänta medan de valda tilläggsvyerna hämtas. Låt Avanza vara öppet tills delningen är klar.               |
| `dates`       | Programmet försöker ställa in datumfiltren. Du kan avbryta.                                              |
| `performance` | Programmet kontrollerar procentsatserna lokalt.                                                          |
| `lists`       | Programmet söker automatiskt efter en godkänd länk eller meny för befintliga listor.                     |

Med enbart listor syns `lists`. Tillsammans med historik kan det stå `extras`. Har banken redan svarat används den observationen. Annars får läsaren upp till 18 sekunder att hitta svaret i en tillfällig flik. [Avanzas produktnyheter](https://www.avanza.se/lar-dig-mer/produktnyheter.html) anger Marknad → Mina bevakningar. Den äldre guidelänken gav en felsida trots HTTP 200 och används inte längre. Inga listor skapas eller ändras.

`node src/codex.ts --read-checks --allow-partial --allow-visible-list` förväljer även delhistorik och synliga instrument-id. Båda tillvalen går att välja bort före godkännandet. Det sista kräver att listor också har valts. Saknas en entydig listtabell stannar läsningen utan innehåll.

Med `--read-checks` som lokalt startargument för `src/codex.ts` eller `src/share.ts` är läsprovet förvalt. Granska eller ändra förslaget i fönstret. Inloggning och delning förutsätter fortfarande ditt godkännande. En vanlig start förväljer ingenting. MCP-anrop kan inte välja detta startargument.

När knappen **Logga ut** syns hos Avanza öppnar programmet översikten och innehaven automatiskt. En utebliven vy får ett extra försök. Inloggning och de två grundvyerna har fyra minuter på sig. Tillvalen får sedan upp till 18 sekunder per vy. Vid fel 23 saknas översikten, vid 24 saknas innehaven och vid 25 saknas båda. Vid `failed` visar delningsvyn orsaken. Logga ut, stäng vyn och försök igen. Uppge bara felkoden vid felsökning. Bekräftelse, kontoval och felmeddelanden har var sin tidsgräns på tio minuter.

Om något innehav saknar motsvarande konto i översikten stoppas läsningen med fel 46. Fel 47 gäller dubbla positioner och fel 48 dubbla konto-id. Ett tomt konto med korrekt saldo bekräftar bara läsning av just det kontot.

För att ta bort kopplingen, koppla först från och kör sedan `codex mcp remove avanza-read`.

## Lokalt läsprov med resultatkoder

Förhandsvisa de 14 kontrollerna med `npm run check:portfolio`. Kommandot öppnar ingenting. Med särskilt tillstånd kan du välja ett av följande prov.

```powershell
npm run check:portfolio -- --run
npm run check:portfolio -- --views-only --run
```

Det första förbereder 32 dagar, delhistorik, befintliga listor, synliga listlänkar, procentkontroll och två läsningar av innehav. Det andra förbereder bara datum och listor utöver grundläsningen av konto och innehav. Granska och ändra tillvalen i Chrome innan du godkänner. Kontoval och BankID sker hos dig. Inga orderformulär öppnas.

Det första markerade kontot blir K1 vid flerval och används för procent och innehav. Om du tar bort det flyttas nästa val fram. **Procent kan prövas** betyder att det finns tillräckligt med skilda råvärden. Skalan kräver också en entydig matchning i den synliga vyn.

Terminalen visar steg och resultatkoder. Ett bortvalt eller saknat underlag kan ge `null`. `disconnected=true` innebär att den lokala sessionen rensats och att ingen portfölj längre går att läsa där. Provet stänger fönstren och startar aldrig om inloggningen. Använd det separata testet nedan om du själv vill granska belopp i terminalen.

## Lästest med BankID

Dubbelklicka på **Testa laslage.cmd** i Windows eller kör `npm run check:bankid` från en egen terminal. Du behöver Chrome och projektets beroenden. Efter en uppdatering kan du installera dem med `npm ci --ignore-scripts`. Testet stannar innan bankanslutningen. Standardvalet avslutar utan att kontakta Avanza.

1. Om du har tillstånd, öppna testet och kontrollera att inloggningen sker hos **www.avanza.se** i det tillfälliga Chrome-fönstret. Du startar själv inloggningen. Avbryt om uppgifterna i BankID inte motsvarar din egen inloggning. Dela inga koder, QR-bilder eller skärmbilder.
2. Låt de två vyerna laddas. Gå tillbaka till terminalen. Välj ett eget konto och jämför kontotypen, kassan och antalen för upp till fem visade innehav med samma konto hos Avanza. Ett tomt konto kan bara verifiera att listan är tom.
3. Logga ut hos Avanza. Bekräfta resultatet i terminalen. När testet avslutas stängs det tillfälliga Chrome-fönstret.

Ett enda tillgängligt konto visas direkt. Om det finns flera väljer du en maskerad rad med piltangenterna. Du behöver aldrig skriva ett kontonummer. De fyra siffrorna i visningen kommer från Avanzas interna konto-id och kan skilja sig från kontonumret. Testet utesluter uttryckligen nekade konton. En saknad ägaruppgift ger ingen handelsbehörighet. Vid läsfel kan du logga ut innan du avslutar testet.

Testet läser två JSON-svar som webbplatsen själv hämtar, för konton och positioner. De kan omfatta flera konton. Ingen separat inloggning, export av kakor eller kopiering av BankID-data behövs. MCP-klienten och servern körs i minnet med bara `status`, `account` och `holdings`. Ingen panel, sparad orderjournal eller AI-tjänst används. Jämförelsen visas i din terminal. Håll terminalen privat.

Testet avbryts om svaren saknas efter fyra minuter. Det kan bero på ändrat svarsformat eller att översikten inte har laddats. Ett positivt resultat verifierar den valda ögonblicksbilden genom MCP. Det verifierar varken anslutning över stdio, fortlöpande synkronisering, transaktioner eller handel. BankID-testet ger ingen annan klient tillgång till kontot.

## Separat banksession

Den här delen beskriver gränssnittet för en integration. Projektet tillhandahåller ingen drift eller handledning i att aktivera riktiga affärer. Läs [ansvar och kostnader](../ANSVAR.md). En giltig rätt att läsa är inte i sig en rätt att lägga order.

Den experimentella anslutningen förutsätter en egen terminal, separat lokal autentisering och ett eget konto. Varken lösenord, engångskod eller sessionsnycklar hör hemma i klientens konfiguration. Agenten ska inte kunna läsa terminalen, bankfönstret, panelens privata länk eller lokala filer. Läsläget exponerar inga orderverktyg.

### Gränssnitt för handelsgränser

Ingen orderbok är aktiverad i exempelfilen. Handel avvisas om gränser eller avgiftsreserv saknas.

| Fält                   | Innebörd                                                                                                                                                          |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `limits.books`         | Tillåtna orderboks-id som text, mellan 1 och 100 stycken                                                                                                          |
| `limits.sides`         | Tillåtna riktningar, `buy` och/eller `sell`                                                                                                                       |
| `limits.maxOrderSek`   | Högsta ordervärde i hela kronor före avgifter                                                                                                                     |
| `limits.maxDaySek`     | Högsta sammanlagda ordervärde under svensk kalenderdag                                                                                                            |
| `limits.feeReserveSek` | Positiv reserv i hela kronor vid köp. Krävs för bankhandel även i äldre konfigurationer. Välj utifrån dina avgifter. Exempelvärdet 99 är ingen courtageberäkning. |
| `limits.deviationBps`  | Högsta skillnad mot senaste avslut i baspunkter. 100 motsvarar 1 procent.                                                                                         |
| `sectors`              | Valfria egna branschnamn per orderboks-id. Exempel med fiktivt id är `{"1001": "Industri"}`.                                                                      |

För egna branscher i läsläge kan du skapa en fil med bara `sectors`. Lokala namn har företräde. Fördelningen utgår från tillgängliga positionsdata. Saknade branscher och länder stannar i gruppen Okänd. Viktningen är per innehavsvärde, utan kontanter.

### Orderlägen

| Läge     | Behörighet                                                                                                             |
| -------- | ---------------------------------------------------------------------------------------------------------------------- |
| `read`   | Endast läsning.                                                                                                        |
| `manual` | Ett inskickat förslag kräver ett separat mänskligt beslut i den lokala panelen.                                        |
| `auto`   | En klient med sessionsnyckeln kan skicka en riktig order inom de aktiverade gränserna utan godkännande av varje affär. |

Båda handelslägena kräver en separat bekräftelse vid start. De har enbart testats med simulerade banksvar. Oklar orderstatus kräver manuell avstämning direkt hos banken.

## Vad gränserna täcker

- Varje köp eller försäljning gäller hela aktier, SEK, limit och dagens datum i Stockholm. Bankläget kräver att `marketOpen` och `isRealTime` är sanna, `currentStatus` är `OPEN` och senaste avslut är högst 30 sekunder gammalt. Saknade uppgifter stoppar ordern. Demot tillåter 120 sekunder. Avgiftsreserven ska få plats i både kassan och det kreditfria köputrymmet vid köp.
- Servern kontrollerar belopp, prisavvikelse, orderbok, riktning, innehav vid försäljning och kreditfritt köputrymme vid köp. Öppna order i samma aktie blockerar nya order. Kontrollerna görs igen när ordern ska skickas.
- Ordervärdet är antal gånger limitpris. Dagsgränsen summerar båda riktningarna i den lokala journalen. Den tar inte hänsyn till courtage, eventuell prisförbättring, manuella affärer, andra installationer eller ändringar efter bankens kvittens. Den är ingen förlustgräns.
- En order kan tillkomma, ändras eller avslutas hos banken mellan kontroll och sändning. Undvik parallell handel på samma konto. Alla bankerbjudanden, kontotyper, handelsdagar och prissteg kan inte valideras lokalt.
- Historiken hämtar högst 1 000 transaktioner före kontofiltrering. Vid `possiblyTruncated` bör du minska datumintervallet. Verktyget visar högst 100 per sida. Skicka tillbaka `nextOffset` som `offset` för nästa sida.

## Vid avbrott

Tryck **Pausa handel**. Kontrollera order och avslut direkt hos Avanza, även efter timeout. Hantera makulering i bankens egen tjänst. **Skicka aldrig automatiskt en ersättningsorder.** Följ [rutinen för oklara svar](../SECURITY.md).
