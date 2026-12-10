// Náhrada pokladního systému a skladové evidence. Běží jako samostatná HTTP služba
// s rozhraním IF-01 až IF-03, takže ji lze vyměnit za skutečné systémy (viz README).
import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { DATA, DEN, den } from './db.js';

const db = new DatabaseSync(path.join(DATA, 'simulator.db'));
db.exec(`
CREATE TABLE IF NOT EXISTS zbozi (ean TEXT PRIMARY KEY, model TEXT, size REAL, price REAL, qty INTEGER, supplierId INTEGER);
CREATE TABLE IF NOT EXISTS prodej (id TEXT PRIMARY KEY, date TEXT, payment TEXT, card4 TEXT, amount REAL);
CREATE TABLE IF NOT EXISTS prodej_polozka (prodej_id TEXT, ean TEXT, price REAL);
CREATE TABLE IF NOT EXISTS uzaverka (klic TEXT PRIMARY KEY, data TEXT);
CREATE TABLE IF NOT EXISTS pohyb (klic TEXT PRIMARY KEY, ean TEXT, zmena INTEGER, duvod TEXT);`);

const ean13 = (n) => {
  const z = '859' + String(n).padStart(9, '0');
  const s = [...z].reduce((a, c, i) => a + +c * (i % 2 ? 3 : 1), 0);
  return z + ((10 - (s % 10)) % 10);
};
if (!db.prepare('SELECT 1 FROM zbozi').get()) {
  const modely = [['Vltava Run', 2490, 1], ['Šumava Trek', 3290, 2], ['Petřín City', 2390, 1], ['Lipno Walk', 2590, 2], ['Sněžka Winter', 3490, 2]];
  const vloz = db.prepare('INSERT INTO zbozi VALUES (?,?,?,?,?,?)');
  modely.forEach(([m, c, d], i) => {
    for (let v = 38; v <= 45; v++) vloz.run(ean13((i + 1) * 100 + v), m, v, c, i === 0 && v === 43 ? 0 : 2 + ((i + v) % 4), d);
  });
  const prodej = (id, dni, platba, karta, ...polozky) => {
    db.prepare('INSERT INTO prodej VALUES (?,?,?,?,?)').run(id, den(Date.now() - dni * DEN), platba, karta, polozky.reduce((a, [m]) => a + modely[m][1], 0));
    for (const [m, v] of polozky) db.prepare('INSERT INTO prodej_polozka VALUES (?,?,?)').run(id, ean13((m + 1) * 100 + v), modely[m][1]);
  };
  prodej('U-1001', 10, 'karta', '4321', [0, 42]);
  prodej('U-1002', 10, 'karta', '4321', [0, 42]);
  prodej('U-1003', 45, 'karta', '7788', [1, 41]);
  prodej('U-1004', 60, 'hotově', null, [2, 39], [3, 44]);
  prodej('U-1005', 200, 'hotově', null, [4, 43]);
  prodej('U-1006', 400, 'karta', '1199', [1, 44]);
  prodej('U-1007', 800, 'karta', '5050', [3, 40]);
}

export const stavSimulatoru = { vypadek: false };
export const ukazkoveProdeje = () => db.prepare(`SELECT p.id, p.date, p.payment, p.card4, p.amount, z.ean, z.model, z.size
  FROM prodej p JOIN prodej_polozka i ON i.prodej_id = p.id JOIN zbozi z ON z.ean = i.ean ORDER BY p.id`).all();

export const simulator = express();
simulator.use(express.json());
simulator.use((req, res, next) => (stavSimulatoru.vypadek ? res.status(503).json({ error: 'Systém mimo provoz' }) : next()));

simulator.get('/sales', (req, res) => {
  const { receipt, date, amount, card4, ean } = req.query;
  const prodeje = receipt
    ? db.prepare('SELECT * FROM prodej WHERE id = ? COLLATE NOCASE').all(receipt)
    : db.prepare(`SELECT * FROM prodej WHERE date = ? AND amount = ? AND card4 = ? AND id IN (SELECT prodej_id FROM prodej_polozka WHERE ean = ?)`).all(String(date), +amount, String(card4), String(ean));
  res.json(prodeje.map((p) => ({ ...p, items: db.prepare('SELECT i.ean, i.price, z.supplierId FROM prodej_polozka i JOIN zbozi z ON z.ean = i.ean WHERE prodej_id = ?').all(p.id) })));
});
simulator.post('/closing-entries', (req, res) => {
  db.prepare('INSERT OR IGNORE INTO uzaverka VALUES (?,?)').run(String(req.get('Idempotency-Key')), JSON.stringify(req.body));
  res.status(201).json({ ok: true });
});
simulator.get('/stock', (req, res) => {
  const { ean, model, size } = req.query;
  res.json(ean ? db.prepare('SELECT * FROM zbozi WHERE ean = ?').all(ean)
    : size ? db.prepare('SELECT * FROM zbozi WHERE model = ? AND size = ?').all(model, +size)
    : db.prepare('SELECT * FROM zbozi WHERE model = ? ORDER BY size').all(String(model)));
});
simulator.get('/stock/alternatives', (req, res) => {
  const { priceFrom, priceTo, size } = req.query;
  res.json(db.prepare('SELECT * FROM zbozi WHERE price BETWEEN ? AND ? AND size = ? AND qty > 0 ORDER BY model').all(+priceFrom, +priceTo, +size));
});
// Pohyb skladu. Stejný Idempotency-Key se provede jen jednou, i když aplikace požadavek zopakuje.
const pohyb = (znamenko) => (req, res) => {
  const { ean, model, size, qty = 1, reason } = req.body;
  const z = ean ? db.prepare('SELECT * FROM zbozi WHERE ean = ?').get(ean) : db.prepare('SELECT * FROM zbozi WHERE model = ? AND size = ?').get(model, size);
  if (!z) return res.status(404).json({ error: 'Zboží není ve skladové evidenci' });
  const klic = String(req.get('Idempotency-Key'));
  if (!db.prepare('SELECT 1 FROM pohyb WHERE klic = ?').get(klic)) {
    if (z.qty + znamenko * qty < 0) return res.status(409).json({ error: 'Ve skladové evidenci není žádný kus' });
    db.prepare('INSERT INTO pohyb VALUES (?,?,?,?)').run(klic, z.ean, znamenko * qty, reason);
    db.prepare('UPDATE zbozi SET qty = qty + ? WHERE ean = ?').run(znamenko * qty, z.ean);
  }
  res.json({ ok: true });
};
simulator.post('/stock/writeoff', pohyb(-1));
simulator.post('/stock/return', pohyb(1));
