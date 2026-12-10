# Evidence reklamací

Webová aplikace pro prodejnu obuvi: výměny, vratky a reklamace vad. Zadání je v `instructions.txt`.

## Spuštění

Potřebujete Node.js 22.13 nebo novější (vyzkoušeno na verzi 24).

```
npm install
npm start
```

Aplikace běží na http://127.0.0.1:3000.

| Účet | Role |
|---|---|
| `prodavac` | prodavač |
| `skladnik` | skladník |
| `vedouci` | vedoucí |

Heslo je u všech `heslo123`. Více rolí najednou vyzkoušíte v různých prohlížečích nebo v anonymním okně.

Účtenky a čárové kódy pro vyzkoušení jsou v aplikaci na stránce **Ukázková data**. Vedoucí tam také může posunout čas (připomínka po 48 hodinách, urgence po 30 dnech) a prodavač i vedoucí zapnout výpadek pokladny a skladu.

| Příkaz | Co dělá |
|---|---|
| `npm test` | testy akceptačních kritérií AK-01 až AK-18 |
| `npm run reset` | smaže data (nejdřív aplikaci zastavte) |

## Windows

Když PowerShell ohlásí, že spouštění skriptů je zakázané, spusťte jednou:

```powershell
Set-ExecutionPolicy RemoteSigned -Scope CurrentUser
```

## Nastavení (proměnné prostředí)

| Proměnná | Význam |
|---|---|
| `PORT` | port, výchozí 3000 |
| `HOST` | `0.0.0.0` zpřístupní aplikaci tabletům v síti. Předtím změňte hesla. |
| `VYCHOZI_HESLO` | heslo účtů vytvořených při prvním startu |
| `DATA_DIR` | složka s databází, fotkami a PDF, výchozí `data` |
| `POKLADNA_URL`, `SKLAD_URL` | adresy skutečných systémů s rozhraním IF-01 až IF-03 |
| `DEMO=0` | vypne posun času, výpadek a ukázková data |

## Struktura

| Soubor | Obsah |
|---|---|
| `src/proces.js` | průběh případu, úkoly rolí, časovače |
| `src/dmn.js`, `dmn/` | vyhodnocení rozhodovacích tabulek a jejich výchozí podoba |
| `src/externi.js` | napojení na pokladnu a sklad, fronta zápisů se třemi pokusy |
| `src/simulator.js` | náhrada pokladny a skladu |
| `src/app.js` | přihlášení, oprávnění a HTTP API |
| `src/db.js` | databáze SQLite a výchozí data |
| `src/pdf.js` | PDF doklady |
| `public/` | uživatelské rozhraní |

Tabulky DMN upravuje vedoucí na stránce **Pravidla**. Soubory v `dmn/` se načtou jen při založení databáze.

## Co je zjednodušené

- E-maily se neodesílají, jen ukládají do **Odeslané pošty**.
- Pokladnu a sklad nahrazuje simulátor.
- Zadání neobsahuje celé DMN tabulky. Pravidla jsou odvozená z AK-05 až AK-07 a AK-12. Doplněno: nenošené zboží, za které chce zákazník peníze 31. až 90. den, jde do výměny.
- Data se nikdy nemažou automaticky, tříletou archivaci je potřeba zajistit zálohou složky `data`.
