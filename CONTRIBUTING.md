# Bidra till Avanza MCP

Ett bra första bidrag är en fråga som demot borde kunna svara på. Beskriv vad du försökte göra, vilket svar du fick och vad du hade väntat dig. Utgå gärna från Fjällverk B eller något av de andra påhittade bolagen.

**Använd bara demodata i offentliga ärenden.** Utelämna loggar, skärmbilder från banken, adresser till panelen, nycklar och uppgifter om riktiga konton. Läs [säkerhetsguiden](SECURITY.md) om du har hittat ett säkerhetsfel.

## Innan du skickar kod

1. Installera Node.js 24.14 eller senare, npm och Chrome. Kör `npm ci --ignore-scripts`.
2. Beskriv hur felet går att upprepa. Lägg gärna till ett test med påhittade data.
3. Kör `npm run check:readiness`. Kontrollera ändringen med `git diff` och se till att bara avsedda filer följer med.

## Så fungerar testerna

För mer information om testflödet, se [läsproven](docs/lasprov.md). Kör `node src/codex.ts --read-checks` om du vill förbereda lässerverns redigerbara förslag för 32 kalenderdagar, listor och procentkontroll. En vanlig anslutning har alla tillval avstängda.

Kör `npm run check:readiness` för hela den lokala testsviten inklusive Chrome utan inloggning. Kontrollera även att klienten använder rätt serverversion och visar 15 läsverktyg respektive 30 marknadsverktyg. En lyckad lokal körning verifierar inte bankens aktuella vyer.

För enbart grundkontrollen, kör följande kommando.

```sh
npm run check
```

Kontrollen kör typgranskning, syntaxkontroll, formatering och tester. Testerna använder ett lokalt demokonto, en riktig MCP-klient över stdio och simulerade banksvar. Ingen bankinloggning behövs. `npm run test:chrome` testar även delningsfönstret och sidläsningen i installerad Chrome med lokala testsvar. GitHub Actions är konfigurerat för båda kontrollerna på Windows och Linux vid pull request, push till `main` och manuell start.

## Läsprov

- Förhandsvisa 14 kontrollpunkter med `npm run check:portfolio`. [Det lokala läsprovet](docs/banklage.md#lokalt-läsprov-med-resultatkoder) visar bara resultatkoder och stänger automatiskt. K1 följer nu kontot du markerar först.
- Historiken kan bekräfta ett datumbyte mot ett nytt svar. Radantal och belopp kontrolleras var för sig. [Läs om begränsningarna](docs/lasprov.md).
- [Marknadsprovet](docs/lasprov.md#publikt-prov-under-handel) jämför priser och volymer på första synliga nivån och redovisar orderdjupets ålder separat.

[Teknik, design och källor](docs/teknik.md) · [Tillbaka till startsidan](README.md)
