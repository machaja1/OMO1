// Klient pokladního systému a skladu (IF-01 až IF-03) a fronta zápisů s opakováním.
import { jeden, vse, vloz, proved, tedIso } from './db.js';
import { Chyba } from './chyba.js';

export const adresy = { pokladna: process.env.POKLADNA_URL || '', sklad: process.env.SKLAD_URL || '' };
export class Nedostupne extends Error {}

async function volej(system, cesta, telo, klic) {
  let r;
  try {
    r = await fetch(adresy[system] + cesta, {
      method: telo ? 'POST' : 'GET',
      headers: telo ? { 'Content-Type': 'application/json', 'Idempotency-Key': klic } : {},
      body: telo && JSON.stringify(telo),
      signal: AbortSignal.timeout(5000), // NFR-01: nejvýše 5 s
    });
    if (r.ok) return await r.json();
  } catch { throw new Nedostupne('Systém neodpovídá'); }
  if (r.status >= 500) throw new Nedostupne('Systém neodpovídá');
  throw new Chyba(r.status, (await r.json().catch(() => ({}))).error || 'Systém požadavek odmítl');
}
const q = (o) => '?' + new URLSearchParams(o);

export const prodejDleUctenky = (cislo) => volej('pokladna', '/sales' + q({ receipt: cislo }));
export const prodejeDleKarty = (datum, castka, karta4, ean) => volej('pokladna', '/sales' + q({ date: datum, amount: castka, card4: karta4, ean }));
export const zboziDleEan = async (ean) => (await volej('sklad', '/stock' + q({ ean })))[0];
export const skladModelu = (model) => volej('sklad', '/stock' + q({ model }));
export const alternativy = (od, doo, velikost) => volej('sklad', '/stock/alternatives' + q({ priceFrom: od, priceTo: doo, size: velikost }));

const OPERACE = { uzávěrka: ['pokladna', '/closing-entries'], odpis: ['sklad', '/stock/writeoff'], naskladnění: ['sklad', '/stock/return'] };

/** Volat uvnitř transakce; odeslání pak spustí zpracujFrontu(). */
export const zaradit = (pripadId, operace, data) =>
  vloz('fronta', { klic: crypto.randomUUID(), pripad_id: pripadId, operace, data: JSON.stringify(data), vytvoreno: tedIso() });

let bezi = Promise.resolve();
export const zpracujFrontu = () => (bezi = bezi.then(zpracuj, zpracuj));
async function zpracuj() {
  for (const { id } of vse("SELECT id FROM fronta WHERE stav = 'čeká' ORDER BY id")) {
    for (let pokus = 1; pokus <= 3; pokus++) {
      const f = jeden('SELECT * FROM fronta WHERE id = ?', id);
      const [system, cesta] = OPERACE[f.operace];
      try {
        await volej(system, cesta, JSON.parse(f.data), f.klic);
        proved("UPDATE fronta SET stav = 'hotovo', pokusu = pokusu + 1, chyba = NULL WHERE id = ?", id);
        break;
      } catch (e) {
        proved('UPDATE fronta SET pokusu = pokusu + 1, chyba = ? WHERE id = ?', e.message, id);
        if (pokus < 3) { await new Promise((ok) => setTimeout(ok, 200)); continue; }
        proved("UPDATE fronta SET stav = 'selhalo' WHERE id = ?", id);
        vloz('notifikace', { role: 'vedoucí', pripad_id: f.pripad_id, typ: 'selhání', text: `Případ ${f.pripad_id}: zápis „${f.operace}“ se ani na třetí pokus nepovedl.`, vytvoreno: tedIso() });
      }
    }
  }
}
