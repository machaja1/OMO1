// Průběh reklamace podle procesu TO-BE. Každá akce ověří, že je případ ve správném kroku.
import { jeden, vse, vloz, proved, tx, tedIso, den, rozdilDni, DEN } from './db.js';
import { Chyba } from './chyba.js';
import { vyhodnot } from './dmn.js';
import * as ext from './externi.js';

/** krok → [role, název úkolu]. Krok „priprava“ má dva souběžné úkoly, řeší ho ukolyRole(). */
export const KROKY = {
  overeni: ['prodavač', 'Ověřit nákup'],
  duvod: ['prodavač', 'Zadat důvod a stav zboží'],
  vymena: ['prodavač', 'Vybrat páry k vyzkoušení'],
  priprava: ['prodavač', 'Převzít původní pár'],
  zkouseni: ['prodavač', 'Vybrat pár, který sedí'],
  vratka: ['prodavač', 'Vyřídit vratku'],
  sklad: ['skladník', 'Vrátit zboží na sklad'],
  protokol: ['prodavač', 'Sepsat reklamační protokol'],
  prezkum: ['vedoucí', 'Rozhodnout o reklamaci'],
  vraceni_vada: ['prodavač', 'Vrátit peníze za vadné zboží'],
  postoupit: ['vedoucí', 'Poslat reklamaci dodavateli'],
  dodavatel: [null, 'Čeká se na odpověď dodavatele'],
  zauctovani: ['vedoucí', 'Zaúčtovat výsledek'],
  zamitnuti: ['prodavač', 'Předat písemné zamítnutí'],
  hotovo: [null, 'Vyřízeno'],
};
export const kc = (n) => `${Number(n).toLocaleString('cs-CZ')}\u00a0Kč`;
export const datum = (d) => new Date(d).toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague' });

/* ---------- pomocné ---------- */
export function pripad(id) {
  const p = jeden(`SELECT p.*, z.jmeno zakaznik, z.email, z.telefon, o.ean, o.model, o.velikost, o.dodavatel_id, d.nazev dodavatel, d.email_reklamace,
      n.datum nakup_datum, n.cena nakup_cena, n.id_pokladna, n.zpusob_platby, n.karta_posl4, u.jmeno zalozil
    FROM pripad p JOIN zakaznik z ON z.id = p.zakaznik_id JOIN polozka o ON o.id = p.polozka_id JOIN uzivatel u ON u.id = p.zalozil_id
    LEFT JOIN nakup n ON n.id = p.nakup_id LEFT JOIN dodavatel d ON d.id = o.dodavatel_id WHERE p.id = ?`, id);
  if (!p) throw new Chyba(404, 'Případ neexistuje.');
  return p;
}
function vKroku(id, ...kroky) {
  const p = pripad(id);
  if (!kroky.includes(p.krok)) throw new Chyba(409, 'Případ se mezitím posunul do jiného kroku. Načtěte ho znovu.');
  return p;
}
function zmen(id, zmeny) {
  const k = Object.keys(zmeny);
  proved(`UPDATE pripad SET ${k.map((x) => x + ' = ?, ').join('')}zmena = zmena + 1 WHERE id = ?`, ...Object.values(zmeny), id);
}
const prejdi = (id, krok, stav, dalsi = {}) => zmen(id, { krok, stav, krok_od: tedIso(), pripomenuto: 0, ...dalsi });
export const zapis = (id, kdo, text) => vloz('udalost', { pripad_id: id, cas: tedIso(), kdo: kdo?.jmeno ?? 'Systém', text });
export const upozorni = (role, id, typ, text) => vloz('notifikace', { role, pripad_id: id, typ, text, vytvoreno: tedIso() });
const rozhodnuti = (id, typ, vysledek, o = {}) => vloz('rozhodnuti', { pripad_id: id, typ, vysledek, cas: tedIso(), ...o });

const text = (h, nazev, max = 2000) => {
  const t = String(h ?? '').trim();
  if (!t) throw new Chyba(400, `Vyplňte pole „${nazev}“.`);
  if (t.length > max) throw new Chyba(400, `Pole „${nazev}“ je příliš dlouhé.`);
  return t;
};
const volba = (h, hodnoty, nazev) => { if (!hodnoty.includes(h)) throw new Chyba(400, `Vyberte „${nazev}“.`); return h; };
const castka = (h, nazev) => {
  const n = Number(String(h ?? '').replace(/\s/g, '').replace(',', '.'));
  if (!(n > 0) || n > 1e6) throw new Chyba(400, `Zadejte platnou částku v poli „${nazev}“.`);
  return Math.round(n * 100) / 100;
};
const platneDatum = (h, nazev) => {
  const d = String(h ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d)) || new Date(d).toISOString().slice(0, 10) !== d) throw new Chyba(400, `Zadejte platné datum v poli „${nazev}“.`);
  if (d > den()) throw new Chyba(400, `„${nazev}“ nemůže být v budoucnosti.`);
  return d;
};
const velikostCisla = (h, nazev) => {
  const n = Number(String(h ?? '').replace(',', '.'));
  if (!(n >= 15 && n <= 55)) throw new Chyba(400, `Zadejte platnou velikost v poli „${nazev}“.`);
  return n;
};
export const platnyEmail = (e) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(e);

