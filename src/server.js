import { app } from './app.js';
import { DEMO } from './db.js';
import { simulator } from './simulator.js';
import { adresy, zpracujFrontu } from './externi.js';
import { casovace } from './proces.js';

const posloucha = (a, port, host) => new Promise((ok, chyba) => { const s = a.listen(port, host, (e) => (e ? chyba(e) : ok(s))); });

export async function spust(port = Number(process.env.PORT ?? 3000), host = process.env.HOST || '127.0.0.1') {
  let sim;
  if (!adresy.pokladna || !adresy.sklad) {
    sim = await posloucha(simulator, 0, '127.0.0.1');
    const url = `http://127.0.0.1:${sim.address().port}`;
    adresy.pokladna ||= url;
    adresy.sklad ||= url;
  }
  const server = await posloucha(app, port, host);
  const tik = () => { try { casovace(); } catch (e) { console.error(e); } zpracujFrontu(); };
  tik();
  const interval = setInterval(tik, 60000);
  return { url: `http://${host === '0.0.0.0' ? 'localhost' : host}:${server.address().port}`, konec: () => { clearInterval(interval); for (const s of [server, sim]) { s?.close(); s?.closeAllConnections(); } } };
}

if (import.meta.main) {
  try {
    const { url } = await spust();
    console.log(`Evidence reklamací běží na ${url}${DEMO ? '\nUkázkové účty: prodavac, skladnik, vedouci (heslo heslo123)' : ''}`);
  } catch (e) {
    console.error(e.code === 'EADDRINUSE' ? 'Port je obsazený. Spusťte aplikaci na jiném, např. PORT=3001 npm start' : e);
    process.exit(1);
  }
}
