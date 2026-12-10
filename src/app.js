// HTTP API a přihlášení.
import express from 'express';
import multer from 'multer';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { writeFile, unlink } from 'node:fs/promises';
import { KOREN, SOUBORY, DEMO, jeden, vse, vloz, proved, tx, tedIso, ted, den, posunCas } from './db.js';
import { Chyba } from './chyba.js';
import { overHeslo, hashHesla } from './hesla.js';
import * as P from './proces.js';
import * as ext from './externi.js';
import { tabulky, ulozTabulku } from './dmn.js';
import { souborDokladu, vykresli } from './pdf.js';
import { stavSimulatoru, ukazkoveProdeje } from './simulator.js';

export const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'Content-Security-Policy': "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'", 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
  next();
});
app.use(express.static(path.join(KOREN, 'public')));
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const puvod = req.get('Origin');
  if (req.method !== 'GET' && puvod && URL.parse(puvod)?.host !== req.get('Host')) throw new Chyba(403, 'Požadavek z cizí stránky.');
  next();
}, express.json({ limit: '200kb' }));

/* ---------- přihlášení ---------- */
const token = (req) => req.headers.cookie?.match(/(?:^|;\s*)relace=([a-f0-9]{64})/)?.[1];
const pokusy = new Map();
const falesny = hashHesla('x');
app.post('/api/prihlaseni', (req, res) => {
  const login = String(req.body?.login ?? '').trim().toLowerCase(), klic = `${req.ip}|${login}`;
  const z = pokusy.get(klic);
  if (z && z.do > Date.now() && z.n >= 8) throw new Chyba(429, 'Příliš mnoho pokusů. Zkuste to za minutu.');
  const u = jeden('SELECT * FROM uzivatel WHERE login = ?', login);
  if (!overHeslo(String(req.body?.heslo ?? ''), u?.heslo_hash ?? falesny) || !u) {
    if (pokusy.size > 5000) pokusy.clear();
    pokusy.set(klic, { n: (z && z.do > Date.now() ? z.n : 0) + 1, do: Date.now() + 60000 });
    throw new Chyba(401, 'Nesprávné jméno nebo heslo.');
  }
  pokusy.delete(klic);
  proved('DELETE FROM relace WHERE plati_do < ?', Date.now());
  const t = randomBytes(32).toString('hex');
  vloz('relace', { token: t, uzivatel_id: u.id, plati_do: Date.now() + 12 * 3600000 });
  res.cookie('relace', t, { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: 12 * 3600000 });
  res.json({ jmeno: u.jmeno, role: u.role });
});
app.get('/api/rezim', (req, res) => res.json({ demo: DEMO }));
app.use('/api', (req, res, next) => {
  req.u = jeden('SELECT u.id, u.jmeno, u.role FROM relace r JOIN uzivatel u ON u.id = r.uzivatel_id WHERE r.token = ? AND r.plati_do > ?', token(req) ?? '', Date.now());
  if (!req.u) throw new Chyba(401, 'Přihlaste se.');
  next();
});
app.post('/api/odhlaseni', (req, res) => { proved('DELETE FROM relace WHERE token = ?', token(req)); res.clearCookie('relace'); res.json({}); });

const jen = (...role) => (req, res, next) => next(role.includes(req.u.role) ? undefined : new Chyba(403, 'Na tohle vaše role nemá oprávnění.'));
const prodej = jen('prodavač'), sklad = jen('skladník'), vedouci = jen('vedoucí'), kancelar = jen('prodavač', 'vedoucí');
app.param('id', (req, res, next, id) => next(/^\d{1,9}$/.test(id) ? undefined : new Chyba(404, 'Nenalezeno.')));
app.use('/api', (req, res, next) => { req.body ??= {}; next(); });

/* ---------- přehled, fronta úkolů, notifikace ---------- */
app.get('/api/prehled', (req, res) => res.json({
  ja: req.u, ukoly: P.ukolyRole(req.u.role).map((p) => ({ ...p, lhuta: p.vyrizeno ? null : P.zbyvaDni(p) })),
  notifikace: vse('SELECT * FROM notifikace WHERE role = ? ORDER BY precteno IS NOT NULL, id DESC LIMIT 30', req.u.role),
  selhani: req.u.role === 'vedoucí' ? vse("SELECT id, pripad_id, operace, data, chyba FROM fronta WHERE stav = 'selhalo'").map((f) => ({ ...f, data: JSON.parse(f.data) })) : [],
  demo: DEMO, cas: tedIso(), vypadek: DEMO && stavSimulatoru.vypadek,
}));
app.post('/api/notifikace/precteno', (req, res) => {
  proved('UPDATE notifikace SET precteno = ? WHERE role = ? AND precteno IS NULL AND id <= ?', tedIso(), req.u.role, Number(req.body.do) || 0);
  res.json({});
});

