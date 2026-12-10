// Databáze aplikace (SQLite vestavěné v Node.js) a čas aplikace.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { hashHesla } from './hesla.js';

process.env.TZ = 'Europe/Prague';
export const KOREN = path.resolve(import.meta.dirname, '..');
export const DATA = path.resolve(process.env.DATA_DIR || path.join(KOREN, 'data'));
export const SOUBORY = path.join(DATA, 'soubory');
export const DEMO = process.env.DEMO !== '0';
mkdirSync(SOUBORY, { recursive: true });

export const db = new DatabaseSync(path.join(DATA, 'reklamace.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS nastaveni (klic TEXT PRIMARY KEY, hodnota TEXT);
CREATE TABLE IF NOT EXISTS uzivatel (
  id INTEGER PRIMARY KEY, jmeno TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('prodavač','skladník','vedoucí')),
  login TEXT NOT NULL UNIQUE, heslo_hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS relace (token TEXT PRIMARY KEY, uzivatel_id INTEGER NOT NULL REFERENCES uzivatel(id), plati_do INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS zakaznik (id INTEGER PRIMARY KEY, jmeno TEXT NOT NULL, email TEXT, telefon TEXT);
CREATE TABLE IF NOT EXISTS dodavatel (id INTEGER PRIMARY KEY, nazev TEXT NOT NULL, email_reklamace TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS polozka (id INTEGER PRIMARY KEY, ean TEXT NOT NULL, model TEXT NOT NULL, velikost REAL NOT NULL, cena REAL, dodavatel_id INTEGER REFERENCES dodavatel(id));
CREATE TABLE IF NOT EXISTS nakup (id INTEGER PRIMARY KEY, id_pokladna TEXT, datum TEXT NOT NULL, zpusob_platby TEXT, karta_posl4 TEXT CHECK (karta_posl4 IS NULL OR length(karta_posl4) = 4), cena REAL NOT NULL);
CREATE TABLE IF NOT EXISTS pripad (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  zakaznik_id INTEGER NOT NULL REFERENCES zakaznik(id), polozka_id INTEGER NOT NULL REFERENCES polozka(id),
  nakup_id INTEGER REFERENCES nakup(id), datum_uplatneni TEXT NOT NULL, zpusob_overeni_nakupu TEXT,
  duvod TEXT, pozadavek TEXT, zboziNenosene INTEGER, pozadovana_velikost REAL, dniOdNakupu INTEGER, zpusobVyrizeni TEXT,
  stav TEXT NOT NULL, krok TEXT NOT NULL, krok_od TEXT NOT NULL, pripomenuto INTEGER NOT NULL DEFAULT 0,
  lhuta_upozorneno INTEGER NOT NULL DEFAULT 0, vyrizeno TEXT, uzavreno TEXT,
  puvodni_stav TEXT, puvodni_poznamka TEXT, zmena INTEGER NOT NULL DEFAULT 0,
  zalozil_id INTEGER NOT NULL REFERENCES uzivatel(id));
CREATE TABLE IF NOT EXISTS pozadavek_sklad (
  id INTEGER PRIMARY KEY, pripad_id INTEGER NOT NULL REFERENCES pripad(id), odeslano TEXT NOT NULL,
  prineseno TEXT, prinesl_id INTEGER REFERENCES uzivatel(id), vraceno TEXT);
CREATE TABLE IF NOT EXISTS pozadavek_par (
  id INTEGER PRIMARY KEY, pozadavek_id INTEGER NOT NULL REFERENCES pozadavek_sklad(id),
  ean TEXT, model TEXT NOT NULL, velikost REAL NOT NULL, cena REAL NOT NULL, vybrany INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS kategorie_vady (kod TEXT PRIMARY KEY, kategorieVady TEXT NOT NULL, nazev TEXT NOT NULL, popis TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS protokol (
  id INTEGER PRIMARY KEY, pripad_id INTEGER NOT NULL UNIQUE REFERENCES pripad(id), kategorie_vady_kod TEXT NOT NULL REFERENCES kategorie_vady(kod),
  popis_poskozeni TEXT NOT NULL, vysledekPosouzeni TEXT NOT NULL, vytvoreno TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS fotografie (id INTEGER PRIMARY KEY, protokol_id INTEGER NOT NULL REFERENCES protokol(id), soubor TEXT NOT NULL, typ TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS rozhodnuti (
  id INTEGER PRIMARY KEY, pripad_id INTEGER NOT NULL REFERENCES pripad(id), typ TEXT NOT NULL, vysledek TEXT NOT NULL,
  pravidlo_id TEXT, verze_dmn TEXT, vstupy TEXT, oduvodneni TEXT, rozhodl_id INTEGER REFERENCES uzivatel(id), cas TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS doklad (
  id INTEGER PRIMARY KEY, pripad_id INTEGER NOT NULL REFERENCES pripad(id), typ TEXT NOT NULL, castka REAL,
  obsah TEXT NOT NULL, soubor_pdf TEXT NOT NULL, vydano TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS postoupeni (
  id INTEGER PRIMARY KEY, pripad_id INTEGER NOT NULL UNIQUE REFERENCES pripad(id), komu TEXT NOT NULL, odeslano TEXT NOT NULL, posledni_kontakt TEXT NOT NULL,
  pocetUrgenci INTEGER NOT NULL DEFAULT 0 CHECK (pocetUrgenci BETWEEN 0 AND 3), odpoved TEXT, castka_dobropisu REAL, duvod_zamitnuti TEXT,
  zauctovano_jako TEXT, ztrata REAL, zauctovano TEXT);
CREATE TABLE IF NOT EXISTS udalost (id INTEGER PRIMARY KEY, pripad_id INTEGER NOT NULL REFERENCES pripad(id), cas TEXT NOT NULL, kdo TEXT NOT NULL, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notifikace (id INTEGER PRIMARY KEY, role TEXT NOT NULL, pripad_id INTEGER REFERENCES pripad(id), typ TEXT NOT NULL, text TEXT NOT NULL, vytvoreno TEXT NOT NULL, precteno TEXT);
CREATE TABLE IF NOT EXISTS email (id INTEGER PRIMARY KEY, pripad_id INTEGER NOT NULL REFERENCES pripad(id), komu TEXT NOT NULL, predmet TEXT NOT NULL, text TEXT NOT NULL, prilohy TEXT NOT NULL, odeslano TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS fronta (
  id INTEGER PRIMARY KEY, klic TEXT NOT NULL UNIQUE, pripad_id INTEGER NOT NULL REFERENCES pripad(id), operace TEXT NOT NULL, data TEXT NOT NULL,
  pokusu INTEGER NOT NULL DEFAULT 0, stav TEXT NOT NULL DEFAULT 'čeká', chyba TEXT, vytvoreno TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS dmn (klic TEXT NOT NULL, verze INTEGER NOT NULL, obsah TEXT NOT NULL, zmenil TEXT NOT NULL, cas TEXT NOT NULL, PRIMARY KEY (klic, verze));
`);

export const jeden = (sql, ...p) => db.prepare(sql).get(...p);
export const vse = (sql, ...p) => db.prepare(sql).all(...p);
export const proved = (sql, ...p) => db.prepare(sql).run(...p);
export function vloz(tabulka, data) {
  const k = Object.keys(data);
  return Number(proved(`INSERT INTO ${tabulka} (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`, ...Object.values(data)).lastInsertRowid);
}
export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const v = fn(); db.exec('COMMIT'); return v; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

/* Čas: v ukázkovém režimu jde posunout dopředu, aby šly předvést lhůty 48 h a 30 dní. */
export const DEN = 86400000;
export const posunCasu = () => Number(jeden("SELECT hodnota FROM nastaveni WHERE klic='posun'")?.hodnota || 0);
export const ted = () => new Date(Date.now() + posunCasu());
export const tedIso = () => ted().toISOString();
export const posunCas = (dny) => proved("INSERT INTO nastaveni VALUES ('posun', ?) ON CONFLICT DO UPDATE SET hodnota = excluded.hodnota", String(posunCasu() + dny * DEN));
/** Kalendářní den (RRRR-MM-DD) v českém čase. */
export const den = (d = ted()) => new Date(d).toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' });
export const rozdilDni = (od, doo) => Math.round((Date.parse(den(doo)) - Date.parse(od.slice(0, 10))) / DEN);

/* Výchozí data */
if (!jeden('SELECT 1 FROM uzivatel')) tx(() => {
  for (const [jmeno, role, login] of [['Petra Prodejná', 'prodavač', 'prodavac'], ['Standa Skladný', 'skladník', 'skladnik'], ['Věra Vedoucí', 'vedoucí', 'vedouci']])
    vloz('uzivatel', { jmeno, role, login, heslo_hash: hashHesla(process.env.VYCHOZI_HESLO || 'heslo123') });
  vloz('dodavatel', { id: 1, nazev: 'Obuv Velkoobchod s.r.o.', email_reklamace: 'reklamace@velkoobchod.example' });
  vloz('dodavatel', { id: 2, nazev: 'Krok Import a.s.', email_reklamace: 'reklamace@krok-import.example' });
  for (const [kod, kategorieVady, nazev, popis] of [
    ['VYR-01', 'výrobní vada', 'Odlepená podešev', 'Podešev se odděluje od svršku, spoj není mechanicky poškozený.'],
    ['VYR-02', 'výrobní vada', 'Rozpáraný šev', 'Šev povolil bez proříznutí nebo protržení materiálu.'],
    ['VYR-03', 'výrobní vada', 'Vadný zip nebo kování', 'Zip, očko či přezka nefunguje nebo vypadla.'],
    ['NEU-01', 'neurčitelná', 'Prasklý svršek', 'Nelze určit, zda praskl vadou materiálu, nebo užíváním.'],
    ['NEU-02', 'neurčitelná', 'Propouští vodu', 'Voděodolná obuv promoká, příčina není zřejmá.'],
    ['UZI-01', 'nesprávné užívání', 'Poškození teplem nebo praním', 'Zkroucený či sražený materiál, sušení na topení, praní v pračce.'],
    ['UZI-02', 'nesprávné užívání', 'Mechanické poškození', 'Proříznutí, protržení, poškození od domácího zvířete.'],
    ['OPO-01', 'opotřebení', 'Sešlapaná podešev', 'Rovnoměrně ošoupaný vzorek odpovídající době nošení.'],
    ['OPO-02', 'opotřebení', 'Prošoupaná podšívka', 'Podšívka v patě prodřená běžným nošením.'],
  ]) vloz('kategorie_vady', { kod, kategorieVady, nazev, popis });
  for (const s of ['zpusob-vyrizeni', 'posouzeni-vady'])
    vloz('dmn', { klic: s, verze: 1, obsah: readFileSync(path.join(KOREN, 'dmn', s + '.json'), 'utf8'), zmenil: 'výchozí', cas: tedIso() });
});
