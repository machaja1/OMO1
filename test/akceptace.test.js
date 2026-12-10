// Akceptační testy podle kapitoly 6 zadání. Spouští skutečný server nad dočasnými daty.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'reklamace-'));
const { spust } = await import('../src/server.js');
const { vyhodnot } = await import('../src/dmn.js');
const { jeden, vse, den, ted, DEN } = await import('../src/db.js');
const { DatabaseSync } = await import('node:sqlite');

let s, sim;
const cookies = {};
async function api(role, cesta, telo, metoda) {
  const form = telo instanceof FormData;
  const r = await fetch(`${s.url}/api/${cesta}`, { method: metoda ?? (telo ? 'POST' : 'GET'), headers: { cookie: cookies[role] ?? '', ...(telo && !form ? { 'Content-Type': 'application/json' } : {}) }, body: form ? telo : telo && JSON.stringify(telo) });
  const typ = r.headers.get('content-type') ?? '';
  return { status: r.status, hlavicky: r.headers, data: typ.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
}
async function ok(...a) { const r = await api(...a); assert.ok(r.status < 300, JSON.stringify(r.data)); return r.data; }
before(async () => {
  s = await spust(0);
  sim = new DatabaseSync(path.join(process.env.DATA_DIR, 'simulator.db'));
  for (const login of ['prodavac', 'skladnik', 'vedouci']) cookies[login] = (await api('', 'prihlaseni', { login, heslo: 'heslo123' })).hlavicky.get('set-cookie').split(';')[0];
});
after(() => { s.konec(); sim.close(); rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

const prodejU = (id) => sim.prepare('SELECT p.*, z.ean, z.model, z.size, z.price FROM prodej p JOIN prodej_polozka i ON i.prodej_id = p.id JOIN zbozi z ON z.ean = i.ean WHERE p.id = ?').get(id);
const kusu = (ean) => sim.prepare('SELECT qty FROM zbozi WHERE ean = ?').get(ean).qty;
const detail = (id, role = 'prodavac') => ok(role, `pripady/${id}`);
const predDny = (n) => den(ted().getTime() - n * DEN);
async function zaloz(z) {
  return (await ok('prodavac', 'pripady', { jmeno: 'Jana Nová', email: 'jana@example.cz', ean: z.ean, model: z.model, velikost: z.size })).id;
}
async function sUctenkou(uctenka, duvod) {
  const z = prodejU(uctenka), id = await zaloz(z);
  await ok('prodavac', `pripady/${id}/nakup`, { zpusob: 'účtenka', uctenka });
  if (duvod) await ok('prodavac', `pripady/${id}/duvod`, duvod);
  return { id, z };
}
async function sDokladem(dni, duvod) {
  const z = prodejU('U-1001'), id = await zaloz(z);
  await ok('prodavac', `pripady/${id}/jiny-doklad`, { uznano: true, popis: 'Záruční list', datum: predDny(dni), cena: z.price });
  await ok('prodavac', `pripady/${id}/duvod`, duvod);
  return { id, z };
}
const VADA = { duvod: 'vada', pozadavek: 'peníze', zboziNenosene: false };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
function protokol(kategorie, fotky = [png]) {
  const f = new FormData();
  f.set('kategorie', kategorie); f.set('popis', 'Podešev se odlepila při chůzi.');
  fotky.forEach((x, i) => f.append('fotky', new Blob([x], { type: 'image/png' }), `${i}.png`));
  return f;
}
const zv = (duvod, pozadavek, zboziNenosene, dniOdNakupu) => vyhodnot('zpusob-vyrizeni', { duvod, pozadavek, zboziNenosene, dniOdNakupu }).vysledek;

test('AK-01 založení případu', async () => {
  const d = await detail(await zaloz(prodejU('U-1001')));
  assert.equal(d.stav, 'Založen'); assert.ok(d.id > 0); assert.ok(Date.parse(d.datum_uplatneni));
  assert.equal((await api('prodavac', 'pripady', { jmeno: 'X', ean: '123' })).status, 400);
});
test('AK-02 nákup podle účtenky do 5 s', async () => {
  const t = Date.now(), { id } = await sUctenkou('U-1001'), d = await detail(id);
  assert.ok(Date.now() - t < 5000);
  assert.equal(d.nakup_cena, 2490); assert.equal(d.nakup_datum, prodejU('U-1001').date); assert.ok(d.dodavatel);
});
test('účtenka s jiným zbožím se nepřiřadí', async () => {
  const id = await zaloz(prodejU('U-1001'));
  assert.deepEqual(await ok('prodavac', `pripady/${id}/nakup`, { zpusob: 'účtenka', uctenka: 'U-1003' }), { nakupy: [], jineZbozi: true });
});
test('AK-03 nákup podle karty', async () => {
  const z = prodejU('U-1001'), id = await zaloz(z), b = { zpusob: 'karta', datum: z.date, castka: z.amount, karta4: '4321' };
  assert.equal((await ok('prodavac', `pripady/${id}/nakup`, b)).nakupy.length, 2);
  assert.equal((await api('prodavac', `pripady/${id}/nakup`, { ...b, karta4: '1234567812344321' })).status, 400);
  await ok('prodavac', `pripady/${id}/nakup`, { ...b, vybrano: 'U-1002' });
  const d = await detail(id);
  assert.equal(d.id_pokladna, 'U-1002'); assert.equal(d.karta_posl4, '4321');
});
test('AK-04, AK-15 neprokázaná koupě vede k písemnému zamítnutí', async () => {
  const id = await zaloz(prodejU('U-1001'));
  await ok('prodavac', `pripady/${id}/jiny-doklad`, { uznano: false, popis: 'Nečitelný papír.' });
  const d = await detail(id);
  assert.equal(d.stav, 'Zamítnuto');
  const dok = d.doklady.find((x) => x.typ === 'písemné zamítnutí');
  const obsah = jeden('SELECT obsah FROM doklad WHERE id = ?', dok.id).obsah;
  assert.match(obsah, /Nečitelný papír/); assert.match(obsah, /Petra Prodejná/);
  assert.equal((await ok('prodavac', `doklady/${dok.id}/pdf`)).subarray(0, 4).toString(), '%PDF');
  await ok('prodavac', `pripady/${id}/predano-zamitnuti`, {});
  assert.ok((await detail(id)).uzavreno);
});
test('AK-05 až AK-07 hranice způsobu vyřízení', () => {
  assert.equal(zv('vada', 'peníze', false, 730), 'Reklamace vady'); assert.equal(zv('vada', 'peníze', false, 731), 'Zamítnout');
  assert.equal(zv('velikost', 'peníze', true, 30), 'Vratka'); assert.equal(zv('velikost', 'peníze', true, 31), 'Výměna zboží');
  assert.equal(zv('nechce', 'výměna', true, 90), 'Výměna zboží'); assert.equal(zv('nechce', 'výměna', true, 91), 'Zamítnout');
  assert.equal(zv('nechce', 'výměna', false, 10), 'Zamítnout');
});
test('AK-05 počítání dní v aplikaci', async () => {
  assert.equal((await detail((await sDokladem(730, VADA)).id)).krok, 'protokol');
  assert.equal((await detail((await sDokladem(731, VADA)).id)).stav, 'Zamítnuto');
});
test('AK-08 až AK-09 výměna, souběh skladníka a prodavače', async () => {
  const { id, z } = await sUctenkou('U-1001', { duvod: 'velikost', pozadavek: 'výměna', zboziNenosene: true });
  const dost = await ok('prodavac', `pripady/${id}/dostupnost?velikost=43`);
  assert.equal(dost.skladem, false); assert.ok(dost.jine.length >= 2);
  for (const x of dost.jine) { assert.ok(x.qty > 0); assert.ok(Math.abs(x.price - z.price) <= z.price * 0.1); }
  const drahe = sim.prepare("SELECT ean FROM zbozi WHERE model = 'Sněžka Winter'").all().map((x) => x.ean);
  assert.equal((await api('prodavac', `pripady/${id}/pozadavek`, { eany: drahe.slice(0, 2) })).status, 400);
  assert.equal((await api('prodavac', `pripady/${id}/pozadavek`, { eany: [dost.jine[0].ean] })).status, 400);
  const levny = dost.jine.find((x) => x.price < z.price);
  await ok('prodavac', `pripady/${id}/pozadavek`, { eany: [levny.ean, dost.model[0].ean], velikost: 43 });
  const prehled = await ok('skladnik', 'prehled'), ukol = prehled.ukoly.find((u) => u.id === id);
  assert.equal(ukol.pary.length, 2); assert.equal(ukol.zakaznik, undefined);
  await ok('prodavac', `pripady/${id}/puvodni`, { stav: 'nový, v krabici' });
  assert.equal((await detail(id)).krok, 'priprava');
  await ok('skladnik', `pripady/${id}/prineseno`, {});
  let d = await detail(id);
  assert.equal(d.krok, 'zkouseni');
  const pred = [kusu(levny.ean), kusu(z.ean)];
  await ok('prodavac', `pripady/${id}/vybrat-par`, { par: d.pozadavek_sklad.pary.find((p) => p.ean === levny.ean).id });
  assert.equal((await api('prodavac', `pripady/${id}/vybrat-par`, { par: 1 })).status, 409);
  await ok('skladnik', `pripady/${id}/vraceno-na-sklad`, {});
  d = await detail(id);
  assert.equal(d.stav, 'Uzavřen'); assert.equal(d.doklady.find((x) => x.typ === 'výměnný doklad').castka, levny.price - z.price);
  assert.deepEqual([kusu(levny.ean), kusu(z.ean)], [pred[0] - 1, pred[1] + 1]);
});
test('AK-10 vratka: peníze do 30 dní, pak jen poukázka', async () => {
  const a = await sDokladem(30, { duvod: 'nechce', pozadavek: 'peníze', zboziNenosene: true });
  assert.equal((await detail(a.id)).krok, 'vratka');
  await ok('prodavac', `pripady/${a.id}/vratka`, { forma: 'peníze' });
  const b = await sDokladem(45, { duvod: 'velikost', pozadavek: 'výměna', zboziNenosene: true });
  await ok('prodavac', `pripady/${b.id}/na-vratku`, {});
  assert.equal((await api('prodavac', `pripady/${b.id}/vratka`, { forma: 'peníze' })).status, 400);
  await ok('prodavac', `pripady/${b.id}/vratka`, { forma: 'poukázka' });
  assert.equal((await detail(b.id)).doklady[0].typ, 'poukázka');
  const zapisy = sim.prepare('SELECT data FROM uzaverka').all().map((x) => JSON.parse(x.data));
  assert.equal(zapisy.find((x) => x.caseId === a.id).type, 'peníze'); assert.equal(zapisy.find((x) => x.caseId === b.id).type, 'poukázka');
});
test('AK-11 protokol vyžaduje fotku', async () => {
  const { id } = await sUctenkou('U-1001', VADA);
  assert.equal((await api('prodavac', `pripady/${id}/protokol`, protokol('VYR-01', []))).status, 400);
  assert.equal((await api('prodavac', `pripady/${id}/protokol`, protokol('VYR-01', [Buffer.from('<svg/>')]))).status, 400);
  await ok('prodavac', `pripady/${id}/protokol`, protokol('VYR-01'));
  const d = await detail(id), dok = d.doklady.find((x) => x.typ === 'potvrzení o uplatnění');
  assert.match(jeden('SELECT obsah FROM doklad WHERE id = ?', dok.id).obsah, new RegExp(`č\\. ${id}"`));
  assert.equal((await ok('prodavac', `doklady/${dok.id}/pdf`)).subarray(0, 4).toString(), '%PDF');
  assert.deepEqual(await ok('prodavac', `fotky/${d.protokol.fotky[0]}`), png);
});
test('AK-12 hranice posouzení vady', () => {
  const pv = (kategorieVady, dniOdNakupu) => vyhodnot('posouzeni-vady', { kategorieVady, dniOdNakupu }).vysledek;
  assert.deepEqual([pv('neurčitelná', 364), pv('neurčitelná', 365)], ['Uznat', 'Sporné']);
  assert.deepEqual([pv('nesprávné užívání', 364), pv('nesprávné užívání', 365)], ['Sporné', 'Návrh zamítnout']);
  assert.deepEqual([pv('výrobní vada', 1), pv('výrobní vada', 700), pv('opotřebení', 1), pv('opotřebení', 700)], ['Uznat', 'Uznat', 'Návrh zamítnout', 'Návrh zamítnout']);
});
test('AK-13, AK-14, AK-15, AK-18 rozhodnutí vedoucího a jediná připomínka', async () => {
  const { id } = await sUctenkou('U-1006', VADA);
  await ok('prodavac', `pripady/${id}/protokol`, protokol('NEU-01'));
  assert.ok((await ok('vedouci', 'prehled')).ukoly.some((u) => u.id === id));
  assert.equal((await api('prodavac', `pripady/${id}/prezkum`, { vysledek: 'Uznat' })).status, 403);
  const pripominky = () => vse("SELECT * FROM notifikace WHERE pripad_id = ? AND typ = 'připomínka'", id).length;
  await ok('vedouci', 'demo/cas', { dny: 1 }); assert.equal(pripominky(), 0);
  await ok('vedouci', 'demo/cas', { dny: 1 }); await ok('vedouci', 'demo/cas', { dny: 2 });
  assert.equal(pripominky(), 1); assert.equal((await detail(id)).krok, 'prezkum');
  assert.equal((await api('vedouci', `pripady/${id}/prezkum`, { vysledek: 'Zamítnout', oduvodneni: ' ' })).status, 400);
  await ok('vedouci', `pripady/${id}/prezkum`, { vysledek: 'Zamítnout', oduvodneni: 'Poškozeno nárazem.' });
  const d = await detail(id);
  assert.equal(d.stav, 'Zamítnuto'); assert.ok(d.doklady.some((x) => x.typ === 'písemné zamítnutí'));
  const r = d.rozhodnuti.find((x) => x.typ === 'DMN posouzení vady');
  assert.deepEqual([r.pravidlo_id, r.verze_dmn, r.vysledek, r.vstupy.kategorieVady], ['PV-3', '1', 'Sporné', 'neurčitelná']);
});
async function uDodavatele() {
  const { id, z } = await sUctenkou('U-1003', VADA);
  await ok('prodavac', `pripady/${id}/protokol`, protokol('VYR-01'));
  const pred = kusu(z.ean);
  await ok('prodavac', `pripady/${id}/vraceni-vada`, {});
  assert.equal(kusu(z.ean), pred - 1);
  assert.ok(sim.prepare('SELECT data FROM uzaverka').all().some((x) => JSON.parse(x.data).caseId === id));
  const n = (await detail(id, 'vedouci')).navrhEmailu;
  assert.equal((await api('prodavac', `pripady/${id}/postoupit`, n)).status, 403);
  await ok('vedouci', `pripady/${id}/postoupit`, n);
  return id;
}
test('AK-16, FR-22, FR-23 vrácení peněz, odeslání dodavateli a dobropis', async () => {
  const id = await uDodavatele();
  const mail = (await ok('vedouci', 'posta')).find((m) => m.pripad_id === id);
  assert.equal(mail.prilohy.length, 2); assert.doesNotMatch(mail.text, /Jana/);
  for (const p of mail.prilohy) await ok('vedouci', p.url.replace('/api/', ''));
  await ok('vedouci', `pripady/${id}/odpoved`, { odpoved: 'dobropis', castka: 3000 });
  await ok('vedouci', `pripady/${id}/zauctovat`, {});
  const d = await detail(id, 'vedouci');
  assert.equal(d.stav, 'Uzavřen'); assert.equal(d.postoupeni.ztrata, 290);
  assert.equal((await detail(id)).postoupeni, undefined);
});
test('AK-17 nejvýše tři urgence, pak ztráta', async () => {
  const id = await uDodavatele();
  assert.equal((await api('vedouci', `pripady/${id}/odpoved`, { odpoved: 'bez odpovědi' })).status, 409);
  for (let i = 0; i < 5; i++) await ok('vedouci', 'demo/cas', { dny: 30 });
  assert.equal(vse("SELECT * FROM email WHERE pripad_id = ? AND predmet LIKE '%urgence%'", id).length, 3);
  assert.ok((await ok('vedouci', 'prehled')).ukoly.some((u) => u.id === id && /ztrátu/.test(u.ukol)));
  await ok('vedouci', `pripady/${id}/odpoved`, { odpoved: 'bez odpovědi' });
  await ok('vedouci', `pripady/${id}/zauctovat`, {});
  assert.equal((await detail(id, 'vedouci')).postoupeni.zauctovano_jako, 'ztráta');
});
test('NFR-09 a 5.1 výpadek: případ počká, zápisy po 3 pokusech převezme vedoucí', async () => {
  const z = prodejU('U-1001');
  const v = await sDokladem(5, { duvod: 'nechce', pozadavek: 'peníze', zboziNenosene: true });
  const vym = await sDokladem(5, { duvod: 'velikost', pozadavek: 'výměna', zboziNenosene: true });
  await ok('prodavac', 'demo/vypadek', { zapnuto: true });
  const id = await zaloz(z);
  assert.deepEqual(await ok('prodavac', `pripady/${id}/nakup`, { zpusob: 'účtenka', uctenka: 'U-1001' }), { nedostupne: true });
  assert.equal((await detail(id)).stav, 'Čeká na ověření nákupu');
  assert.equal((await ok('prodavac', `pripady/${vym.id}/dostupnost?velikost=43`)).nedostupne, true);
  await ok('prodavac', `pripady/${vym.id}/pozadavek`, { rucne: [42, 44] });
  await ok('prodavac', `pripady/${v.id}/vratka`, { forma: 'peníze' });
  const f = (await ok('vedouci', 'prehled')).selhani.find((x) => x.pripad_id === v.id);
  assert.equal(jeden('SELECT pokusu FROM fronta WHERE id = ?', f.id).pokusu, 3);
  await ok('prodavac', 'demo/vypadek', { zapnuto: false });
  assert.equal((await ok('vedouci', `fronta/${f.id}/opakovat`, {})).stav, 'hotovo');
  await ok('prodavac', `pripady/${id}/nakup`, { zpusob: 'účtenka', uctenka: 'U-1001' });
  assert.equal((await detail(id)).stav, 'Založen');
});
test('NFR-03 role', async () => {
  assert.equal((await api('', 'prehled')).status, 401);
  assert.equal((await api('skladnik', 'pripady')).status, 403);
  assert.equal((await api('prodavac', 'uzaverka')).status, 403);
  assert.equal((await api('prodavac', 'dmn/posouzeni-vady', { pravidla: [] }, 'PUT')).status, 403);
  assert.equal((await fetch(`${s.url}/api/odhlaseni`, { method: 'POST', headers: { cookie: cookies.prodavac, origin: 'http://zly.example' } })).status, 403);
});
test('NFR-07 úprava DMN tabulky vytvoří novou verzi a hlídá úplnost', async () => {
  const t = (await ok('vedouci', 'dmn')).find((x) => x.klic === 'zpusob-vyrizeni');
  assert.equal((await api('vedouci', 'dmn/zpusob-vyrizeni', { pravidla: t.pravidla.slice(0, 5) }, 'PUT')).status, 400);
  t.pravidla[3].kdyz.dniOdNakupu = '<=14';
  assert.equal((await ok('vedouci', 'dmn/zpusob-vyrizeni', { pravidla: t.pravidla }, 'PUT')).verze, 2);
  assert.equal(zv('velikost', 'peníze', true, 15), 'Výměna zboží');
});