const ZKRATKY = { 'potvrzení o uplatnění': 'potvrzeni', 'výměnný doklad': 'vymena', poukázka: 'poukazka', 'písemné zamítnutí': 'zamitnuti' };
function vydejDoklad(p, typ, nadpis, radky, odstavce, podpisy, suma = null) {
  const obsah = {
    nadpis: `${nadpis} č. ${p.id}`,
    radky: [['Zákazník', p.zakaznik], ['Zboží', `${p.model}, velikost ${p.velikost}`], ['Čárový kód', p.ean],
      ...(p.nakup_datum ? [['Datum nákupu', datum(p.nakup_datum)], ['Kupní cena', kc(p.nakup_cena)]] : []),
      ['Reklamace uplatněna', new Date(p.datum_uplatneni).toLocaleString('cs-CZ', { timeZone: 'Europe/Prague' })], ...radky, ['Vydáno', datum(tedIso())]],
    odstavce, podpisy,
  };
  return vloz('doklad', { pripad_id: p.id, typ, castka: suma, obsah: JSON.stringify(obsah), soubor_pdf: `${p.id}-${ZKRATKY[typ]}-${crypto.randomUUID().slice(0, 8)}.pdf`, vydano: tedIso() });
}
/** Zamítnutí: písemnost vzniká hned, takže žádný zamítnutý případ nezůstane bez ní (AK-15). */
function zamitni(id, duvod, rozhodl) {
  const p = pripad(id);
  vydejDoklad(p, 'písemné zamítnutí', 'Písemné zamítnutí reklamace', [['Rozhodl(a)', rozhodl]],
    [`Vaši reklamaci jsme posoudili a nemůžeme jí vyhovět.`, `Důvod: ${duvod}`], ['Za prodejnu', 'Převzal(a) zákazník']);
  prejdi(id, 'zamitnuti', 'Zamítnuto');
  zapis(id, null, `Případ zamítnut: ${duvod}`);
}

/* ---------- UC-01 Založit případ a ověřit nákup ---------- */
export function zaloz(u, b) {
  const jmeno = text(b.jmeno, 'Jméno a příjmení', 120);
  const email = String(b.email ?? '').trim() || null, telefon = String(b.telefon ?? '').trim() || null;
  if (!email && !telefon) throw new Chyba(400, 'Vyplňte aspoň jeden kontakt: e-mail nebo telefon.');
  if (email && !platnyEmail(email)) throw new Chyba(400, 'E-mail nemá platný tvar.');
  if (telefon && !/^\+?[\d ]{9,18}$/.test(telefon)) throw new Chyba(400, 'Telefon nemá platný tvar.');
  const ean = String(b.ean ?? '').trim();
  if (!/^\d{13}$/.test(ean)) throw new Chyba(400, 'Čárový kód musí mít 13 číslic.');
  const model = text(b.model, 'Model', 120), velikost = velikostCisla(b.velikost, 'Velikost');
  const dodavatel = jeden('SELECT id FROM dodavatel WHERE id = ?', Number(b.dodavatel_id) || 0)?.id ?? null;
  return tx(() => {
    const id = vloz('pripad', {
      zakaznik_id: vloz('zakaznik', { jmeno, email, telefon }), polozka_id: vloz('polozka', { ean, model, velikost, dodavatel_id: dodavatel }),
      datum_uplatneni: tedIso(), stav: 'Založen', krok: 'overeni', krok_od: tedIso(), zalozil_id: u.id });
    zapis(id, u, 'Založen případ');
    return id;
  });
}

