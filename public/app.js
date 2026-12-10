const $ = (s, k = document) => k.querySelector(s);
const obsah = $('#obsah'), lista = $('#lista');
const e = (h) => String(h ?? '').replace(/[&<>"']/g, (z) => `&#${z.charCodeAt(0)};`);
const kc = (n) => (n == null ? '' : `${Number(n).toLocaleString('cs-CZ')}\u00a0Kč`);
const zona = { timeZone: 'Europe/Prague' };
const datum = (d) => (d ? new Date(d).toLocaleDateString('cs-CZ', zona) : '');
const cas = (d) => (d ? new Date(d).toLocaleString('cs-CZ', { ...zona, day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const dni = (n) => `${n} ${n === 1 ? 'den' : n >= 2 && n <= 4 ? 'dny' : 'dní'}`;
let ja = null, prehled = null, demo = false, pripad = null, vykresleno = 0;

async function api(cesta, telo, metoda) {
  const form = telo instanceof FormData;
  let r;
  try {
    r = await fetch('/api/' + cesta, { method: metoda ?? (telo ? 'POST' : 'GET'), headers: telo && !form ? { 'Content-Type': 'application/json' } : {}, body: form ? telo : telo && JSON.stringify(telo) });
  } catch { throw new Error('Server neodpovídá. Zkontrolujte připojení a zkuste to znovu.'); }
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && ja) { ja = null; prihlaseni(); }
  if (!r.ok) throw new Error(d.chyba ?? 'Něco se pokazilo.');
  return d;
}
let casHlasky;
function hlaska(t) { $('#hlaska').textContent = t; clearTimeout(casHlasky); casHlasky = setTimeout(() => ($('#hlaska').textContent = ''), 5000); }

/* ---------- stavebnice formulářů ---------- */
const pole = (nazev, jmeno, atr = '', pozn = '') => `<label class="p">${nazev}<input name="${jmeno}" ${atr}>${pozn && `<small>${pozn}</small>`}</label>`;
const volby = (nazev, jmeno, moznosti, vybrano) => `<fieldset><legend>${nazev}</legend><div class="volby">${moznosti.map(([h, t]) => `<label><input type="radio" name="${jmeno}" value="${e(h)}" required ${h === vybrano ? 'checked' : ''}>${t}</label>`).join('')}</div></fieldset>`;
const formular = (akce, telo, tlacitko = '', tridy = '') => `<form data-akce="${akce}">${telo}${tlacitko && `<div class="rada"><button class="${tridy}">${tlacitko}</button></div>`}</form>`;
const tlacitko = (akce, t, tridy = '', data = '') => `<button type="button" data-klik="${akce}" class="${tridy}" ${data}>${t}</button>`;
const stitekLhuty = (l) => (l == null ? '' : l < 0 ? `<span class="stit c">Po lhůtě ${dni(-l)}</span>` : `<span class="stit ${l <= 5 ? 'o' : ''}">Zbývá ${dni(l)}</span>`);
const stitekStavu = (s) => `<span class="stit ${{ Zamítnuto: 'c', Uzavřen: 'z', 'Ke schválení': 'o', 'Čeká na ověření nákupu': 'o' }[s] ?? ''}">${e(s)}</span>`;

/* ---------- přihlášení a lišta ---------- */
function prihlaseni() {
  lista.hidden = true; $('#zpravy')?.remove(); pripad = null;
  obsah.innerHTML = `<div class="prihl"><h1>Evidence reklamací</h1><p class="tlum">Výměny, vratky a reklamace vad na prodejně obuvi</p>
    <div class="karta">${formular('prihlasit', pole('Přihlašovací jméno', 'login', 'required autocomplete="username" autocapitalize="none"') + pole('Heslo', 'heslo', 'type="password" required autocomplete="current-password"'), 'Přihlásit se')}</div>
    ${demo ? '<p class="mal tlum">Ukázkové účty: <b>prodavac</b>, <b>skladnik</b>, <b>vedouci</b>. Heslo je u všech <b>heslo123</b>.</p>' : ''}</div>`;
}
function kresliListu() {
  const nav = { prodavač: [['', 'Úkoly'], ['pripady', 'Případy'], ['pravidla', 'Pravidla']], skladník: [['', 'Úkoly']], vedoucí: [['', 'Úkoly'], ['pripady', 'Případy'], ['uzaverka', 'Uzávěrka'], ['posta', 'Odeslaná pošta'], ['pravidla', 'Pravidla']] }[ja.role];
  if (demo) nav.push(['ukazka', 'Ukázková data']);
  const tady = location.hash.replace(/^#\/?/, '').split('/')[0].replace(/^(pripad|novy)$/, 'pripady');
  const nove = prehled.notifikace.filter((n) => !n.precteno).length;
  const html = `${prehled.vypadek ? '<div class="pruh">Ukázkový výpadek je zapnutý: pokladna ani sklad neodpovídají.</div>' : ''}<div class="lista"><nav aria-label="Hlavní">${nav.map(([c, t]) => `<a href="#/${c}" ${c === tady ? 'aria-current="page"' : ''}>${t}</a>`).join('')}</nav>
    <button type="button" data-klik="zpravy">Upozornění${nove ? ` (${nove})` : ''}</button><div class="kdo">${e(ja.jmeno)}<small>${e(ja.role)}</small></div><button type="button" data-klik="odhlasit">Odhlásit</button></div>`;
  if (lista.dataset.html !== html) {
    const fokus = lista.contains(document.activeElement) && document.activeElement.dataset.klik;
    lista.innerHTML = html; lista.dataset.html = html;
    if (fokus) $(`[data-klik="${fokus}"]`, lista)?.focus();
  }
  lista.hidden = false;
}

/* ---------- úkoly ---------- */
function strankaUkoly() {
  const { ukoly, selhani } = prehled;
  if (ja.role === 'skladník') return `<div class="hlava"><h1>Úkoly skladu</h1></div>${ukoly.map((u) => {
    const prinest = u.krok === 'priprava';
    const zbozi = prinest ? u.pary : [{ model: u.model, velikost: u.velikost, ean: u.ean, pozn: 'původní pár' }, ...u.pary.filter((p) => !p.vybrany).map((p) => ({ ...p, pozn: 'vyzkoušený pár' }))];
    return `<section class="karta sklad"><h2>${e(u.ukol)}</h2><p class="tlum">Případ ${u.id}, ${cas(u.krok_od)}</p><ul>${zbozi.map((p) => `<li><b class="cislo">${p.velikost}</b><span>${e(p.model)}<br><span class="ean tlum">${e(p.ean ?? 'bez čárového kódu')}</span>${p.pozn ? `<span class="tlum mal"> ${p.pozn}</span>` : ''}</span></li>`).join('')}</ul>
      ${tlacitko(prinest ? 'prineseno' : 'vraceno', prinest ? 'Páry jsem přinesl(a)' : 'Zboží je zpět na skladě', '', `data-id="${u.id}"`)}</section>`;
  }).join('') || '<div class="karta"><p>Teď není co nosit. Nový požadavek se tu objeví sám.</p></div>'}`;
  return `<div class="hlava"><h1>Úkoly</h1>${ja.role === 'prodavač' ? '<a class="tl" href="#/novy">Nový případ</a>' : ''}</div>
    ${selhani.length ? `<section class="karta"><h2>Zápisy, které se nepovedly</h2><p class="uvod">Ani třetí pokus neprošel. Zkuste zápis znovu, nebo ho proveďte ručně v pokladně či skladu.</p>${selhani.map((f) => `<div class="radek hlava"><div><b>Případ ${f.pripad_id}: ${e(f.operace)}</b><br><span class="tlum">${e(f.data.amount ? `${f.data.type}, ${kc(f.data.amount)}` : `${f.data.model}, velikost ${f.data.size}`)}. ${e(f.chyba)}.</span></div><div class="rada">${tlacitko('opakovat', 'Zkusit znovu', '', `data-id="${f.id}"`)}${tlacitko('rucne', 'Zapsáno ručně', 'vedl', `data-id="${f.id}"`)}</div></div>`).join('')}</section>` : ''}
    ${ukoly.map((u) => `<a class="ukol" href="#/pripad/${u.id}"><span class="v cislo">${u.velikost}</span><span><b>${e(u.ukol)}</b><br><span class="tlum">Případ ${u.id}, ${e(u.zakaznik)}, ${e(u.model)}</span></span><span class="rada">${u.stav === 'Čeká na ověření nákupu' ? stitekStavu(u.stav) : ''}${stitekLhuty(u.lhuta)}</span></a>`).join('') || `<div class="karta"><p>Všechno je hotové.${ja.role === 'prodavač' ? ' Když přijde zákazník s reklamací, založte nový případ.' : ''}</p></div>`}`;
}

/* ---------- seznam a založení ---------- */
let filtr = { q: '', stav: '' };
async function strankaPripady() {
  const stavy = ['Založen', 'Čeká na ověření nákupu', 'Výměna', 'Vratka', 'Reklamace vady', 'Ke schválení', 'Zamítnuto', 'U dodavatele', 'Uzavřen'];
  const r = await api('pripady?' + new URLSearchParams(filtr));
  return `<div class="hlava"><h1>Případy</h1>${ja.role === 'prodavač' ? '<a class="tl" href="#/novy">Nový případ</a>' : ''}</div><section class="karta">
    <form data-akce="filtr"><div class="tri">${pole('Hledat', 'q', `value="${e(filtr.q)}" placeholder="číslo, zákazník, model, EAN"`)}<label class="p">Stav<select name="stav"><option value="">Všechny</option>${stavy.map((s) => `<option ${s === filtr.stav ? 'selected' : ''}>${s}</option>`).join('')}</select></label><label class="p">&nbsp;<button>Hledat</button></label></div></form>
    <div class="tab"><table><thead><tr><th>Číslo</th><th>Zákazník</th><th>Zboží</th><th>Stav</th><th>Další krok</th><th>Lhůta</th></tr></thead><tbody>${r.map((p) => `<tr><td class="cislo"><a href="#/pripad/${p.id}">${p.id}</a></td><td>${e(p.zakaznik)}</td><td>${e(p.model)}, ${p.velikost}</td><td>${stitekStavu(p.stav)}</td><td>${e(p.krok)}</td><td>${stitekLhuty(p.lhuta)}</td></tr>`).join('') || '<tr><td colspan="6">Žádný případ neodpovídá hledání.</td></tr>'}</tbody></table></div></section>`;
}
const strankaNovy = () => `<div class="hlava"><h1>Nový případ</h1></div><section class="karta">${formular('zalozit', `
  ${pole('Čárový kód zboží (EAN)', 'ean', 'required inputmode="numeric" pattern="[0-9]{13}" maxlength="13" autocomplete="off" title="13 číslic"', 'Načtěte čtečkou nebo opište 13 číslic. Model a velikost se doplní samy.')}
  <p id="zboziInfo" class="tlum" role="status"></p><input type="hidden" name="dodavatel_id">
  <div class="dva">${pole('Model', 'model', 'required maxlength="120"')}${pole('Velikost', 'velikost', 'required inputmode="decimal"')}</div>
  ${pole('Jméno a příjmení zákazníka', 'jmeno', 'required maxlength="120" autocomplete="off"')}
  <div class="dva">${pole('E-mail', 'email', 'type="email" autocomplete="off"', 'Stačí jeden kontakt.')}${pole('Telefon', 'telefon', 'type="tel" autocomplete="off"')}</div>`, 'Založit případ')}</section>`;

/* ---------- detail: aktuální krok ---------- */
const dnes = () => new Date(prehled.cas).toLocaleDateString('sv-SE', zona);
const dalsiKrok = {
  overeni: (p) => `<p class="uvod">Zeptejte se na účtenku. Když ji zákazník nemá a platil kartou, najdeme nákup podle platby.</p>
    ${p.stav === 'Čeká na ověření nákupu' ? '<p class="upoz">Pokladna při posledním hledání neodpovídala. Případ je uložený, nákup můžete ověřit později.</p>' : ''}
    ${formular('uctenka', volby('Účtenka', 'zpusob', [['účtenka', 'Papírová'], ['digitální účtenka', 'Digitální']], 'účtenka') + pole('Číslo účtenky', 'uctenka', 'required maxlength="40" autocomplete="off"'), 'Najít nákup')}
    <details><summary>Nemá účtenku, platil kartou</summary>${formular('karta', `<div class="tri">${pole('Datum nákupu', 'datum', `type="date" required max="${dnes()}"`)}${pole('Zaplacená částka (Kč)', 'castka', 'required inputmode="decimal"', 'Celá částka z výpisu.')}${pole('Poslední 4 číslice karty', 'karta4', 'required inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" title="4 číslice"')}</div>`, 'Najít platby')}<div id="nakupy" role="status"></div></details>
    <details><summary>Jiný doklad o koupi</summary>${formular('jinyDoklad', `<label class="p">Co zákazník předložil<textarea name="popis" required></textarea></label>${volby('Je koupě u nás prokázaná?', 'uznano', [['ano', 'Ano, uznávám ji'], ['ne', 'Ne, není prokázaná']])}<div class="dva" id="dokladUdaje">${pole('Datum nákupu', 'datum', `type="date" max="${dnes()}"`)}${pole('Cena (Kč)', 'cena', 'inputmode="decimal"')}</div>`, 'Uložit posouzení')}</details>`,
  duvod: (p) => formular('duvod', volby('Proč zákazník zboží vrací?', 'duvod', [['vada', 'Má vadu'], ['velikost', 'Nesedí velikost'], ['nechce', 'Nechce ho']]) + volby('Co zákazník chce?', 'pozadavek', [['výměna', 'Výměnu'], ['peníze', 'Peníze']]) + volby('Je zboží nenošené?', 'nenosene', [['ano', 'Ano, nenošené'], ['ne', 'Ne, nošené']]), 'Určit způsob vyřízení') + `<details><summary>Našel se špatný nákup</summary>${tlacitko('zmenitNakup', 'Ověřit nákup znovu', 'vedl')}</details>`,
  vymena: (p) => `<p class="uvod">Zadejte velikost, kterou zákazník chce, a vyberte 2 až 3 páry k vyzkoušení.</p>${formular('dostupnost', `<div class="dva">${pole('Požadovaná velikost', 'velikost', 'required inputmode="decimal"')}<label class="p">&nbsp;<button>Ověřit sklad</button></label></div>`)}<div id="dostupnost" role="status"></div>
    <details><summary>Zákazník si nevybral</summary><p class="uvod">Případ se vyřídí jako vratka: ${p.formaVratky === 'peníze' ? 'zákazník dostane peníze' : 'od nákupu uběhlo víc než 30 dní, zákazník dostane poukázku'}.</p>${tlacitko('naVratku', 'Pokračovat vratkou', 'vedl')}</details>`,
  priprava: (p) => `<p class="uvod">${p.pozadavek_sklad.prineseno ? 'Skladník páry přinesl.' : 'Skladník dostal požadavek a nese páry.'} ${p.puvodni_stav ? 'Původní pár je zapsaný.' : 'Mezitím zapište původní pár.'}</p>${p.puvodni_stav ? '' : formular('puvodni', volby('Stav původního páru', 'stav', [['nový, v krabici', 'Nový, v krabici'], ['nový, bez krabice', 'Nový, bez krabice'], ['zkoušený', 'Zkoušený']]) + '<label class="p">Poznámka (nepovinná)<textarea name="poznamka" maxlength="1000"></textarea></label>', 'Zapsat původní pár')}`,
  zkouseni: (p) => formular('vybratPar', volby('Který pár zákazníkovi sedí?', 'par', p.pozadavek_sklad.pary.map((x) => { const r = Math.round((x.cena - p.nakup_cena) * 100) / 100; return [String(x.id), `${e(x.model)}, velikost ${x.velikost} (${r > 0 ? 'doplatek ' + kc(r) : r < 0 ? 'vrátit ' + kc(-r) : 'bez doplatku'})`]; })), 'Vystavit výměnný doklad') + `<details><summary>Žádný pár nesedí</summary>${tlacitko('naVratku', 'Pokračovat vratkou', 'vedl')}</details>`,
  vratka: (p) => `<p class="uvod">Od nákupu uběhlo ${dni(p.dniOdNakupu)}. ${p.formaVratky === 'peníze' ? 'Zákazník má nárok na vrácení peněz.' : 'Po 30 dnech vydáváme jen poukázku v hodnotě zboží.'}</p>${tlacitko('vratka', p.formaVratky === 'peníze' ? `Potvrdit vrácení ${kc(p.nakup_cena)}` : `Vystavit poukázku na ${kc(p.nakup_cena)}`)}`,
  protokol: (p) => formular('protokol', `<label class="p">Typ vady<select name="kategorie" required><option value="">Vyberte z katalogu</option>${Object.entries(Object.groupBy(p.katalog, (k) => k.kategorieVady)).map(([k, v]) => `<optgroup label="${e(k)}">${v.map((x) => `<option value="${x.kod}">${x.kod} ${e(x.nazev)}</option>`).join('')}</optgroup>`).join('')}</select><small id="popisVady"></small></label><label class="p">Jak k poškození došlo<textarea name="popis" required maxlength="4000"></textarea></label><label class="p">Fotky vady<input type="file" name="fotky" accept="image/jpeg,image/png" multiple required><small>Aspoň 1 fotka, nejvýše 8, JPEG nebo PNG do 10 MB.</small></label><div class="fotky" id="nahledy"></div>`, 'Uložit protokol'),
  prezkum: () => `<p class="uvod">Projděte protokol a fotky níže a rozhodněte.</p>${formular('prezkum', volby('Rozhodnutí', 'vysledek', [['Uznat', 'Uznat reklamaci'], ['Zamítnout', 'Zamítnout reklamaci']]) + '<label class="p">Odůvodnění<textarea name="oduvodneni" maxlength="2000"></textarea><small>U zamítnutí povinné. Zákazník ho uvidí v písemném zamítnutí.</small></label>', 'Potvrdit rozhodnutí')}`,
  vraceni_vada: (p) => `<p class="uvod">Vada je uznaná. Vraťte zákazníkovi peníze. Zápis do uzávěrky a odpis ze skladu proběhnou samy.</p>${tlacitko('vraceniVada', `Potvrdit vrácení ${kc(p.nakup_cena)}`)}`,
  postoupit: (p) => `<p class="uvod">E-mail je připravený, přiloží se protokol bez údajů o zákazníkovi a fotky.</p>${formular('postoupit', pole('Komu', 'komu', `type="email" required value="${e(p.email_reklamace)}"`) + pole('Předmět', 'predmet', `required value="${e(p.navrhEmailu.predmet)}"`) + `<label class="p">Text<textarea name="text" rows="12" required>${e(p.navrhEmailu.text)}</textarea></label>`, 'Odeslat dodavateli')}`,
  dodavatel: (p) => `<p class="uvod">Odesláno ${datum(p.postoupeni.odeslano)}, urgencí: ${p.postoupeni.pocetUrgenci} ze 3. Když dodavatel 30 dní neodpoví, urgence odejde sama.</p>${formular('odpoved', volby('Odpověď dodavatele', 'odpoved', [['dobropis', 'Dobropis'], ['zamítnuto', 'Zamítnutí'], ...(p.postoupeni.pocetUrgenci >= 3 ? [['bez odpovědi', 'Neodpověděl, zaúčtovat ztrátu']] : [])]) + `<div id="odpCastka" hidden>${pole('Částka dobropisu (Kč)', 'castka', `inputmode="decimal" value="${p.nakup_cena}"`)}</div><div id="odpDuvod" hidden>${pole('Důvod zamítnutí', 'duvod')}</div>`, 'Zapsat odpověď')}`,
  zauctovani: (p) => { const d = p.postoupeni.castka_dobropisu ?? 0, z = p.nakup_cena - d; return `<p class="uvod">Odpověď dodavatele: ${e(p.postoupeni.odpoved)}${p.postoupeni.duvod_zamitnuti ? ` (${e(p.postoupeni.duvod_zamitnuti)})` : ''}. ${d ? `Dobropis ${kc(d)}.` : ''} ${z ? `Ztráta ${kc(z)}.` : ''}</p>${tlacitko('zauctovat', d ? 'Zaúčtovat dobropis a uzavřít' : 'Zaúčtovat ztrátu a uzavřít')}`; },
  zamitnuti: (p) => `<p class="uvod">Vysvětlete zákazníkovi důvod a předejte mu písemné zamítnutí. Vytisknout nebo poslat ho můžete v části Doklady.</p>${tlacitko('predano', 'Zákazník zamítnutí dostal')}`,
};
const CEKA = { prezkum: 'O reklamaci rozhodne vedoucí. Řekněte zákazníkovi, že se mu ozveme, a předejte mu potvrzení z části Doklady.', sklad: 'Zákazník je vyřízený, předejte mu doklad z části Doklady. Skladník ještě vrátí zboží na sklad.', postoupit: 'Zákazník je vyřízený. Vedoucí teď pošle reklamaci dodavateli.', dodavatel: 'Zákazník je vyřízený. Čeká se na odpověď dodavatele.', zauctovani: 'Zákazník je vyřízený. Výsledek zaúčtuje vedoucí.' };
const NAZVY = { duvod: 'Důvod', pozadavek: 'Požadavek', zboziNenosene: 'Nenošené', dniOdNakupu: 'Dní od nákupu', kategorieVady: 'Kategorie vady' };
const hodnota = (h) => (h === true ? 'ano' : h === false ? 'ne' : h);

async function strankaPripad(id) {
  const p = (pripad = await api('pripady/' + id));
  if (p.krok === 'protokol' && ja.role === 'prodavač') p.katalog = await api('katalog');
  const muj = p.resitel === ja.role || (p.krok === 'dodavatel' && ja.role === 'vedoucí');
  const krok = p.krok === 'hotovo' ? `<section class="karta"><h2>${p.stav === 'Zamítnuto' ? 'Zamítnuto a předáno zákazníkovi' : 'Případ je uzavřený'}</h2><p class="tlum">Uzavřeno ${datum(p.uzavreno)}. Dokumenty uchovejte aspoň do ${datum(p.archivovatDo)}.</p></section>`
    : muj ? `<section class="karta krok"><h2>${e(p.krok === 'priprava' && p.puvodni_stav ? 'Čeká se na skladníka' : p.ukol)}</h2>${dalsiKrok[p.krok](p)}</section>`
    : `<section class="karta"><h2>${e(p.ukol)}</h2><p class="tlum">${e((ja.role === 'prodavač' && CEKA[p.krok]) || `Teď je na řadě ${p.resitel ?? 'dodavatel'}.`)}</p></section>`;
  const email = ja.role === 'prodavač' && p.email;
  return `<div class="stitek"><div><h1>Případ ${p.id}: ${e(p.model)}</h1><div class="rada"><span class="ean">${e(p.ean)}</span><span>${e(p.zakaznik)}</span>${stitekStavu(p.stav)}${stitekLhuty(p.lhuta)}</div></div><div class="vel"><span class="mal">velikost</span><b>${p.velikost}</b></div></div>
    ${p.jinePripady.length ? `<p class="upoz">Na stejné zboží z této účtenky už existuje případ: ${p.jinePripady.map((x) => `<a href="#/pripad/${x.id}">${x.id}</a> (${e(x.stav)})`).join(', ')}.</p>` : ''}
    <div class="sloupce"><div>${krok}
    ${p.rozhodnuti.length ? `<section class="karta"><h2>Rozhodnutí</h2>${p.rozhodnuti.map((r) => `<div class="radek"><h3>${e(r.vysledek)}</h3><p>${e(r.oduvodneni)}</p><p class="mal tlum">${e(r.typ)}${r.pravidlo_id ? `, pravidlo ${e(r.pravidlo_id)}, verze ${e(r.verze_dmn)}` : ''}. ${e(r.rozhodl)}, ${cas(r.cas)}${r.vstupy ? `<br>${Object.entries(r.vstupy).map(([k, v]) => `${NAZVY[k]}: ${e(hodnota(v))}`).join(', ')}` : ''}</p></div>`).join('')}</section>` : ''}
    ${p.protokol ? `<section class="karta"><h2>Reklamační protokol</h2><dl><dt>Vada</dt><dd>${e(p.protokol.kategorie_vady_kod)} ${e(p.protokol.nazev)} (${e(p.protokol.kategorieVady)})</dd><dt>Popis</dt><dd>${e(p.protokol.popis_poskozeni)}</dd><dt>Posouzení</dt><dd>${e(p.protokol.vysledekPosouzeni)}</dd></dl><div class="fotky">${p.protokol.fotky.map((f, i) => `<a href="/api/fotky/${f}" target="_blank"><img src="/api/fotky/${f}" alt="Fotka vady ${i + 1}"></a>`).join('')}</div></section>` : ''}
    </div><div>
    ${p.doklady.length ? `<section class="karta"><h2>Doklady</h2>${p.doklady.map((d) => `<div class="radek"><h3>${e(d.typ[0].toUpperCase() + d.typ.slice(1))}</h3><p class="mal tlum">${datum(d.vydano)}${d.castka ? `, ${d.castka < 0 ? 'vráceno ' : d.typ === 'výměnný doklad' ? 'doplatek ' : ''}${kc(Math.abs(d.castka))}` : ''}</p><div class="rada"><a class="tl vedl" href="/api/doklady/${d.id}/pdf" target="_blank">Otevřít a vytisknout</a>${email ? tlacitko('mail', 'Poslat e-mailem', 'vedl', `data-id="${d.id}"`) : ''}</div></div>`).join('')}</section>` : ''}
    <section class="karta"><h2>Údaje</h2><dl><dt>Kontakt</dt><dd>${[p.email, p.telefon].filter(Boolean).map(e).join('<br>')}</dd><dt>Uplatněno</dt><dd>${cas(p.datum_uplatneni)}</dd>${p.nakup_datum ? `<dt>Nákup</dt><dd>${datum(p.nakup_datum)}, ${kc(p.nakup_cena)}</dd><dt>Ověřeno</dt><dd>${e(p.zpusob_overeni_nakupu)}${p.id_pokladna ? `, ${e(p.id_pokladna)}` : ''}${p.karta_posl4 ? `<br>karta končí ${e(p.karta_posl4)}` : ''}</dd>` : ''}${p.dniOdNakupu != null ? `<dt>Od nákupu</dt><dd>${dni(p.dniOdNakupu)}</dd>` : ''}<dt>Dodavatel</dt><dd>${e(p.dodavatel ?? 'zatím neznámý')}</dd>${p.puvodni_stav ? `<dt>Původní pár</dt><dd>${e(p.puvodni_stav)}${p.puvodni_poznamka ? `<br>${e(p.puvodni_poznamka)}` : ''}</dd>` : ''}<dt>Založil(a)</dt><dd>${e(p.zalozil)}</dd></dl></section>
    <section class="karta"><h2>Historie</h2><ul class="hist">${p.udalosti.map((u) => `<li>${e(u.text)}<br><span class="mal tlum">${e(u.kdo)}, ${cas(u.cas)}</span></li>`).join('')}</ul></section></div></div>`;
}

/* ---------- vedoucí, pravidla, ukázka ---------- */
let denUzaverky = '';
async function strankaUzaverka() {
  const u = await api('uzaverka?den=' + denUzaverky);
  return `<div class="hlava"><h1>Podklady pro uzávěrku</h1><form data-akce="denUzaverky" class="rada">${pole('Den', 'den', `type="date" value="${u.den}" required`)}<button>Zobrazit</button></form></div>
    <section class="karta"><h2>Pokladna</h2><div class="tab"><table><thead><tr><th>Případ</th><th>Čas</th><th>Typ</th><th>Zápis do pokladny</th><th class="vpravo">Částka</th></tr></thead><tbody>${u.zapisy.map((z) => `<tr><td><a href="#/pripad/${z.pripad_id}">${z.pripad_id}</a></td><td>${cas(z.cas)}</td><td>${e(z.type)}</td><td>${e(z.stav)}</td><td class="vpravo cislo">${kc(z.amount)}</td></tr>`).join('') || '<tr><td colspan="5">Tento den není žádný zápis.</td></tr>'}</tbody></table></div></section>
    <section class="karta"><h2>Zaúčtované reklamace u dodavatele</h2><div class="tab"><table><thead><tr><th>Případ</th><th>Zaúčtováno jako</th><th class="vpravo">Dobropis</th><th class="vpravo">Ztráta</th></tr></thead><tbody>${u.ucetni.map((z) => `<tr><td><a href="#/pripad/${z.pripad_id}">${z.pripad_id}</a></td><td>${e(z.zauctovano_jako)}</td><td class="vpravo cislo">${kc(z.castka_dobropisu ?? 0)}</td><td class="vpravo cislo">${kc(z.ztrata)}</td></tr>`).join('') || '<tr><td colspan="4">Tento den není nic zaúčtováno.</td></tr>'}</tbody></table></div></section>`;
}
async function strankaPosta() {
  const m = await api('posta');
  return `<div class="hlava"><h1>Odeslaná pošta</h1></div><p class="upoz">Aplikace zatím nemá připojený poštovní server. Zprávy se ukládají sem a ven neodcházejí.</p><section class="karta">${m.map((x) => `<div class="radek"><h3>${e(x.predmet)}</h3><p class="mal tlum">${e(x.komu)}, ${cas(x.odeslano)}, <a href="#/pripad/${x.pripad_id}">případ ${x.pripad_id}</a></p><pre>${e(x.text)}</pre><div class="rada mal">${x.prilohy.map((p) => `<a href="${e(p.url)}" target="_blank">${e(p.nazev)}</a>`).join('')}</div></div>`).join('') || '<p>Zatím nic neodešlo.</p>'}</section>`;
}
let tabulky = [];
const radekDmn = (t, p = { id: '', kdyz: {}, pak: '', popis: '' }) => {
  const vyber = (jm, m, v, prazdne) => `<select name="${jm}" aria-label="${jm}">${prazdne ? '<option value="">cokoli</option>' : ''}${m.map(([h, x]) => `<option value="${e(h)}" ${h === v ? 'selected' : ''}>${e(x)}</option>`).join('')}</select>`;
  return `<tr><td class="n"><input name="id" value="${e(p.id)}" aria-label="ID pravidla" required></td>${t.vstupy.map((v) => { const h = p.kdyz[v.nazev]; return v.typ === 'cislo' ? `<td class="n"><input name="${v.nazev}" value="${e(h)}" placeholder="cokoli" aria-label="${e(v.popis)}"></td>` : `<td class="u">${vyber(v.nazev, v.typ === 'bool' ? [['true', 'ano'], ['false', 'ne']] : v.hodnoty.map((x) => [x, x]), String(h ?? ''), true)}</td>`; }).join('')}<td class="u">${vyber('pak', t.vystup.hodnoty.map((x) => [x, x]), p.pak)}</td><td><textarea class="pop" name="popis" aria-label="Odůvodnění" required>${e(p.popis)}</textarea></td><td class="rada">${tlacitko('dmnNahoru', '↑', 'vedl', 'aria-label="Posunout nahoru"')}${tlacitko('dmnSmazat', 'Smazat', 'vedl')}</td></tr>`;
};
async function strankaPravidla() {
  tabulky = await api('dmn');
  const ved = ja.role === 'vedoucí';
  return `<div class="hlava"><h1>Rozhodovací pravidla</h1></div><p class="uvod">Pravidla se čtou shora a platí první, které sedí. ${ved ? 'Uložením vznikne nová verze, dřívější rozhodnutí se nezmění.' : 'Měnit je může vedoucí.'}</p>${tabulky.map((t) => {
    const hlava = `<thead><tr><th>ID</th>${t.vstupy.map((v) => `<th>${e(v.popis)}</th>`).join('')}<th>${e(t.vystup.popis)}</th><th>Odůvodnění</th>${ved ? '<th></th>' : ''}</tr></thead>`;
    return `<section class="karta"><h2>${e(t.nazev)} <span class="tlum mal">verze ${t.verze}, ${e(t.zmenil)}, ${datum(t.cas)}</span></h2>${ved ? `<form data-akce="dmn" data-klic="${t.klic}"><div class="tab"><table class="dmn">${hlava}<tbody>${t.pravidla.map((p) => radekDmn(t, p)).join('')}</tbody></table></div><div class="rada"><button>Uložit novou verzi</button>${tlacitko('dmnPridat', 'Přidat pravidlo', 'vedl')}</div></form>`
      : `<div class="tab"><table>${hlava}<tbody>${t.pravidla.map((p) => `<tr><td>${e(p.id)}</td>${t.vstupy.map((v) => `<td>${e(hodnota(p.kdyz[v.nazev]) ?? 'cokoli')}</td>`).join('')}<td><b>${e(p.pak)}</b></td><td>${e(p.popis)}</td></tr>`).join('')}</tbody></table></div>`}</section>`;
  }).join('')}`;
}
async function strankaUkazka() {
  const d = await api('demo');
  return `<div class="hlava"><h1>Ukázková data</h1></div><p class="uvod">Pokladnu a sklad nahrazuje simulátor. Tyto nákupy v něm najdete.</p><section class="karta"><h2>Nákupy v pokladně</h2><div class="tab"><table><thead><tr><th>Účtenka</th><th>Datum</th><th>Platba</th><th class="vpravo">Částka</th><th>Zboží</th><th>EAN</th></tr></thead><tbody>${d.prodeje.map((p) => `<tr><td>${e(p.id)}</td><td>${datum(p.date)}</td><td>${e(p.payment)}${p.card4 ? ` …${e(p.card4)}` : ''}</td><td class="vpravo cislo">${kc(p.amount)}</td><td>${e(p.model)}, ${p.size}</td><td class="ean">${e(p.ean)}</td></tr>`).join('')}</tbody></table></div></section>
    ${ja.role === 'vedoucí' ? `<section class="karta"><h2>Posun času</h2><p class="uvod">Aplikace má teď datum ${datum(d.cas)}. Posunem předvedete připomínku po 48 hodinách i urgence dodavateli. Zpět čas posunout nejde, jen smazáním dat (npm run reset).</p><div class="rada">${[[1, 'O 1 den'], [2, 'O 2 dny'], [30, 'O 30 dní']].map(([n, t]) => tlacitko('cas', t, 'vedl', `data-dny="${n}"`)).join('')}</div></section>` : ''}
    ${ja.role !== 'skladník' ? `<section class="karta"><h2>Výpadek pokladny a skladu</h2><p class="uvod">Vyzkoušejte, jak aplikace funguje, když okolní systémy neodpovídají.</p>${tlacitko('vypadek', prehled.vypadek ? 'Ukončit výpadek' : 'Zapnout výpadek', 'vedl')}</section>` : ''}`;
}

/* ---------- směrování a obnovování ---------- */
const otisk = () => JSON.stringify([prehled.ukoly, prehled.selhani]);
let posledniOtisk = '';
async function nactiPrehled() { prehled = await api('prehled'); ja = prehled.ja; demo = prehled.demo; }
async function vykresli({ tise = false } = {}) {
  const n = ++vykresleno, [cesta, id] = location.hash.replace(/^#\/?/, '').split('/');
  try {
    await nactiPrehled();
    if (cesta !== 'pripad') pripad = null;
    const stranky = { '': strankaUkoly, ukazka: strankaUkazka, ...(ja.role !== 'skladník' ? { pripady: strankaPripady, pripad: () => strankaPripad(id), pravidla: strankaPravidla } : {}), ...(ja.role === 'prodavač' ? { novy: strankaNovy } : {}), ...(ja.role === 'vedoucí' ? { uzaverka: strankaUzaverka, posta: strankaPosta } : {}) };
    const html = await (stranky[cesta] ?? strankaUkoly)();
    if (n !== vykresleno) return;
    // Při obnovení na pozadí nesmí zmizet rozepsaný formulář.
    const rozepsane = tise ? [...obsah.querySelectorAll('form')].flatMap((f) => [...f.elements].filter((x) => x.name && x.type !== 'file').map((x) => [f.dataset.akce, x.name, x.type, x.value, x.checked])) : [];
    const otevrene = tise ? [...obsah.querySelectorAll('details')].map((d) => d.open) : [];
    obsah.innerHTML = html;
    for (const [akce, jmeno, typ, h, zaskrtnuto] of rozepsane) for (const x of $(`form[data-akce="${akce}"]`, obsah)?.elements ?? []) if (x.name === jmeno) { if (typ === 'radio' || typ === 'checkbox') { if (x.value === h) x.checked = zaskrtnuto; } else x.value = h; }
    obsah.querySelectorAll('details').forEach((d, i) => otevrene[i] && (d.open = true));
    posledniOtisk = otisk();
    kresliListu();
    if (!tise) { $('#zpravy')?.remove(); scrollTo(0, 0); obsah.focus({ preventScroll: true }); }
  } catch (x) { if (ja && n === vykresleno) { if (prehled) kresliListu(); obsah.innerHTML = `<p class="chyba" role="alert">${e(x.message)}</p><a class="tl vedl" href="#/">Zpět na úkoly</a>`; } }
}
// Dotaz každé 3 s: skladník uvidí požadavek do 5 s (AK-09).
async function obnov() {
  if (ja && !document.hidden) try {
    const n = vykresleno;
    await nactiPrehled();
    if (n === vykresleno) {
      kresliListu();
      const stranka = location.hash.replace(/^#\/?/, '');
      if (stranka === '' && otisk() !== posledniOtisk) await vykresli({ tise: true });
      else if (pripad && stranka.startsWith('pripad/')) { const id = pripad.id, z = pripad.zmena, novy = await api('pripady/' + id); if (pripad?.id === id && novy.zmena !== z && n === vykresleno) await vykresli({ tise: true }); }
    }
  } catch { /* výpadek sítě: zkusí se znovu za 3 s */ }
  setTimeout(obnov, 3000);
}

/* ---------- akce ---------- */
const naPripadu = async (cesta, telo = {}, zprava) => { const r = await api(`pripady/${pripad.id}/${cesta}`, telo); await vykresli(); if (zprava) hlaska(zprava); return r; };
const anoNe = (h) => (h === 'ano' ? true : h === 'ne' ? false : undefined);
const nenasel = (r) => { throw new Error(r.jineZbozi ? 'Na této účtence není zboží z případu. Zkontrolujte číslo.' : 'Nákup se nenašel. Zkontrolujte údaje, nebo posuďte jiný doklad.'); };
async function hledani(telo) {
  const r = await api(`pripady/${pripad.id}/nakup`, telo);
  if (r.nedostupne) { await vykresli(); hlaska('Pokladna neodpovídá. Případ zůstává uložený.'); }
  return r;
}
let posledniKarta, velikostVymeny;
const odeslani = {
  prihlasit: async (d) => { ja = await api('prihlaseni', d); if (location.hash.length > 2) history.replaceState(null, '', '#/'); await vykresli(); },
  filtr: async (d) => { filtr = d; await vykresli(); },
  denUzaverky: async (d) => { denUzaverky = d.den; await vykresli(); },
  zalozit: async (d) => { const r = await api('pripady', d); location.hash = `#/pripad/${r.id}`; hlaska(`Založen případ ${r.id}.`); },
  uctenka: async (d) => { const r = await hledani(d); if (r.prirazeno) { await vykresli(); hlaska('Nákup nalezen.'); } else if (!r.nedostupne) nenasel(r); },
  karta: async (d) => {
    posledniKarta = { ...d, zpusob: 'karta' }; $('#nakupy').innerHTML = '';
    const r = await hledani(posledniKarta);
    if (r.nedostupne) return;
    if (!r.nakupy.length) nenasel(r);
    $('#nakupy').innerHTML = `<h3>Vyberte správný nákup</h3>${r.nakupy.map((n) => `<div class="radek hlava"><span>${e(n.id)}, ${datum(n.date)}, zboží za ${kc(n.price)}</span>${tlacitko('vybratNakup', 'Vybrat', 'vedl', `data-id="${e(n.id)}"`)}</div>`).join('')}`;
  },
  jinyDoklad: (d) => naPripadu('jiny-doklad', { ...d, uznano: anoNe(d.uznano) }),
  duvod: (d) => naPripadu('duvod', { ...d, zboziNenosene: anoNe(d.nenosene) }),
  dostupnost: async (d) => {
    const r = await api(`pripady/${pripad.id}/dostupnost?velikost=${encodeURIComponent(d.velikost)}`);
    velikostVymeny = r.velikost;
    const pary = (nadpis, p, rozdil) => (p.length ? `<fieldset><legend>${nadpis}</legend><div class="volby">${p.map((x) => `<label><input type="checkbox" name="eany" value="${x.ean}" ${!rozdil && x.size === r.velikost ? 'checked' : ''}>${rozdil ? `${e(x.model)}, ` : ''}${x.size}<span class="tlum mal">${rozdil ? kc(x.price) + ', ' : ''}${x.qty} ks</span></label>`).join('')}</div></fieldset>` : '');
    $('#dostupnost').innerHTML = r.nedostupne ? `<p class="upoz">Skladová evidence neodpovídá. Ověřte sklad osobně a zapište velikosti, které tam jsou.</p>${formular('rucne', `<div class="tri">${[1, 2, 3].map((i) => pole(`${i}. velikost`, 'v' + i, `inputmode="decimal" ${i < 3 ? 'required' : ''}`)).join('')}</div>`, 'Poslat skladníkovi')}`
      : `<p class="${r.skladem ? 'uvod' : 'upoz'}">${r.skladem ? `Velikost ${r.velikost} je skladem. Přidejte ještě jednu nebo dvě velikosti.` : `Velikost ${r.velikost} není skladem.${r.jine.length ? ' Nabídněte jiný model v podobné ceně.' : ' Ani jiný model v podobné ceně skladem není.'}`}</p>${formular('pozadavek', pary(`${e(pripad.model)}: velikosti skladem`, r.model) + pary('Jiné modely v ceně ±10 %', r.jine, true), 'Poslat skladníkovi')}`;
  },
  pozadavek: (d, f) => naPripadu('pozadavek', { eany: f.getAll('eany'), velikost: velikostVymeny }, 'Skladník dostal požadavek.'),
  rucne: (d) => naPripadu('pozadavek', { rucne: [d.v1, d.v2, d.v3].filter(Boolean), velikost: velikostVymeny }, 'Skladník dostal požadavek.'),
  puvodni: (d) => naPripadu('puvodni', d),
  vybratPar: (d) => naPripadu('vybrat-par', d, 'Výměnný doklad je připravený k tisku.'),
  protokol: async (d, f) => { const r = await naPripadu('protokol', f); hlaska(r.vysledek === 'Uznat' ? 'Vada je uznaná.' : 'Protokol je uložený, rozhodne vedoucí.'); },
  prezkum: (d) => naPripadu('prezkum', d, 'Rozhodnutí je uložené.'),
  postoupit: (d) => naPripadu('postoupit', d, 'Reklamace je předaná dodavateli.'),
  odpoved: (d) => naPripadu('odpoved', d),
  dmn: async (d, f, form) => {
    const t = tabulky.find((x) => x.klic === form.dataset.klic);
    const pravidla = [...form.querySelectorAll('tbody tr')].map((tr) => {
      const h = (n) => $(`[name="${n}"]`, tr).value.trim();
      return { id: h('id'), pak: h('pak'), popis: h('popis'), kdyz: Object.fromEntries(t.vstupy.map((v) => [v.nazev, v.typ === 'bool' && h(v.nazev) ? h(v.nazev) === 'true' : h(v.nazev)])) };
    });
    const r = await api('dmn/' + t.klic, { pravidla }, 'PUT');
    await vykresli(); hlaska(`Uložena verze ${r.verze}.`);
  },
};
const kliky = {
  odhlasit: async () => { await api('odhlaseni', {}); ja = null; prihlaseni(); },
  zpravy: async () => {
    if ($('#zpravy')) return $('#zpravy').remove();
    const n = prehled.notifikace;
    lista.insertAdjacentHTML('afterend', `<div id="zpravy">${n.map((x) => `<a href="${ja.role === 'skladník' ? '#/' : `#/pripad/${x.pripad_id}`}" class="${x.precteno ? '' : 'nova'}">${e(x.text)}<br><span class="mal tlum">${cas(x.vytvoreno)}</span></a>`).join('') || '<p>Žádná upozornění.</p>'}</div>`);
    if (n.some((x) => !x.precteno)) { await api('notifikace/precteno', { do: Math.max(...n.map((x) => x.id)) }); await nactiPrehled(); kresliListu(); }
  },
  prineseno: async (b) => { await api(`pripady/${b.dataset.id}/prineseno`, {}); await vykresli(); hlaska('Prodavač dostal zprávu.'); },
  vraceno: async (b) => { await api(`pripady/${b.dataset.id}/vraceno-na-sklad`, {}); await vykresli(); hlaska('Zboží je naskladněné.'); },
  opakovat: async (b) => { const r = await api(`fronta/${b.dataset.id}/opakovat`, {}); await vykresli(); hlaska(r.stav === 'hotovo' ? 'Zápis se povedl.' : 'Systém pořád neodpovídá.'); },
  rucne: async (b) => { await api(`fronta/${b.dataset.id}/rucne`, {}); await vykresli(); },
  vybratNakup: async (b) => { const r = await hledani({ ...posledniKarta, vybrano: b.dataset.id }); if (r.prirazeno) await vykresli(); else if (!r.nedostupne) nenasel(r); },
  zmenitNakup: () => naPripadu('zmenit-nakup'),
  naVratku: () => naPripadu('na-vratku'),
  vratka: () => naPripadu('vratka', { forma: pripad.formaVratky }, pripad.formaVratky === 'peníze' ? 'Vrácení je zapsané do uzávěrky.' : 'Poukázka je připravená k tisku.'),
  vraceniVada: () => naPripadu('vraceni-vada', {}, 'Vrácení je zapsané.'),
  predano: () => naPripadu('predano-zamitnuti'),
  zauctovat: () => naPripadu('zauctovat', {}, 'Zaúčtováno, případ je uzavřený.'),
  mail: async (b) => { await api(`doklady/${b.dataset.id}/email`, {}); await vykresli(); hlaska(`Doklad je připravený pro ${pripad.email} v odeslané poště.`); },
  cas: async (b) => { await api('demo/cas', { dny: +b.dataset.dny }); await vykresli(); hlaska('Čas je posunutý.'); },
  vypadek: async () => { await api('demo/vypadek', { zapnuto: !prehled.vypadek }); await vykresli(); },
  dmnPridat: (b) => { const f = b.closest('form'), t = tabulky.find((x) => x.klic === f.dataset.klic); $('tbody', f).insertAdjacentHTML('afterbegin', radekDmn(t)); $('tbody input', f).focus(); },
  dmnSmazat: (b) => b.closest('tr').remove(),
  dmnNahoru: (b) => { const r = b.closest('tr'); r.previousElementSibling?.before(r); b.focus(); },
};
async function proved(kde, tlacitka, fn) {
  kde.querySelector(':scope > .chyba')?.remove();
  tlacitka.forEach((b) => (b.disabled = true));
  try { await fn(); } catch (x) {
    if (!kde.isConnected) return hlaska(x.message);
    kde.insertAdjacentHTML('afterbegin', `<p class="chyba" role="alert">${e(x.message)}</p>`);
    kde.firstElementChild.scrollIntoView({ block: 'nearest' });
  } finally { tlacitka.forEach((b) => (b.disabled = false)); }
}
document.addEventListener('submit', (u) => {
  u.preventDefault();
  const f = u.target, data = new FormData(f);
  proved(f, [...f.querySelectorAll('button')], () => odeslani[f.dataset.akce](Object.fromEntries(data), data, f));
});
document.addEventListener('click', (u) => {
  const b = u.target.closest('[data-klik]');
  if (b) proved(b.closest('.karta, .stitek') ?? obsah, [b], async () => kliky[b.dataset.klik](b));
  else if (!u.target.closest('#zpravy') || u.target.closest('#zpravy a')) $('#zpravy')?.remove();
});
let hledanyEan = '';
document.addEventListener('input', async (u) => {
  const x = u.target, f = x.form;
  if (f?.dataset.akce !== 'zalozit' || x.name !== 'ean') return;
  const info = $('#zboziInfo');
  hledanyEan = x.value; f.elements.dodavatel_id.value = '';
  if (!/^\d{13}$/.test(x.value)) { info.textContent = ''; return; }
  try {
    const z = await api('zbozi/' + x.value);
    if (hledanyEan !== x.value || !f.isConnected) return;
    if (z.model) { f.elements.model.value = z.model; f.elements.velikost.value = z.velikost; f.elements.dodavatel_id.value = z.dodavatel_id; info.textContent = `Dodavatel: ${z.dodavatel ?? 'neznámý'}`; }
    else info.textContent = z.nedostupne ? 'Sklad neodpovídá. Vyplňte model a velikost ručně.' : 'Tento kód v evidenci není. Vyplňte model a velikost ručně.';
  } catch (c) { info.textContent = c.message; }
});
// Čtečka kódů posílá na konci Enter; formulář se jím nemá odeslat nedoplněný.
document.addEventListener('keydown', (u) => { if (u.key === 'Enter' && u.target.name === 'ean') { u.preventDefault(); $('[name=jmeno]').focus(); } });
document.addEventListener('change', (u) => {
  const x = u.target, akce = x.form?.dataset.akce;
  if (akce === 'odpoved' && x.name === 'odpoved') { $('#odpCastka').hidden = x.value !== 'dobropis'; $('#odpDuvod').hidden = x.value !== 'zamítnuto'; x.form.elements.castka.required = x.value === 'dobropis'; x.form.elements.duvod.required = x.value === 'zamítnuto'; }
  if (akce === 'jinyDoklad' && x.name === 'uznano') { $('#dokladUdaje').hidden = x.value === 'ne'; for (const n of ['datum', 'cena']) x.form.elements[n].required = x.value === 'ano'; }
  if (akce === 'prezkum' && x.name === 'vysledek') x.form.elements.oduvodneni.required = x.value === 'Zamítnout';
  if (akce === 'protokol' && x.name === 'kategorie') $('#popisVady').textContent = pripad.katalog.find((k) => k.kod === x.value)?.popis ?? '';
  if (x.name === 'fotky') { const n = $('#nahledy'); n.querySelectorAll('img').forEach((i) => URL.revokeObjectURL(i.src)); n.replaceChildren(...[...x.files].map((s) => Object.assign(new Image(), { src: URL.createObjectURL(s), alt: s.name }))); }
});
addEventListener('hashchange', () => ja && vykresli());

demo = (await api('rezim').catch(() => ({}))).demo;
try { await nactiPrehled(); await vykresli(); } catch { ja = null; prihlaseni(); }
obnov();
