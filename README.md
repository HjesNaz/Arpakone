# Arpakone

Kokoaa netin kilpailut ja arvonnat yhteen listaan ja auttaa osallistumaan nopeasti. Lomakkeen lähetät aina itse.

- **Kerääjä** (`scripts/collect.mjs`) hakee lähteet (`sources.json`) GitHub Actionsilla 3 tunnin välein ja kirjoittaa ne tiedostoon `competitions.json`.
- **Sovellus** (`index.html`) julkaistaan GitHub Pagesissa ja lukee listan samasta osoitteesta. Osallistumiset, profiili ja tila tallentuvat vain omaan selaimeen.

## Käyttöönotto

1. Luo GitHubissa uusi julkinen repo nimeltä `Arpakone` ja vie tämän kansion tiedostot sinne (myös piilokansio `.github`).
   ```
   cd I:\Arpakone
   git init -b main
   git add .
   git commit -m "Arpakone"
   git remote add origin https://github.com/hjesnaz/Arpakone.git
   git push -u origin main
   ```
2. **Gemini-avain:** Settings → Secrets and variables → Actions → *New repository secret*, nimi `GEMINI_API_KEY`. Voit käyttää samaa avainta kuin Uutiskoosteessa.
   Ilman avainta kerääjä käsittelee vain RSS-syötteet (`"type": "rss"`).
3. **Pages:** Settings → Pages → *Deploy from a branch* → `main` / `(root)`.
4. **Ensimmäinen ajo:** Actions → *Kerää kilpailut* → *Run workflow*. Sen jälkeen se pyörii itsestään.
5. Avaa `https://hjesnaz.github.io/Arpakone/`.

## Lähteiden lisääminen

Muokkaa `sources.json`:
```json
{"name": "Nimi", "type": "page", "url": "https://..."}   // sivu, puretaan Geminillä
{"name": "Nimi", "type": "rss",  "url": "https://.../feed/"} // RSS/Atom, puretaan suoraan
```
`"enabled": false` poistaa lähteen käytöstä. Jokainen `page`-lähde kuluttaa yhden Gemini-kutsun per ajo (8 ajoa/vrk).

Mallin voi vaihtaa ilman koodimuutosta: Settings → Secrets and variables → Actions → *Variables* → `GEMINI_MODEL` (oletus `gemini-3.5-flash-lite`).

## Huomioita

- Tarkista lähdesivustojen käyttöehdot. Kerääjä hakee jokaisen sivun vain kerran ajoa kohden ja ilmoittaa itsestään user-agentissa.
- Kilpailut, jotka ovat päättyneet yli 2 viikkoa sitten, poistuvat listalta automaattisesti.
- Ajon tulos näkyy `competitions.json`-tiedoston `log`-kentässä. Jos lähde antaa `VIRHE`, sivun rakenne tai osoite on todennäköisesti muuttunut.
- Testaus omalla koneella: `set GEMINI_API_KEY=...` ja `node scripts/collect.mjs` (Node 20+).