const jenZbozi = (prodeje, ean) => prodeje.flatMap((s) => s.items.filter((i) => i.ean === ean).slice(0, 1).map((i) => ({ ...s, items: undefined, price: i.price, supplierId: i.supplierId })));
function priradNakup(u, id, s, zpusob) {
  const p = vKroku(id, 'overeni');
  if (s.date > den(p.datum_uplatneni)) throw new Chyba(400, 'Nákup je pozdější než uplatnění reklamace.');
  tx(() => {
    const nakup = vloz('nakup', { id_pokladna: s.id ?? null, datum: s.date, zpusob_platby: s.payment ?? null, karta_posl4: s.card4 || null, cena: s.price });
    proved('UPDATE polozka SET cena = ?, dodavatel_id = COALESCE((SELECT id FROM dodavatel WHERE id = ?), dodavatel_id) WHERE id = ?', s.price, s.supplierId ?? null, p.polozka_id);
    prejdi(id, 'duvod', 'Založen', { nakup_id: nakup, zpusob_overeni_nakupu: zpusob });
    zapis(id, u, `Nákup ověřen (${zpusob}): ${s.id ?? 'bez účtenky'}, ${datum(s.date)}, ${kc(s.price)}`);
  });
}
/** Dohledání nákupu. Při výpadku pokladny případ počká ve stavu „Čeká na ověření nákupu“. */
export async function hledejNakup(u, id, b) {
  const p = vKroku(id, 'overeni');
  const zpusob = volba(b.zpusob, ['účtenka', 'digitální účtenka', 'karta'], 'Způsob ověření');
  let hledani;
  if (zpusob === 'karta') {
    const d = platneDatum(b.datum, 'Datum nákupu'), c = castka(b.castka, 'Zaplacená částka');
    if (!/^\d{4}$/.test(b.karta4 ?? '')) throw new Chyba(400, 'Zadejte jen poslední 4 číslice karty.');
    hledani = () => ext.prodejeDleKarty(d, c, b.karta4, p.ean);
  } else {
    const c = text(b.uctenka, 'Číslo účtenky', 40);
    hledani = () => ext.prodejDleUctenky(c);
  }
  let vse_;
  try { vse_ = await hledani(); } catch (e) {
    if (!(e instanceof ext.Nedostupne)) throw e;
    vKroku(id, 'overeni');
    if (p.stav !== 'Čeká na ověření nákupu') tx(() => { zmen(id, { stav: 'Čeká na ověření nákupu' }); zapis(id, null, 'Pokladní systém neodpovídá, nákup se ověří později'); });
    return { nedostupne: true };
  }
  const nakupy = jenZbozi(vse_, p.ean);
  if (zpusob === 'karta' && !b.vybrano) return { nakupy };
  const s = zpusob === 'karta' ? nakupy.find((x) => x.id === b.vybrano) : nakupy[0];
  if (!s) return { nakupy: [], jineZbozi: vse_.length > 0 };
  priradNakup(u, id, s, zpusob);
  return { prirazeno: true };
}
export function jinyDoklad(u, id, b) {
  const p = vKroku(id, 'overeni');
  const popis = text(b.popis, 'Jaký doklad zákazník předložil');
  if (typeof b.uznano !== 'boolean') throw new Chyba(400, 'Rozhodněte, zda je koupě prokázána.');
  const nakup = b.uznano && { date: platneDatum(b.datum, 'Datum nákupu'), price: castka(b.cena, 'Cena') };
  if (nakup && nakup.date > den(p.datum_uplatneni)) throw new Chyba(400, 'Nákup je pozdější než uplatnění reklamace.');
  tx(() => {
    rozhodnuti(id, 'jiný doklad o koupi', b.uznano ? 'Koupě uznána' : 'Koupě neprokázána', { oduvodneni: popis, rozhodl_id: u.id });
    if (!b.uznano) { zmen(id, { zpusob_overeni_nakupu: 'jiný doklad' }); zamitni(id, `Zákazník neprokázal, že zboží koupil v naší prodejně. ${popis}`, u.jmeno); }
  });
  if (nakup) priradNakup(u, id, nakup, 'jiný doklad');
}
export function zmenitNakup(u, id) {
  vKroku(id, 'duvod');
  tx(() => { prejdi(id, 'overeni', 'Založen', { nakup_id: null, zpusob_overeni_nakupu: null }); zapis(id, u, 'Ověření nákupu se opakuje'); });
}
export function zadejDuvod(u, id, b) {
  const p = vKroku(id, 'duvod');
  const duvod = volba(b.duvod, ['vada', 'velikost', 'nechce'], 'Důvod'), pozadavek = volba(b.pozadavek, ['peníze', 'výměna'], 'Co zákazník chce');
  if (typeof b.zboziNenosene !== 'boolean') throw new Chyba(400, 'Vyberte, zda je zboží nenošené.');
  const dniOdNakupu = rozdilDni(p.nakup_datum, p.datum_uplatneni);
  const vstup = { duvod, pozadavek, zboziNenosene: b.zboziNenosene, dniOdNakupu };
  const r = vyhodnot('zpusob-vyrizeni', vstup);
  tx(() => {
    zmen(id, { duvod, pozadavek, zboziNenosene: +b.zboziNenosene, dniOdNakupu, zpusobVyrizeni: r.vysledek });
    rozhodnuti(id, 'DMN způsob vyřízení', r.vysledek, { pravidlo_id: r.pravidlo, verze_dmn: r.verze, vstupy: JSON.stringify(vstup), oduvodneni: r.popis, rozhodl_id: u.id });
    zapis(id, null, `Způsob vyřízení: ${r.vysledek} (pravidlo ${r.pravidlo}, verze ${r.verze})`);
    if (r.vysledek === 'Zamítnout') zamitni(id, r.popis, u.jmeno);
    else if (r.vysledek === 'Reklamace vady') prejdi(id, 'protokol', 'Reklamace vady');
    else if (r.vysledek === 'Vratka') prejdi(id, 'vratka', 'Vratka');
    else prejdi(id, 'vymena', 'Výměna');
  });
}