/* ---------- případy ---------- */
app.get('/api/pripady', kancelar, (req, res) => {
  const { stav = '', q = '' } = req.query, h = `%${String(q).trim().replace(/[\\%_]/g, '\\$&')}%`;
  res.json(vse(`SELECT p.id, p.stav, p.krok, p.datum_uplatneni, p.vyrizeno, z.jmeno zakaznik, o.model, o.velikost, o.ean
    FROM pripad p JOIN zakaznik z ON z.id = p.zakaznik_id JOIN polozka o ON o.id = p.polozka_id
    WHERE (?1 = '' OR p.stav = ?1) AND (CAST(p.id AS TEXT) = ?3 OR z.jmeno LIKE ?2 ESCAPE '\\' OR o.model LIKE ?2 ESCAPE '\\' OR o.ean LIKE ?2 ESCAPE '\\')
    ORDER BY p.id DESC LIMIT 200`, String(stav), h, String(q).trim())
    .map((p) => ({ ...p, krok: P.KROKY[p.krok][1], lhuta: p.vyrizeno ? null : P.zbyvaDni(p) })));
});
app.post('/api/pripady', prodej, (req, res) => res.status(201).json({ id: P.zaloz(req.u, req.body) }));

app.get('/api/pripady/:id', kancelar, (req, res) => {
  const p = P.pripad(+req.params.id), ved = req.u.role === 'vedoucí';
  const poz = jeden('SELECT * FROM pozadavek_sklad WHERE pripad_id = ? ORDER BY id DESC LIMIT 1', p.id);
  const protokol = jeden('SELECT r.*, k.nazev, k.kategorieVady FROM protokol r JOIN kategorie_vady k ON k.kod = r.kategorie_vady_kod WHERE pripad_id = ?', p.id);
  const po = jeden('SELECT * FROM postoupeni WHERE pripad_id = ?', p.id);
  const uzavreno = p.uzavreno && new Date(p.uzavreno);
  if (uzavreno) uzavreno.setFullYear(uzavreno.getFullYear() + 3);
  res.json({
    ...p, ukol: P.KROKY[p.krok][1], resitel: P.KROKY[p.krok][0], lhuta: p.vyrizeno ? null : P.zbyvaDni(p), formaVratky: P.formaVratky(p), archivovatDo: uzavreno || null,
    pozadavek_sklad: poz && { ...poz, pary: vse('SELECT * FROM pozadavek_par WHERE pozadavek_id = ?', poz.id) },
    protokol: protokol && { ...protokol, fotky: vse('SELECT id FROM fotografie WHERE protokol_id = ?', protokol.id).map((f) => f.id) },
    rozhodnuti: vse('SELECT r.*, u.jmeno rozhodl FROM rozhodnuti r LEFT JOIN uzivatel u ON u.id = r.rozhodl_id WHERE pripad_id = ? ORDER BY r.id', p.id).map((r) => ({ ...r, vstupy: r.vstupy && JSON.parse(r.vstupy) })),
    doklady: vse('SELECT id, typ, castka, vydano FROM doklad WHERE pripad_id = ? ORDER BY id', p.id),
    udalosti: vse('SELECT cas, kdo, text FROM udalost WHERE pripad_id = ? ORDER BY id DESC', p.id),
    jinePripady: p.id_pokladna ? vse('SELECT p.id, p.stav FROM pripad p JOIN nakup n ON n.id = p.nakup_id JOIN polozka o ON o.id = p.polozka_id WHERE n.id_pokladna = ? AND o.ean = ? AND p.id <> ?', p.id_pokladna, p.ean, p.id) : [],
    ...(ved ? { postoupeni: po ?? null, navrhEmailu: p.krok === 'postoupit' ? P.navrhEmailu(p) : null } : {}),
  });
});

