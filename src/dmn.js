// Vyhodnocení rozhodovacích tabulek (hit policy FIRST: platí první vyhovující pravidlo).
import { jeden, vse, vloz, tedIso } from './db.js';
import { Chyba } from './chyba.js';

const CISLO = /^(<=|>=|<|>|=)?\s*(\d+)$/;
function plati(podminka, hodnota, typ) {
  if (podminka === undefined || podminka === null || podminka === '') return true;
  if (typ !== 'cislo') return podminka === hodnota;
  const [, op = '=', n] = String(podminka).match(CISLO);
  return { '<=': hodnota <= +n, '>=': hodnota >= +n, '<': hodnota < +n, '>': hodnota > +n, '=': hodnota === +n }[op];
}
const najdi = (t, vstup) => t.pravidla.find((p) => t.vstupy.every((v) => plati(p.kdyz[v.nazev], vstup[v.nazev], v.typ)));

export function tabulka(klic) {
  const r = jeden('SELECT * FROM dmn WHERE klic = ? ORDER BY verze DESC LIMIT 1', klic);
  if (!r) throw new Chyba(404, 'Tabulka neexistuje.');
  return { ...JSON.parse(r.obsah), verze: r.verze, zmenil: r.zmenil, cas: r.cas };
}
export const tabulky = () => vse('SELECT DISTINCT klic FROM dmn ORDER BY klic DESC').map((r) => tabulka(r.klic));

export function vyhodnot(klic, vstup) {
  const t = tabulka(klic);
  const p = najdi(t, vstup);
  if (!p) throw new Chyba(422, `Tabulka „${t.nazev}“ nemá pro tento případ žádné pravidlo.`);
  return { vysledek: p.pak, pravidlo: p.id, verze: String(t.verze), popis: p.popis };
}

/** Uloží novou verzi tabulky. Mění se jen pravidla, struktura vstupů a výstupů zůstává. */
export function ulozTabulku(klic, pravidla, kdo) {
  const { verze, zmenil, cas, ...t } = tabulka(klic);
  if (!Array.isArray(pravidla) || !pravidla.length || pravidla.length > 100) throw new Chyba(400, 'Tabulka musí mít aspoň jedno pravidlo.');
  const idcka = new Set();
  t.pravidla = pravidla.map((p) => {
    const id = String(p?.id ?? '').trim(), popis = String(p?.popis ?? '').trim();
    if (!id || idcka.has(id)) throw new Chyba(400, 'Každé pravidlo musí mít vlastní ID.');
    idcka.add(id);
    if (!popis) throw new Chyba(400, `Pravidlo ${id} nemá odůvodnění.`);
    if (!t.vystup.hodnoty.includes(p.pak)) throw new Chyba(400, `Pravidlo ${id} má neplatný výsledek.`);
    const kdyz = {};
    for (const v of t.vstupy) {
      const h = p.kdyz?.[v.nazev];
      if (h === undefined || h === null || h === '') continue;
      const ok = v.typ === 'enum' ? v.hodnoty.includes(h) : v.typ === 'bool' ? typeof h === 'boolean' : CISLO.test(String(h).trim());
      if (!ok) throw new Chyba(400, `Pravidlo ${id}: neplatná podmínka „${v.popis}“. U čísel použijte např. <=30 nebo >90.`);
      kdyz[v.nazev] = v.typ === 'cislo' ? String(h).trim() : h;
    }
    return { id, kdyz, pak: p.pak, popis };
  });
  // Kontrola úplnosti: každá kombinace vstupů musí mít výsledek. U čísel stačí okolí hranic.
  const hranice = new Set([0, 1e6]);
  for (const p of t.pravidla) for (const v of t.vstupy) if (v.typ === 'cislo' && p.kdyz[v.nazev]) {
    const n = +p.kdyz[v.nazev].match(CISLO)[2];
    [n - 1, n, n + 1].forEach((x) => x >= 0 && hranice.add(x));
  }
  let kombinace = [{}];
  for (const v of t.vstupy) {
    const h = v.typ === 'enum' ? v.hodnoty : v.typ === 'bool' ? [true, false] : [...hranice];
    kombinace = kombinace.flatMap((k) => h.map((x) => ({ ...k, [v.nazev]: x })));
  }
  const dira = kombinace.find((k) => !najdi(t, k));
  if (dira) throw new Chyba(400, 'Chybí pravidlo pro: ' + t.vstupy.map((v) => `${v.popis} = ${dira[v.nazev] === true ? 'ano' : dira[v.nazev] === false ? 'ne' : dira[v.nazev]}`).join(', '));
  vloz('dmn', { klic, verze: verze + 1, obsah: JSON.stringify(t), zmenil: kdo, cas: tedIso() });
  return tabulka(klic);
}