/* ---------- UC-02 Výměna ---------- */
const ODCHYLKA = 0.1;
export async function dostupnost(id, velikostB) {
  const p = vKroku(id, 'vymena');
  const v = velikostCisla(velikostB, 'Požadovaná velikost');
  try {
    const model = (await ext.skladModelu(p.model)).filter((x) => x.qty > 0);
    const skladem = model.some((x) => x.size === v);
    let jine = [];
    // Jiné modely nabízíme, když velikost chybí, nebo když by nešlo složit aspoň 2 páry.
    if (!skladem || model.length < 2) jine = (await Promise.all([v, v - 1, v + 1].map((s) => ext.alternativy(p.nakup_cena * (1 - ODCHYLKA), p.nakup_cena * (1 + ODCHYLKA), s)))).flat().filter((x) => x.model !== p.model);
    return { velikost: v, skladem, model, jine };
  } catch (e) {
    if (e instanceof ext.Nedostupne) return { velikost: v, nedostupne: true };
    throw e;
  }
}
export async function posliPozadavek(u, id, b) {
  const p = vKroku(id, 'vymena');
  let pary;
  if (b.rucne) { // sklad neodpovídá, prodavač ověřil velikosti sám
    pary = [...new Set((Array.isArray(b.rucne) ? b.rucne : []).map((v) => velikostCisla(v, 'Velikost')))].map((velikost) => ({ ean: null, model: p.model, velikost, cena: p.nakup_cena }));
  } else {
    const eany = [...new Set(Array.isArray(b.eany) ? b.eany.map(String) : [])].slice(0, 4);
    try {
      pary = (await Promise.all(eany.map((e) => ext.zboziDleEan(e)))).map((z) => {
        if (!z || z.qty < 1) throw new Chyba(409, 'Některý z vybraných párů už není skladem. Ověřte sklad znovu.');
        if (z.model !== p.model && Math.abs(z.price - p.nakup_cena) > p.nakup_cena * ODCHYLKA + 1e-6) throw new Chyba(400, 'Jiný model musí stát nejvýše o 10 % víc nebo míň.');
        return { ean: z.ean, model: z.model, velikost: z.size, cena: z.model === p.model ? p.nakup_cena : z.price };
      });
    } catch (e) { if (e instanceof ext.Nedostupne) throw new Chyba(503, 'Skladová evidence neodpovídá. Ověřte sklad ručně.'); throw e; }
  }
  if (pary.length < 2 || pary.length > 3) throw new Chyba(400, 'Vyberte 2 až 3 páry.');
  vKroku(id, 'vymena');
  tx(() => {
    const poz = vloz('pozadavek_sklad', { pripad_id: id, odeslano: tedIso() });
    for (const x of pary) vloz('pozadavek_par', { pozadavek_id: poz, ...x });
    prejdi(id, 'priprava', 'Výměna', { pozadovana_velikost: Number(String(b.velikost ?? '').replace(',', '.')) || null });
    zapis(id, u, `Požadavek skladníkovi: ${pary.map((x) => `${x.model} ${x.velikost}`).join(', ')}`);
    upozorni('skladník', id, 'požadavek', `Případ ${id}: přineste ${pary.length} páry k vyzkoušení.`);
  });
}
const posledniPozadavek = (id) => jeden('SELECT * FROM pozadavek_sklad WHERE pripad_id = ? ORDER BY id DESC LIMIT 1', id);
function dokonciPripravu(id) {
  const p = pripad(id);
  if (p.krok === 'priprava' && p.puvodni_stav && posledniPozadavek(id).prineseno) prejdi(id, 'zkouseni', 'Výměna');
}
export function prineseno(u, id) {
  vKroku(id, 'priprava');
  const r = posledniPozadavek(id);
  if (r.prineseno) throw new Chyba(409, 'Páry už jsou potvrzené jako přinesené.');
  tx(() => {
    proved('UPDATE pozadavek_sklad SET prineseno = ?, prinesl_id = ? WHERE id = ?', tedIso(), u.id, r.id);
    zmen(id, {});
    zapis(id, u, 'Páry přineseny na prodejnu');
    upozorni('prodavač', id, 'přineseno', `Případ ${id}: skladník přinesl páry k vyzkoušení.`);
    dokonciPripravu(id);
  });
}
export function prevezmiPuvodni(u, id, b) {
  const p = vKroku(id, 'priprava');
  if (p.puvodni_stav) throw new Chyba(409, 'Původní pár už je v evidenci.');
  const stav = volba(b.stav, ['nový, v krabici', 'nový, bez krabice', 'zkoušený'], 'Stav páru');
  const poznamka = String(b.poznamka ?? '').trim().slice(0, 1000) || null;
  tx(() => { zmen(id, { puvodni_stav: stav, puvodni_poznamka: poznamka }); zapis(id, u, `Původní pár převzat (${stav})`); dokonciPripravu(id); });
}
export function vyberPar(u, id, parId) {
  const p = vKroku(id, 'zkouseni');
  const par = jeden('SELECT * FROM pozadavek_par WHERE id = ? AND pozadavek_id = ?', Number(parId) || 0, posledniPozadavek(id).id);
  if (!par) throw new Chyba(400, 'Vyberte pár, který zákazníkovi sedí.');
  const rozdil = Math.round((par.cena - p.nakup_cena) * 100) / 100;
  tx(() => {
    proved('UPDATE pozadavek_par SET vybrany = 1 WHERE id = ?', par.id);
    vydejDoklad(p, 'výměnný doklad', 'Výměnný doklad', [['Nové zboží', `${par.model}, velikost ${par.velikost}`], ['Cena nového zboží', kc(par.cena)],
      [rozdil < 0 ? 'Vráceno zákazníkovi' : 'Doplatek', kc(Math.abs(rozdil))]], ['Původní zboží jsme převzali a vyměnili za nové zboží uvedené výše.'], ['Za prodejnu', 'Zákazník'], rozdil);
    if (rozdil) ext.zaradit(id, 'uzávěrka', { caseId: id, type: rozdil > 0 ? 'doplatek' : 'vrácení rozdílu', amount: Math.abs(rozdil), time: tedIso() });
    ext.zaradit(id, 'odpis', { ean: par.ean, model: par.model, size: par.velikost, qty: 1, reason: 'výměna' });
    prejdi(id, 'sklad', 'Výměna', { vyrizeno: tedIso() });
    zapis(id, u, `Vyměněno za ${par.model} ${par.velikost}`);
    upozorni('skladník', id, 'vrácení', `Případ ${id}: vraťte zboží na sklad.`);
  });
}
export function naVratku(u, id) {
  const p = vKroku(id, 'vymena', 'zkouseni');
  tx(() => { prejdi(id, 'vratka', 'Vratka'); zapis(id, u, p.krok === 'vymena' ? 'Zákazník si z nabídky nevybral, řeší se jako vratka' : 'Žádný pár nesedí, řeší se jako vratka'); });
}