const akce = (cesta, role, fn) => app.post('/api/pripady/:id/' + cesta, role, async (req, res) => {
  const v = await fn(req.u, +req.params.id, req.body);
  await ext.zpracujFrontu();
  res.json(v ?? {});
});
akce('nakup', prodej, P.hledejNakup);
akce('zmenit-nakup', prodej, P.zmenitNakup);
akce('jiny-doklad', prodej, P.jinyDoklad);
akce('duvod', prodej, P.zadejDuvod);
app.get('/api/pripady/:id/dostupnost', prodej, async (req, res) => res.json(await P.dostupnost(+req.params.id, req.query.velikost)));
akce('pozadavek', prodej, P.posliPozadavek);
akce('prineseno', sklad, P.prineseno);
akce('puvodni', prodej, P.prevezmiPuvodni);
akce('vybrat-par', prodej, (u, id, b) => P.vyberPar(u, id, b.par));
akce('na-vratku', prodej, P.naVratku);
akce('vratka', prodej, P.vyridVratku);
akce('vraceno-na-sklad', sklad, P.vracenoNaSklad);
akce('prezkum', vedouci, P.prezkoumej);
akce('vraceni-vada', prodej, P.vratPenizeVada);
akce('predano-zamitnuti', prodej, P.predejZamitnuti);
akce('postoupit', vedouci, P.postup);
akce('odpoved', vedouci, P.odpovedDodavatele);
akce('zauctovat', vedouci, P.zauctuj);

const nahraj = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 8, fields: 5, parts: 14 } }).array('fotky', 8);
const typFotky = (b) => (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? ['image/jpeg', 'jpg'] : b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ? ['image/png', 'png'] : null);
app.post('/api/pripady/:id/protokol', prodej, nahraj, async (req, res) => {
  const fotky = (req.files ?? []).map((f) => {
    const t = typFotky(f.buffer);
    if (!t) throw new Chyba(400, 'Fotky musí být ve formátu JPEG nebo PNG.');
    return { data: f.buffer, typ: t[0], soubor: `${req.params.id}-foto-${crypto.randomUUID()}.${t[1]}` };
  });
  const smaz = () => Promise.allSettled(fotky.map((f) => unlink(path.join(SOUBORY, f.soubor))));
  try {
    await Promise.all(fotky.map((f) => writeFile(path.join(SOUBORY, f.soubor), f.data)));
    res.json({ vysledek: P.ulozProtokol(req.u, +req.params.id, req.body ?? {}, fotky.map(({ soubor, typ }) => ({ soubor, typ }))) });
  } catch (e) { await smaz(); throw e; }
});

/* ---------- soubory a e-maily ---------- */
app.get('/api/fotky/:id', kancelar, (req, res) => {
  const f = jeden('SELECT * FROM fotografie WHERE id = ?', +req.params.id);
  if (!f) throw new Chyba(404, 'Fotka neexistuje.');
  res.type(f.typ).sendFile(f.soubor, { root: SOUBORY });
});
const posliPdf = async (res, soubor) => res.type('pdf').set('Content-Disposition', 'inline').sendFile(path.basename(await soubor), { root: SOUBORY });
app.get('/api/doklady/:id/pdf', kancelar, async (req, res) => {
  if (!jeden('SELECT 1 FROM doklad WHERE id = ?', +req.params.id)) throw new Chyba(404, 'Doklad neexistuje.');
  await posliPdf(res, souborDokladu(+req.params.id));
});
app.get('/api/pripady/:id/protokol.pdf', kancelar, async (req, res) => {
  const p = P.pripad(+req.params.id);
  const r = jeden('SELECT r.*, k.nazev, k.kategorieVady FROM protokol r JOIN kategorie_vady k ON k.kod = r.kategorie_vady_kod WHERE pripad_id = ?', p.id);
  if (!r) throw new Chyba(404, 'Protokol neexistuje.');
  await posliPdf(res, vykresli({
    nadpis: `Reklamační protokol č. ${p.id}`, odstavce: [], podpisy: ['Za prodejnu'],
    radky: [['Zboží', `${p.model}, velikost ${p.velikost}`], ['Čárový kód', p.ean], ['Dodavatel', p.dodavatel ?? 'neuveden'], ['Datum prodeje', P.datum(p.nakup_datum)], ['Reklamace uplatněna', P.datum(p.datum_uplatneni)], ['Kategorie vady', r.kategorieVady], ['Typ vady', `${r.kategorie_vady_kod} ${r.nazev}`], ['Popis', r.popis_poskozeni], ['Protokol sepsán', P.datum(r.vytvoreno)]],
  }, `${p.id}-protokol.pdf`));
});
app.post('/api/doklady/:id/email', prodej, (req, res) => {
  const d = jeden('SELECT * FROM doklad WHERE id = ?', +req.params.id);
  if (!d) throw new Chyba(404, 'Doklad neexistuje.');
  const p = P.pripad(d.pripad_id);
  if (!p.email) throw new Chyba(400, 'Zákazník nemá uvedený e-mail. Doklad vytiskněte.');
  tx(() => {
    vloz('email', { pripad_id: p.id, komu: p.email, predmet: JSON.parse(d.obsah).nadpis, text: `Dobrý den,\n\nv příloze posíláme dokument k případu č. ${p.id}.\n\nProdejna obuvi`, prilohy: JSON.stringify([{ nazev: `${d.typ}.pdf`, url: `/api/doklady/${d.id}/pdf` }]), odeslano: tedIso() });
    P.zapis(p.id, req.u, `Doklad „${d.typ}“ odeslán e-mailem zákazníkovi`);
  });
  res.json({});
});

