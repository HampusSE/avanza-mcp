# Koppla in en AI-assistent

[Hämta och installera projektet](../README.md#prova-utan-konto). Du kan ha flera MCP-servrar i samma klient. Kontrollera alltid vilken server som svarar, särskilt när du växlar mellan demot och en riktig portfölj.

## Koppla din agent till demot

Starta `npm run demo` i projektmappen. Öppna den privata länken som visas i terminalen och håll den för dig själv. Den som har länken kan godkänna simulerade order. Låt processen vara igång. Med Ctrl+C avslutar du den.

Kör följande i en andra terminal i samma mapp.

```sh
npm run config
```

Kommandot skriver ut färdiga inställningar med absoluta sökvägar för din dator. Välj **ett** alternativ.

- **[Codex](https://developers.openai.com/codex/mcp/)** eller **[Claude Code](https://code.claude.com/docs/en/mcp)**. Kör raden för din klient och öppna en ny agentsession.
- **[Claude Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers)** eller **[Gemini CLI](https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md)**. Lägg till den utskrivna posten under `mcpServers` i klientens konfiguration. Behåll andra servrar och starta om klienten.

Börja med `status` på `avanza-demo`. Svaret ska innehålla `environment: demo`. Starta om MCP-klienten när du startar om panelen. Varje session får en ny nyckel.

**Anslutningen är lokal via stdio.** ChatGPT på webben har ingen direkt anslutning till den här servern. Panelen är privat och ska aldrig exponeras genom en tunnel. Läs om [ChatGPT:s anslutningssätt](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt).

## Så fungerar testkontot

Anslutningen `avanza-demo` returnerar `environment: demo`. I manuellt läge går ett giltigt förslag till `pending` och väntar på ett separat beslut. Ett förslag förfaller efter två minuter. Kassa och innehav ändras först vid ett simulerat avslut. Ett avslag ska lämna båda oförändrade.

## Välj läge

| Kommando                   | Behörighet i demot                                                           |
| -------------------------- | ---------------------------------------------------------------------------- |
| `npm start`                | Läsläge. Inga orderverktyg visas.                                            |
| `npm run demo`             | Varje order kräver ett beslut i din panel.                                   |
| `npm start -- --mode auto` | Agenten får skicka simulerade order inom gränserna efter förhandsgranskning. |

Endast ett demoläge kan köras åt gången. Automatisk handel kräver fortfarande att en agent anropar verktygen. Servern startar ingen strategi i bakgrunden.

**Riktigt konto** kräver särskilt tillstånd. [Avanzas användarvillkor](https://www.avanza.se/sakerhet-villkor/anvandarvillkor.html) behöver kontrolleras före automatisering. Använd demot om du saknar tillstånd. Det finns ett separat [lästest med BankID](banklage.md#l%C3%A4stest-med-bankid) utan orderverktyg.

## Verktyg för demo och bankpanel

| Verktyg                         | Funktion                                                |
| ------------------------------- | ------------------------------------------------------- |
| `status`, `account`             | Miljö, behörighet, utnyttjad dagsgräns, konto och kassa |
| `holdings`, `allocation`        | Positioner samt fördelning per bransch eller region     |
| `transactions`                  | Datumintervall och sidvis historik                      |
| `search_stocks`, `quote`        | Aktiesökning och senaste avslut med tidsstämpel         |
| `orders`, `order_status`        | Öppna order, journal och status per lokalt id           |
| `preview_order`, `submit_order` | Kontrollera förslag och använd förslagets id en gång    |

Belopp med suffixet `Ore` är heltal i öre. `limitSek` är priset per aktie som text i kronor, med högst två decimaler. Region bygger på marknadens landkod. Branscher kan saknas och visas då som **Okänd**. Verktyget analyserar inte fonders underliggande innehav.

## Felsökning

| Vad händer?                                        | Kontrollera först                                                                                                               |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Assistenten ser inga verktyg                       | Kör `npm run config` i projektmappen igen. Jämför sökvägen med den i klienten. Öppna en ny chatt när anslutningen är omstartad. |
| Panelen är igång men assistenten får inget svar    | Startade du om panelen? Starta också om MCP-klienten så att den läser den nya nyckeln.                                          |
| Du hittar inget verktyg för att lämna orderförslag | Kontrollera `status`. Starta demot med `npm run demo` för manuell granskning. Marknads- och lässervrarna saknar orderverktyg.   |
| Kassan visar ett annat belopp                      | Demot sparar redan godkända testorder. Kontrollera historiken innan du försöker igen.                                           |

[Tillbaka till startsidan](../README.md) · [Läs om avbrott och säkerhet](../SECURITY.md)