/* ---------- Vratka ---------- */
export const formaVratky = (p) => (p.dniOdNakupu <= 30 ? 'peníze' : 'poukázka');
export function vyridVratku(u, id, b) {
  const p = vKroku(id, 'vratka');
  const forma = formaVratky(p);
  if (b.forma !== forma) throw new Chyba(400, forma === 'poukázka' ? 'Po 30 dnech od nákupu lze vydat jen poukázku.' : 'Do 30 dní od nákupu se vracejí peníze.');
  tx(() => {
    if (forma === 'poukázka') vydejDoklad(p, 'poukázka', 'Poukázka na zboží', [['Hodnota poukázky', kc(p.nakup_cena)]], ['Poukázku lze uplatnit na nákup libovolného zboží v naší prodejně.'], ['Za prodejnu'], p.nakup_cena);
    ext.zaradit(id, 'uzávěrka', { caseId: id, type: forma, amount: p.nakup_cena, time: tedIso() });
    prejdi(id, 'sklad', 'Vratka', { vyrizeno: tedIso() });
    zapis(id, u, forma === 'peníze' ? `Vráceny peníze ${kc(p.nakup_cena)}` : `Vydána poukázka ${kc(p.nakup_cena)}`);
    upozorni('skladník', id, 'vrácení', `Případ ${id}: vraťte zboží na sklad.`);
  });
}
export function vracenoNaSklad(u, id) {
  const p = vKroku(id, 'sklad');
  tx(() => {
    proved('UPDATE pozadavek_sklad SET vraceno = ? WHERE pripad_id = ?', tedIso(), id);
    ext.zaradit(id, 'naskladnění', { ean: p.ean, model: p.model, size: p.velikost, qty: 1, reason: p.stav });
    prejdi(id, 'hotovo', 'Uzavřen', { uzavreno: tedIso() });
    zapis(id, u, 'Zboží vráceno na sklad, případ uzavřen');
  });
}