/* ---------- číselníky a správa ---------- */
app.get('/api/zbozi/:ean', prodej, async (req, res) => {
  if (!/^\d{13}$/.test(req.params.ean)) throw new Chyba(400, 'Čárový kód musí mít 13 číslic.');
  try {
    const z = await ext.zboziDleEan(req.params.ean);
    res.json(z ? { model: z.model, velikost: z.size, dodavatel_id: z.supplierId, dodavatel: jeden('SELECT nazev FROM dodavatel WHERE id = ?', z.supplierId)?.nazev } : { nenalezeno: true });
  } catch (e) { if (e instanceof ext.Nedostupne) return res.json({ nedostupne: true }); throw e; }
});
app.get('/api/katalog', kancelar, (req, res) => res.json(vse('SELECT * FROM kategorie_vady ORDER BY kod')));
app.get('/api/dmn', kancelar, (req, res) => res.json(tabulky()));
app.put('/api/dmn/:klic', vedouci, (req, res) => res.json(ulozTabulku(req.params.klic, req.body.pravidla, req.u.jmeno)));
app.get('/api/posta', vedouci, (req, res) => res.json(vse('SELECT * FROM email ORDER BY id DESC LIMIT 200').map((e) => ({ ...e, prilohy: JSON.parse(e.prilohy) }))));
app.get('/api/uzaverka', vedouci, (req, res) => {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(req.query.den ?? '') ? req.query.den : den();
  res.json({
    den: d,
    zapisy: vse("SELECT * FROM fronta WHERE operace = 'uzávěrka' ORDER BY id").filter((f) => den(f.vytvoreno) === d).map((f) => ({ pripad_id: f.pripad_id, cas: f.vytvoreno, stav: f.stav, ...JSON.parse(f.data) })),
    ucetni: vse('SELECT * FROM postoupeni WHERE zauctovano IS NOT NULL').filter((z) => den(z.zauctovano) === d),
  });
});
app.post('/api/fronta/:id/:co', vedouci, async (req, res) => {
  const f = jeden("SELECT * FROM fronta WHERE id = ? AND stav = 'selhalo'", +req.params.id);
  if (!f || !['opakovat', 'rucne'].includes(req.params.co)) throw new Chyba(404, 'Zápis už je vyřízený.');
  proved('UPDATE fronta SET stav = ? WHERE id = ?', req.params.co === 'rucne' ? 'ručně' : 'čeká', f.id);
  if (req.params.co === 'rucne') P.zapis(f.pripad_id, req.u, `Zápis „${f.operace}“ provedla prodejna ručně`);
  else await ext.zpracujFrontu();
  res.json({ stav: jeden('SELECT stav FROM fronta WHERE id = ?', f.id).stav });
});

/* ---------- ukázkový režim ---------- */
if (DEMO) {
  app.get('/api/demo', (req, res) => res.json({ prodeje: ukazkoveProdeje(), cas: ted() }));
  app.post('/api/demo/cas', vedouci, (req, res) => {
    const dny = Number(req.body.dny);
    if (![1, 2, 30].includes(dny)) throw new Chyba(400, 'Neplatný posun.');
    posunCas(dny);
    P.casovace();
    res.json({});
  });
  app.post('/api/demo/vypadek', jen('prodavač', 'vedoucí'), (req, res) => { stavSimulatoru.vypadek = !!req.body.zapnuto; res.json({}); });
}

app.use('/api', () => { throw new Chyba(404, 'Nenalezeno.'); });
app.use((e, req, res, next) => {
  if (res.headersSent) return next(e);
  if (e instanceof multer.MulterError) e = new Chyba(400, e.code === 'LIMIT_FILE_SIZE' ? 'Fotka může mít nejvýše 10 MB.' : 'Nahrajte nejvýše 8 fotek.');
  else if (e instanceof ext.Nedostupne) e = new Chyba(503, 'Pokladní nebo skladový systém neodpovídá.');
  else if (!(e instanceof Chyba)) {
    if (e.status >= 400 && e.status < 500) e = new Chyba(e.status, 'Neplatný požadavek.');
    else { console.error(e); e = new Chyba(500, 'Něco se pokazilo. Zkuste to znovu.'); }
  }
  res.status(e.status).json({ chyba: e.message });
});
