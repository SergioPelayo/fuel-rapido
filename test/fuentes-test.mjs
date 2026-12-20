/* Comprobaciones del plan B del recolector.

   Diciembre de 2026: el endpoint de precios actuales del Ministerio se cayó.
   Un frontal devolvía 503 y el otro, peor todavía, 200 con ResultadoConsulta
   «OK» y la lista de estaciones VACÍA. El recolector murió el 2 de diciembre y
   la app estuvo 18 días sirviendo precios viejos sin decirlo.

   Esto prueba que ahora busca por su cuenta un dato real antes de rendirse, y
   que deja constancia de dónde lo sacó. */

import { execFile } from 'child_process';
import { promisify } from 'util';
const ejecuta = promisify(execFile);   // asíncrono: el servidor de prueba vive en ESTE proceso,
                                       // y execFileSync lo bloquearía hasta el deadlock
import { readFileSync, mkdtempSync, mkdirSync, copyFileSync, rmSync, existsSync } from 'fs';
import { createServer } from 'http';
import { tmpdir } from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOCK = JSON.parse(readFileSync(path.join(ROOT, 'test/mock.json'), 'utf8'));

const fails = [];
function check(name, cond, extra = '') {
  (cond ? console.log : (m => { fails.push(name); console.log(m); }))(
    `${cond ? '  OK  ' : ' FAIL '} ${name}${extra ? ' → ' + extra : ''}`);
}

/* Un Ministerio de mentira al que podemos estropear a voluntad. */
let modo = {};
const hits = [];
const server = createServer((req, res) => {
  hits.push(req.url);
  const responde = (code, body, tipo = 'application/json') => {
    res.writeHead(code, { 'Content-Type': tipo });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  if (req.url.startsWith('/actual'))      return modo.actual(responde);
  if (req.url.startsWith('/alt'))         return modo.alt(responde);
  if (req.url.startsWith('/hist/'))       return modo.hist(responde, req.url.slice(6));
  responde(404, { e: 'nope' });
});

const OK        = r => r(200, MOCK);
const CAIDO     = r => r(503, '<HTML><TITLE>Service Unavailable</TITLE></HTML>', 'text/html');
const VACIO     = r => r(200, { Fecha: '20/12/2026 18:50:32', ListaEESSPrecio: [], Nota: '', ResultadoConsulta: 'OK' });
const FUTURO    = r => r(400, { Fecha: null, ListaEESSPrecio: [], ResultadoConsulta: 'Parametros de entrada incorrectos' });

const PUERTO = 8123;
const base = `http://127.0.0.1:${PUERTO}`;

async function corre() {
  const TMP = mkdtempSync(path.join(tmpdir(), 'fr-fuentes-'));
  mkdirSync(path.join(TMP, 'scripts'));
  copyFileSync(path.join(ROOT, 'scripts/snapshot.mjs'), path.join(TMP, 'scripts/snapshot.mjs'));
  let salida = '', fallo = null;
  const env = { ...process.env,
    FUEL_STAMP: '2026-12-20T09:00:00.000Z', FUEL_REINTENTO_MS: '5', FUEL_TIMEOUT_MS: '4000',
    NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost',
    HTTP_PROXY: '', HTTPS_PROXY: '', http_proxy: '', https_proxy: '',
    FUEL_API_URL: base + '/actual', FUEL_API_URL_ALT: base + '/alt', FUEL_HIST_URL: base + '/hist/' };
  try {
    const { stdout, stderr } = await ejecuta('node', ['scripts/snapshot.mjs'], { cwd: TMP, env });
    salida = stdout + stderr;
  } catch (e) { fallo = e; salida = (e.stdout || '') + (e.stderr || ''); }
  const metaPath = path.join(TMP, 'data/meta.json');
  const meta = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, 'utf8')) : null;
  rmSync(TMP, { recursive: true, force: true });
  return { salida, meta, fallo };
}

await new Promise(r => server.listen(PUERTO, '127.0.0.1', r));

console.log('--- Camino normal: el Ministerio responde ---');
modo = { actual: OK, alt: OK, hist: FUTURO };
let r = await corre();
check('Usa el endpoint de precios actuales', r.meta && r.meta.origen === 'ministerio', r.meta && r.meta.origen);
check('No se registra día de histórico', r.meta && r.meta.diaHistorico === null);
check('Captura las estaciones del mock', r.meta && r.meta.estaciones === 12, String(r.meta && r.meta.estaciones));

console.log('\n--- El frontal principal da 503 ---');
modo = { actual: CAIDO, alt: OK, hist: FUTURO };
r = await corre();
check('Se pasa al segundo frontal del Ministerio', r.meta && r.meta.origen === 'ministerio-alt', r.meta && r.meta.origen);
check('Y sigue capturando', r.meta && r.meta.estaciones === 12);

console.log('\n--- LOS DOS caídos: 503 y respuesta vacía ---');
hits.length = 0;
modo = { actual: CAIDO, alt: VACIO, hist: (res, dia) => (dia === '19-12-2026' ? res(200, MOCK) : FUTURO(res)) };
r = await corre();
check('Una respuesta 200 con la lista VACÍA no se da por buena',
      r.meta && r.meta.origen !== 'ministerio-alt', r.meta && r.meta.origen);
check('Cae al histórico y captura igualmente',
      r.meta && r.meta.origen === 'historico' && r.meta.estaciones === 12,
      r.meta && `${r.meta.origen} · ${r.meta.estaciones} estaciones`);
check('Pide el día de AYER, no el de hoy',
      r.meta && r.meta.diaHistorico === '19-12-2026', r.meta && r.meta.diaHistorico);
check('Y lo deja escrito en meta.json para que la app pueda decirlo',
      r.meta && /hist/.test(r.meta.fuente || ''), r.meta && r.meta.fuente);
check('Avisa por consola de que está tirando del histórico',
      /histórico del 19-12-2026/.test(r.salida), r.salida.split('\n').find(l => /histórico/.test(l)) || '');

console.log('\n--- Si ayer todavía no está publicado, retrocede un día más ---');
modo = { actual: CAIDO, alt: VACIO, hist: (res, dia) => (dia === '18-12-2026' ? res(200, MOCK) : FUTURO(res)) };
r = await corre();
check('Llega hasta antes de ayer', r.meta && r.meta.diaHistorico === '18-12-2026', r.meta && r.meta.diaHistorico);

console.log('\n--- Todo caído: falla, pero sin escribir nada ---');
modo = { actual: CAIDO, alt: VACIO, hist: FUTURO };
r = await corre();
check('Termina en error, para que el workflow lo cante', !!r.fallo);
check('No escribe un catálogo vacío', r.meta === null);
check('El mensaje dice qué se intentó',
      /Ninguna fuente del Ministerio/.test(r.salida) && /503/.test(r.salida),
      (r.salida.match(/Ninguna fuente[^\n]*/) || [''])[0].slice(0, 150));

server.close();
console.log(fails.length ? `\n✖ ${fails.length} comprobaciones fallidas` : '\n✔ Todas las comprobaciones OK');
process.exit(fails.length ? 1 : 0);