/* ---------- UC-03 Reklamace vady ---------- */
export function ulozProtokol(u, id, b, fotky) {
  const p = vKroku(id, 'protokol');
  const kat = jeden('SELECT * FROM kategorie_vady WHERE kod = ?', String(b.kategorie ?? ''));
  if (!kat) throw new Chyba(400, 'Vyberte typ vady z katalogu.');
  const popis = text(b.popis, 'Jak k poškození došlo', 4000);
  if (!fotky.length) throw new Chyba(400, 'Přidejte aspoň jednu fotku, bez ní nejde protokol uložit.');
  const vstup = { kategorieVady: kat.kategorieVady, dniOdNakupu: p.dniOdNakupu };
  const r = vyhodnot('posouzeni-vady', vstup);
  return tx(() => {
    const prot = vloz('protokol', { pripad_id: id, kategorie_vady_kod: kat.kod, popis_poskozeni: popis, vysledekPosouzeni: r.vysledek, vytvoreno: tedIso() });
    for (const f of fotky) vloz('fotografie', { protokol_id: prot, ...f });
    const lhuta = datum(Date.parse(p.datum_uplatneni) + 30 * DEN);
    vydejDoklad(p, 'potvrzení o uplatnění', 'Potvrzení o uplatnění reklamace', [['Typ vady', `${kat.kod} ${kat.nazev}`], ['Popis', popis], ['Zákazník požaduje', p.pozadavek], ['Počet fotografií', fotky.length], ['Přijal(a)', u.jmeno]],
      [`Reklamaci vyřídíme nejpozději do ${lhuta}. O výsledku vás budeme informovat.`], ['Za prodejnu', 'Zákazník']);
    rozhodnuti(id, 'DMN posouzení vady', r.vysledek, { pravidlo_id: r.pravidlo, verze_dmn: r.verze, vstupy: JSON.stringify(vstup), oduvodneni: r.popis, rozhodl_id: u.id });
    zapis(id, u, `Sepsán reklamační protokol (${kat.nazev})`);
    zapis(id, null, `Posouzení vady: ${r.vysledek} (pravidlo ${r.pravidlo}, verze ${r.verze})`);
    if (r.vysledek === 'Uznat') prejdi(id, 'vraceni_vada', 'Reklamace vady');
    else { prejdi(id, 'prezkum', 'Ke schválení'); upozorni('vedoucí', id, 'ke schválení', `Případ ${id} čeká na rozhodnutí (${r.vysledek.toLowerCase()}).`); }
    return r.vysledek;
  });
}
export function prezkoumej(u, id, b) {
  vKroku(id, 'prezkum');
  const v = volba(b.vysledek, ['Uznat', 'Zamítnout'], 'Rozhodnutí');
  const duvod = v === 'Zamítnout' ? text(b.oduvodneni, 'Odůvodnění') : String(b.oduvodneni ?? '').trim().slice(0, 2000) || null;
  tx(() => {
    rozhodnuti(id, 'vedoucí', v, { oduvodneni: duvod, rozhodl_id: u.id });
    zapis(id, u, `Rozhodnutí vedoucího: ${v}`);
    if (v === 'Uznat') prejdi(id, 'vraceni_vada', 'Reklamace vady'); else zamitni(id, duvod, u.jmeno);
    upozorni('prodavač', id, 'rozhodnuto', `Případ ${id}: vedoucí rozhodl(a) „${v}“. Dejte vědět zákazníkovi.`);
  });
}
export function vratPenizeVada(u, id) {
  const p = vKroku(id, 'vraceni_vada');
  tx(() => {
    ext.zaradit(id, 'uzávěrka', { caseId: id, type: 'peníze', amount: p.nakup_cena, time: tedIso() });
    ext.zaradit(id, 'odpis', { ean: p.ean, model: p.model, size: p.velikost, qty: 1, reason: 'reklamace' });
    prejdi(id, 'postoupit', 'Reklamace vady', { vyrizeno: tedIso() });
    zapis(id, u, `Vráceny peníze za vadné zboží ${kc(p.nakup_cena)}`);
    upozorni('vedoucí', id, 'dodavatel', `Případ ${id}: pošlete uznanou reklamaci dodavateli.`);
  });
}
export function predejZamitnuti(u, id) {
  vKroku(id, 'zamitnuti');
  tx(() => { prejdi(id, 'hotovo', 'Zamítnuto', { vyrizeno: tedIso(), uzavreno: tedIso() }); zapis(id, u, 'Písemné zamítnutí předáno zákazníkovi'); });
}

