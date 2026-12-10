import PDFDocument from 'pdfkit';
import { createWriteStream, existsSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { finished } from 'node:stream/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { SOUBORY, jeden } from './db.js';

const fonty = path.dirname(createRequire(import.meta.url).resolve('dejavu-fonts-ttf/package.json')) + '/ttf/';

/** Vrátí cestu k PDF dokladu; když soubor ještě neexistuje, vytvoří ho z uloženého obsahu. */
export function souborDokladu(id) {
  const d = jeden('SELECT * FROM doklad WHERE id = ?', id);
  return vykresli(JSON.parse(d.obsah), d.soubor_pdf);
}
export async function vykresli({ nadpis, radky, odstavce, podpisy }, soubor) {
  const cil = path.join(SOUBORY, soubor);
  if (existsSync(cil)) return cil;
  const pdf = new PDFDocument({ size: 'A4', margin: 56, info: { Title: nadpis } });
  pdf.registerFont('n', fonty + 'DejaVuSans.ttf').registerFont('b', fonty + 'DejaVuSans-Bold.ttf');
  const docasny = `${cil}.${crypto.randomUUID()}.tmp`;
  const proud = createWriteStream(docasny);
  pdf.pipe(proud);
  pdf.font('b').fontSize(10).fillColor('#555').text('PRODEJNA OBUVI', { characterSpacing: 1 });
  pdf.moveDown(0.6).fontSize(19).fillColor('#111').text(nadpis).moveDown(0.8);
  pdf.moveTo(56, pdf.y).lineTo(539, pdf.y).lineWidth(1).stroke('#111').moveDown(0.8);
  pdf.fontSize(10);
  for (const [nazev, hodnota] of radky) {
    const vyska = Math.max(pdf.font('n').heightOfString(String(hodnota), { width: 323 }), 12);
    if (pdf.y + vyska > 770) pdf.addPage();
    const y = pdf.y;
    pdf.font('n').fillColor('#555').text(nazev, 56, y, { width: 150 });
    pdf.font('n').fillColor('#111').text(String(hodnota), 216, y, { width: 323 });
    pdf.x = 56; pdf.y = y + vyska + 7;
  }
  pdf.moveDown(0.8);
  for (const o of odstavce) pdf.font('n').fontSize(10.5).fillColor('#111').text(o, 56, pdf.y, { width: 483, lineGap: 3 }).moveDown(0.7);
  if (pdf.y > 700) pdf.addPage();
  const y = pdf.y + 60;
  podpisy.forEach((p, i) => {
    const x = 56 + i * 263;
    pdf.moveTo(x, y).lineTo(x + 220, y).lineWidth(0.5).stroke('#555');
    pdf.fontSize(9).fillColor('#555').text(p, x, y + 5, { width: 220 });
  });
  pdf.end();
  await finished(proud);
  await rename(docasny, cil);
  return cil;
}
