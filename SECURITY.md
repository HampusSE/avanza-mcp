# Säkerhet och avbrott

Läs [kostnader och ansvar](ANSVAR.md). Fel och avbrott kan ge ekonomiska förluster. Använd aldrig en order som anslutningstest.

## Delning med Codex via BankID

- När `avanza-read` själv startar delningen väljer operativsystemet port på `127.0.0.1`. Port och slumpad nyckel ligger i `.local/codex-read-<uuid>.json` tills processen avslutas normalt. Isoleringen gäller per MCP-process. Flera chattar kan dela samma process. Program med läsrätt till filen kan använda nyckeln. Skydda projektmappen även med Windows filbehörigheter.
- Manuell start via `npm run connect` använder gemensam port 14173 och `.local/codex-read.json`. Lässervrar med åtkomst till installationen som ännu inte öppnat en egen delning kan använda den. Dela aldrig filerna. Om `disconnect` ger `unreachable`, stäng delningsfliken och kontrollera att processen avslutats.
- Klienten kan läsa de valda kontonas kassa, utveckling och innehav, inklusive instrument-id och inköpsuppgifter där de finns. Kontonamn och interna konto-id ersätts av lokala alias. Dela bara egna konton. Om banken saknar ägaruppgift måste du själv välja kontot. Transaktionssidan för valda konton och bevakningslistor för hela användaren kräver separata kryss före inloggningen. Om både listor och synliga rader är valda kan en entydig listtabell ge ett ofullständigt urval när inget listanrop observeras. Högst 1 000 rader granskas. Okänd sida, tvetydig tabell, nekat svar och formatfel stoppar denna reservväg. Listnamn, transaktionsbeskrivningar och bankens transaktions-id ingår inte i svaren.
- `--read-checks` förbereder tillval lokalt. Det godkänner varken delning, konto eller BankID. Kontrollera datumen och kryssrutorna före godkännande.
- Välj omfattning före inloggning. Efter godkännandet kan programmet ställa in datumfilter och öppna befintliga listor i en tillfällig läsflik. Okända och tvetydiga knappar lämnas orörda. Programmet läser godkända svar i den tillfälliga fliken. Interna transaktions-id används i minnet för avstämning före anonymisering. Lokal procentkontroll och jämförelse mot synliga innehav är frivilliga. Innehavskontrollen kräver första valda kontots fullständiga id och rätt instrumentlänk i samma synliga rad. Endast kategorier lämnar tabellkontrollen. Verktygen visar originalvärden och tolkningsgrund för delade perioder.
- En andra innehavsläsning kräver eget tillval och sker inom samma delning. Den öppnar den ordinarie innehavsvyn en gång, utan eget API-anrop. Endast jämförelsens status delas. Procentkontrollen kan växla period i en separat läsflik. Läsaren kräver att knapparna styr den identifierade kontotabellen.
- Tabellkontroll av historik lämnar ingen skärmtext eller antal för andra konton. Kända listsvar måste vara JSON. Nekad läsning eller avvisad källa får inte aktivera reservläsningen av synliga länkar.
- Delningen upphör efter högst 15 minuter, när du stänger delningsfliken eller vid `disconnect`. Utloggning hos Avanza är separat. Logga ut efter hämtningen. Tidigare svar i chatten finns kvar efter frånkoppling.
- Banken öppnas i ett tillfälligt Chrome-fönster. Använd bara fönstret för inloggning och läsning. Lässervern saknar orderverktyg. Den skyddar inte mot andra program som kan styra webbläsaren.

## Lokalt prov utan delning

`npm run check:portfolio` visar planen utan nätanrop. Med `--run` krävs ett lokalt godkännande före BankID. Välj bara egna konton. Läsningen sker i tillfälliga Chrome-fönster. Resultatkoder kan visa om en viss typ av transaktion finns eller om ett konto saknar innehav. Håll även det protokollet privat. Provet startar ingen MCP-server och publicerar ingen kanal för delning. Vid avslut rensas sessionen. En ny körning kräver nytt godkännande.

## Marknadsbevakning

`avanza-market` använder en separat Chrome-session. Vid inloggad bevakning loggar du själv in på www.avanza.se. Konton, kakor och BankID-koder ingår inte i bevakningens resultat. Verktyget försöker stänga det tillfälliga fönstret vid avslut. Kontrollera att du är utloggad om processen avbryts.

Lokala planer, senaste analys och fiktiva affärer ligger i `.local/market/`. Vid nästa förhandsgranskning tas bevakningsfiler äldre än ett dygn bort. Använd `watch_stop` för varje aktiv bevakning innan du avinstallerar. Att avsluta en chatt stoppar inte nödvändigtvis en bevakning. Den här servern kan varken skicka eller makulera bankorder.

## När banken inte svarar

1. Pausa nya order. Om panelen är borta, stoppa servern med Ctrl+C. En redan påbörjad sändning eller order hos banken kan fortfarande gå igenom.
2. Öppna Avanza direkt. Kontrollera öppna order, delavslut och avslut mot aktie, riktning, antal, pris, tid och eventuellt ordernummer.
3. En order med status `unknown` blockerar nya order. Om utfallet fortfarande är oklart, låt spärren ligga kvar. Ta hjälp av banken. Att en order saknas i listan över öppna order är inget bevis på att den avvisades.
4. När du vet utfallet, välj **Orderjournal → Stäm av order**. En avstämd order behåller sitt reserverade belopp i dagsgränsen. Avstämningen skickar ingen ny order och häver ingen manuell paus.

Servern sparar `sending` innan den anropar banken. Om processen avbryts blir den posten `unknown` vid nästa start. Återanvänd samma lokala id för statuskontroll. Skapa inte om ordern efter en timeout. Servern skickar aldrig om ett bankanrop automatiskt. Banken har ingen verifierad garanti för idempotens i den här integrationen.

## Skydda din session

- Panelen lyssnar på 127.0.0.1. Port 14171 är demo och 14172 bankläge. Ingen extern webbtjänst behövs för demot. Använd aldrig en publik tunnel till panelen.
- Panelens länk är en hemlighet. Den visas i terminalen och tas bort ur adressfältet efter sidladdning. Öppna originallänken igen efter en omladdning. Dela inte terminalbilder, loggar eller länken med agenten.
- Ge bara agenten tillgång till MCP-verktygen. En agent som kan styra din webbläsare eller terminal, ändra koden eller läsa lokala filer kan kringgå den avsedda separationen. Använd en betrodd dator, skydda projektmappen med operativsystemets behörigheter och håll agenten isolerad. Kör inga obetrodda projekt med samma behörigheter.
- Användarnamn, lösenord, engångskod och bankens sessionsuppgifter sparas inte av appen på disk. MCP-klienten får strukturerade svar från det valda kontot. Banken kan skicka uppgifter om flera konton till servern, som filtrerar dem lokalt. Din AI-leverantör kan få innehav, order, transaktioner och kontots fyra sista siffror.
- `.local/` innehåller agentens lokala sessionsnyckel och okrypterade SQLite-journaler med order. Kontots id ingår i filnamnet i bankläge. Den mappen och `avanza.local.json` ignoreras av Git. Undvik delade mappar och molnsynkning. Radera eller återställ aldrig journalen för att häva en spärr eller nollställa gränser.
- Alla klienter i en session delar handelsgränser. Ett program med samma lokala rättigheter som användaren kan läsa agentnyckeln. En ny start byter nycklar och ogiltigförklarar tidigare orderförslag.
- Rapportera säkerhetsfel privat till projektägaren. Använd bara påhittade värden i exempel och tester.