/* ---------- Dodavatel ---------- */
export function navrhEmailu(p) {
  const pr = jeden('SELECT * FROM protokol r JOIN kategorie_vady k ON k.kod = r.kategorie_vady_kod WHERE pripad_id = ?', p.id);
  return {
    predmet: `Reklamace č. ${p.id}: ${p.model}, velikost ${p.velikost}`,
    text: `Dobrý den,\n\nposíláme uznanou reklamaci zboží z vaší dodávky.\n\nZboží: ${p.model}, velikost ${p.velikost}, EAN ${p.ean}\nDatum prodeje: ${datum(p.nakup_datum)}\nVada: ${pr.nazev}\nPopis: ${pr.popis_poskozeni}\n\nŽádáme o dobropis. V příloze jsou reklamační protokol a fotografie.\n\nDěkujeme za odpověď do 30 dnů.`,
  };
}
// Dodavatel dostává protokol bez jména a kontaktu zákazníka (NFR-04).
export const prilohyProDodavatele = (id) => [{ nazev: `protokol-${id}.pdf`, url: `/api/pripady/${id}/protokol.pdf` },
  ...vse('SELECT f.id, f.typ FROM fotografie f JOIN protokol p ON p.id = f.protokol_id WHERE p.pripad_id = ?', id).map((f, i) => ({ nazev: `fotka-${i + 1}.${f.typ === 'image/png' ? 'png' : 'jpg'}`, url: `/api/fotky/${f.id}` }))];
export function postup(u, id, b) {
  const p = vKroku(id, 'postoupit');
  const komu = String(b.komu ?? p.email_reklamace ?? '').trim();
  if (!platnyEmail(komu)) throw new Chyba(400, 'Zadejte platný e-mail dodavatele.');
  const predmet = text(b.predmet, 'Předmět', 200), obsah = text(b.text, 'Text', 10000);
  tx(() => {
    const cas = tedIso();
    vloz('email', { pripad_id: id, komu, predmet, text: obsah, prilohy: JSON.stringify(prilohyProDodavatele(id)), odeslano: cas });
    vloz('postoupeni', { pripad_id: id, komu, odeslano: cas, posledni_kontakt: cas });
    prejdi(id, 'dodavatel', 'U dodavatele');
    zapis(id, u, `Reklamace odeslána dodavateli (${komu})`);
  });
}
export function odpovedDodavatele(u, id, b) {
  const p = vKroku(id, 'dodavatel');
  const po = jeden('SELECT * FROM postoupeni WHERE pripad_id = ?', id);
  const odpoved = volba(b.odpoved, ['dobropis', 'zamítnuto', 'bez odpovědi'], 'Odpověď dodavatele');
  if (odpoved === 'bez odpovědi' && po.pocetUrgenci < 3) throw new Chyba(409, 'Ztrátu bez odpovědi lze zaúčtovat až po třetí urgenci.');
  const c = odpoved === 'dobropis' ? castka(b.castka, 'Částka dobropisu') : null;
  if (c > p.nakup_cena) throw new Chyba(400, `Dobropis nemůže být vyšší než cena zboží (${kc(p.nakup_cena)}).`);
  const duvod = odpoved === 'zamítnuto' ? text(b.duvod, 'Důvod zamítnutí') : null;
  tx(() => {
    proved('UPDATE postoupeni SET odpoved = ?, castka_dobropisu = ?, duvod_zamitnuti = ? WHERE pripad_id = ?', odpoved, c, duvod, id);
    prejdi(id, 'zauctovani', 'U dodavatele');
    zapis(id, u, `Odpověď dodavatele: ${odpoved}${c ? ` ${kc(c)}` : ''}`);
  });
}
export function zauctuj(u, id) {
  const p = vKroku(id, 'zauctovani');
  const po = jeden('SELECT * FROM postoupeni WHERE pripad_id = ?', id);
  const jako = po.odpoved === 'dobropis' ? 'dobropis' : 'ztráta', ztrata = Math.round((p.nakup_cena - (po.castka_dobropisu ?? 0)) * 100) / 100;
  tx(() => {
    proved('UPDATE postoupeni SET zauctovano_jako = ?, ztrata = ?, zauctovano = ? WHERE pripad_id = ?', jako, ztrata, tedIso(), id);
    prejdi(id, 'hotovo', 'Uzavřen', { uzavreno: tedIso() });
    zapis(id, u, jako === 'dobropis' ? `Zaúčtován dobropis ${kc(po.castka_dobropisu)}${ztrata ? `, zbytek ${kc(ztrata)} jako ztráta` : ''}` : `Škoda ${kc(ztrata)} zaúčtována jako ztráta`);
  });
}

/* ---------- Úkoly rolí ---------- */
export function ukolyRole(role) {
  return vse(`SELECT p.id, p.krok, p.krok_od, p.stav, p.puvodni_stav, p.datum_uplatneni, p.vyrizeno, p.duvod, o.model, o.velikost, o.ean, z.jmeno zakaznik
      FROM pripad p JOIN polozka o ON o.id = p.polozka_id JOIN zakaznik z ON z.id = p.zakaznik_id WHERE p.krok <> 'hotovo' ORDER BY p.krok_od`)
    .flatMap((p) => {
      const ukoly = [];
      if (p.krok === 'priprava') {
        const poz = posledniPozadavek(p.id);
        if (role === 'prodavač') ukoly.push(p.puvodni_stav ? null : 'Převzít původní pár');
        if (role === 'skladník' && !poz.prineseno) ukoly.push('Přinést páry na prodejnu');
      } else if (p.krok === 'dodavatel') {
        if (role === 'vedoucí' && jeden('SELECT pocetUrgenci FROM postoupeni WHERE pripad_id = ?', p.id).pocetUrgenci >= 3) ukoly.push('Zaúčtovat ztrátu, dodavatel neodpovídá');
      } else if (KROKY[p.krok][0] === role) ukoly.push(KROKY[p.krok][1]);
      return ukoly.filter(Boolean).map((ukol) => {
        const { puvodni_stav, zakaznik, ...zbytek } = p;
        const poz = role === 'skladník' && posledniPozadavek(p.id);
        return { ...zbytek, ukol, ...(role !== 'skladník' ? { zakaznik } : { pary: poz ? vse('SELECT model, velikost, ean, vybrany FROM pozadavek_par WHERE pozadavek_id = ?', poz.id) : [] }) };
      });
    });
}

/* ---------- Časovače ---------- */
export function casovace() {
  const nyni = Date.parse(tedIso());
  tx(() => {
    // FR-17: jediná připomínka úkolu vedoucího po 48 hodinách, úkol zůstává otevřený
    for (const p of vse("SELECT id, krok, krok_od FROM pripad WHERE krok IN ('prezkum','postoupit','zauctovani') AND pripomenuto = 0"))
      if (nyni - Date.parse(p.krok_od) >= 2 * DEN) {
        proved('UPDATE pripad SET pripomenuto = 1 WHERE id = ?', p.id);
        upozorni('vedoucí', p.id, 'připomínka', `Případ ${p.id}: úkol „${KROKY[p.krok][1]}“ čeká déle než 2 dny.`);
        zapis(p.id, null, 'Připomínka vedoucímu po 48 hodinách');
      }
    // NFR-06: upozornění 5 dní před koncem 30denní lhůty
    for (const p of vse("SELECT id, datum_uplatneni FROM pripad WHERE vyrizeno IS NULL AND lhuta_upozorneno = 0"))
      if (zbyvaDni(p) <= 5) {
        proved('UPDATE pripad SET lhuta_upozorneno = 1 WHERE id = ?', p.id);
        const z = zbyvaDni(p);
        upozorni('vedoucí', p.id, 'lhůta', z < 0 ? `Případ ${p.id}: 30denní lhůta na vyřízení už uplynula.` : `Případ ${p.id}: do konce 30denní lhůty zbývá dní: ${z}.`);
      }
    // FR-21: urgence dodavatele každých 30 dní, nejvýše 3×
    for (const po of vse("SELECT o.* FROM postoupeni o JOIN pripad p ON p.id = o.pripad_id WHERE p.krok = 'dodavatel' AND o.pocetUrgenci < 3"))
      if (nyni - Date.parse(po.posledni_kontakt) >= 30 * DEN) {
        const p = pripad(po.pripad_id), n = po.pocetUrgenci + 1;
        proved('UPDATE postoupeni SET pocetUrgenci = ?, posledni_kontakt = ? WHERE id = ?', n, tedIso(), po.id);
        vloz('email', { pripad_id: p.id, komu: po.komu, predmet: `${n}. urgence: reklamace č. ${p.id}`, text: `Dobrý den,\n\nna reklamaci č. ${p.id} (${p.model}, velikost ${p.velikost}) odeslanou ${datum(po.odeslano)} jsme zatím nedostali odpověď. Prosíme o vyjádření.`, prilohy: JSON.stringify(prilohyProDodavatele(p.id)), odeslano: tedIso() });
        zmen(p.id, {});
        zapis(p.id, null, `Odeslána ${n}. urgence dodavateli`);
        if (n === 3) upozorni('vedoucí', p.id, 'dodavatel', `Případ ${p.id}: odešla třetí urgence. Škodu lze zaúčtovat jako ztrátu.`);
      }
  });
}
export const zbyvaDni = (p) => 30 - rozdilDni(den(p.datum_uplatneni), tedIso());
