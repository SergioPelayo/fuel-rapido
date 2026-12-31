const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const mock = require('./mock');

const ROOT = path.resolve(__dirname, '..');

/* El respaldo data/ se genera al vuelo con el propio recolector, en un
   directorio temporal: el repositorio nunca se ensucia con datos de prueba. */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fr-web-'));
fs.mkdirSync(path.join(TMP, 'scripts'));
fs.mkdirSync(path.join(TMP, 'test'));
fs.copyFileSync(path.join(ROOT, 'scripts/snapshot.mjs'), path.join(TMP, 'scripts/snapshot.mjs'));
fs.copyFileSync(path.join(ROOT, 'scripts/planes.mjs'), path.join(TMP, 'scripts/planes.mjs'));

/* El registro oficial de planes de descuento, desde el fixture: así la app
   encuentra data/planes-oficiales.json igual que lo encontrará en producción. */
execFileSync('node', ['scripts/planes.mjs'], {
  cwd: TMP, stdio: 'ignore',
  env: { ...process.env, FUEL_PLANES_SOURCE: path.join(ROOT, 'test/planes-mock.xml') }
});

/* Simulamos 10 días de capturas para que existan series, estadísticas y
   agregados de mercado. Ballenoil (id 4) baja de 1,500 a 1,320; el resto quieto.

   Las fechas son RELATIVAS a hoy (de hace 10 días a ayer), no fijas. Con fechas
   fijas el suite caducaba: la ficha resume los últimos 30 días, así que en
   cuanto la simulación se alejaba más de un mes, el máximo de la serie dejaba
   de ser el precio del primer día y el test fallaba solo con el paso del
   tiempo, sin que nadie hubiera tocado el código. */
const PRECIOS_SIM = [1.500, 1.500, 1.460, 1.460, 1.400, 1.400, 1.400, 1.360, 1.320, 1.320];
const MEDIA_SIM = PRECIOS_SIM.reduce((a, b) => a + b, 0) / PRECIOS_SIM.length;
const selloDia = atras => {
  const d = new Date(Date.now() - atras * 86400000);
  return `${d.toISOString().slice(0, 10)}T09:00:00.000Z`;
};
PRECIOS_SIM.forEach((p, i) => {
  const m = JSON.parse(JSON.stringify(mock));
  m.ListaEESSPrecio[3]['Precio Gasolina 95 E5'] = String(p).replace('.', ',');
  fs.writeFileSync(path.join(TMP, 'test/src.json'), JSON.stringify(m));
  execFileSync('node', ['scripts/snapshot.mjs'], {
    cwd: TMP, stdio: 'ignore',
    env: { ...process.env, FUEL_SOURCE: './test/src.json',
           FUEL_STAMP: selloDia(PRECIOS_SIM.length - i) }
  });
});
const PORT = 8099;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const base = p.startsWith('/data/') ? TMP : ROOT;
  const file = path.join(base, p);
  if (!file.startsWith(base) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); return res.end('nope');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

const fails = [];
function check(name, cond, extra = '') {
  (cond ? console.log : (m => { fails.push(name); console.log(m); }))(
    `${cond ? '  OK  ' : ' FAIL '} ${name}${extra ? ' → ' + extra : ''}`);
}

(async () => {
  await new Promise(r => server.listen(PORT, r));
  // FUEL_CHROMIUM permite usar un Chromium ya instalado (CI, contenedores sin
  // descarga de navegadores). Sin esa variable, Playwright usa el suyo.
  const browser = await chromium.launch(
    process.env.FUEL_CHROMIUM ? { executablePath: process.env.FUEL_CHROMIUM } : {});
  const ctx = await browser.newContext({
    permissions: ['geolocation'],
    geolocation: { latitude: 36.1408, longitude: -5.4562 },  // Algeciras
    locale: 'es-ES',
    timezoneId: 'Europe/Madrid',
    viewport: { width: 400, height: 860 }
  });

  /* --- promociones.json congelado para la prueba -------------------------
     El fichero real lleva fechas de campaña, así que el día que una caduca el
     suite se caía solo sin que nadie hubiera tocado una línea (pasó el 1 de
     diciembre de 2026 con Waylet). Aquí se sirve el fichero REAL —sus cifras,
     sus rótulos, sus enlaces al registro oficial— con el reloj neutralizado:
     todas las campañas vivas, más dos programas sintéticos que fuerzan los
     otros dos estados. Así las tres ramas se prueban siempre. */
  const DIA = d => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
  const PROMOS_FIX = (() => {
    const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'promociones.json'), 'utf8'));
    // Cifras fijas para Waylet: las reales cambian con cada campaña.
    j.programas.find(p => p.id === 'waylet').tramos.forEach((t, i) => { t.cts = 10 * (i + 1); });
    j.programas.forEach(p => { if (p.caduca) p.caduca = DIA(60); p.confianza = p.confianza || 'alta'; });
    j.programas.push({
      id: 'zz_caducado', nombre: 'ZZ Caducado', cadena: 'ZZ Pruebas', rotulos: ['ZZ CADUCADO'],
      confianza: 'alta', verificado: j._revision.ultima, caduca: DIA(-10),
      tramos: [{ id: 'base', etiqueta: 'Base', cts: 7 }]
    });
    j.programas.push({
      id: 'zz_sin_verificar', nombre: 'ZZ Sin Verificar', cadena: 'ZZ Pruebas', rotulos: ['ZZ SINVER'],
      confianza: 'sin_confirmar', verificado: null, caduca: null,
      tramos: [{ id: 'base', etiqueta: 'Base', cts: 9 }]
    });
    j.rebaja_fiscal = { desde: DIA(-3), hasta: DIA(20), iva: 21, gasolina: { cts: 15, antes: 20 }, gasoleo: { cts: 20, antes: 20 }, fuera_de: ['Ceuta'] };
    return j;
  })();
  const VIGENTES_FIX = PROMOS_FIX.programas
    .filter(p => p.confianza !== 'sin_confirmar' && p.caduca !== DIA(-10)).length;
  await ctx.route('**/promociones.json', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(PROMOS_FIX)
  }));

  // El Ministerio nunca se llama de verdad: devolvemos la muestra.
  let apiHits = 0;
  await ctx.route('**/ServiciosRESTCarburantes/**', route => {
    apiHits++;
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mock) });
  });
  await ctx.route('**tile.openstreetmap.org**', route => route.abort());  // sin red: sólo losetas

  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => {
    // Ignoramos los fallos de las losetas de OSM: el contenedor de test no tiene red.
    if (m.type() === 'error' && !/ERR_FAILED|tile\.openstreetmap/.test(m.text())) {
      errors.push('console: ' + m.text());
    }
  });

  await page.goto(`http://localhost:${PORT}/index.html`);

  console.log('\n--- Pantalla de arranque ---');
  check('Se ve la marca mientras localiza y descarga', await page.isVisible('#splash'));
  check('Con el logo de Pelayo Ingeniería Digital',
        /logo-pid\.svg$/.test(await page.getAttribute('#splash img', 'src')),
        await page.getAttribute('#splash img', 'src'));
  await page.screenshot({ path: path.join(__dirname, 'shot-splash.png'), fullPage: false });

  await page.waitForSelector('#hero:not(.hidden)', { timeout: 15000 });
  await page.waitForFunction(() => !document.querySelector('#splash'), { timeout: 8000 });
  check('Y se quita sola en cuanto hay lista que enseñar', true);

  console.log('\n--- Versión a la vista ---');
  const VER = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  check('La cabecera enseña la versión', (await page.textContent('#verCab')).trim() === 'v' + VER, await page.textContent('#verCab'));
  check('Y es la misma en app.js y sw.js', fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').includes(`'fuel-rapido-${VER}'`));
  await page.evaluate(() => comprobarVersion());
  check('Dice que es la última', /última versión/.test(await page.textContent('#verInfo')));
  await page.route('**/package.json', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"version":"99.0.0"}' }));
  await page.evaluate(() => comprobarVersion());
  check('Si hay otra más nueva, ofrece actualizar en la cabecera', /Actualizar a v99\.0\.0/.test(await page.textContent('#verCab')));
  await page.unroute('**/package.json');
  await page.evaluate(() => comprobarVersion());
  check('Se dice quién la hace, con enlace', (await page.getAttribute('.hecha-por', 'href')) === 'https://pelayoingenieriadigital.es');

  console.log('\n--- Gasolina 95, radio 10 km, orden por precio ---');
  const heroName = (await page.textContent('#hero .name')).trim();
  const heroPrice = (await page.textContent('#hero .price')).trim();
  check('Se llamó al endpoint del Ministerio', apiHits > 0, `${apiHits} peticiones`);
  check('La destacada es BALLENOIL (1,379 €, la más barata en 10 km)',
        heroName === 'Ballenoil', heroName);
  check('Precio destacado 1,379', heroPrice.startsWith('1,379'), heroPrice);

  const names = await page.$$eval('.card .name', els => els.map(e => e.textContent.trim()));
  const prices = await page.$$eval('.price-col .p', els =>
    els.map(e => parseFloat(e.textContent.replace(',', '.'))));
  console.log('  lista:', names.join(' | '));
  check('Precios en orden ascendente', prices.every((v, i, a) => i === 0 || a[i - 1] <= v), prices.join(', '));
  check('Excluye la venta restringida (FLOTA SL, 1,199 €)', !names.includes('Flota Sl'), names.join(','));
  check('Excluye la estación sin coordenadas', !names.includes('Sin Coord'));
  check('Excluye lo que está fuera del radio (San Fernando a ~85 km)', !names.includes('Carrefour'));
  check('5 estaciones válidas dentro de 10 km (1 destacada + 4 en lista)',
        names.length === 4, names.length + ' en lista');
  check('Petroprix (1,389) va en cabeza de la lista', names[0] === 'Petroprix', names[0]);

  // Enlace de navegación
  const href = await page.getAttribute('#hero .nav-btn', 'href');
  check('Enlace de Google Maps con las coordenadas de Ballenoil',
        href === 'https://www.google.com/maps/dir/?api=1&destination=36.185,-5.49&travelmode=driving', href);

  // Radio ampliado
  console.log('\n--- Radio 100 km ---');
  await page.selectOption('#radiusSelect', '100');
  await page.waitForTimeout(300);
  const hero2 = (await page.textContent('#hero .name')).trim();
  check('Ahora gana Carrefour San Fernando (1,349 €)', hero2 === 'Carrefour', hero2);

  // Cambio de combustible: gasóleo A
  console.log('\n--- Gasóleo A, radio 10 km ---');
  await page.selectOption('#radiusSelect', '10');
  await page.selectOption('#fuelSelect', 'gA');
  await page.waitForTimeout(300);
  const hero3 = (await page.textContent('#hero .name')).trim();
  const names3 = await page.$$eval('.card .name', els => els.map(e => e.textContent.trim()));
  check('Con gasóleo gana Ballenoil (1,339 €)', hero3 === 'Ballenoil', hero3);
  check('Petroprix desaparece (no vende gasóleo A)', !names3.includes('Petroprix'), names3.join(','));

  // Orden por distancia
  console.log('\n--- Orden por cercanía ---');
  await page.click('.chip[data-sort="distancia"]');
  await page.waitForTimeout(250);
  const hero4 = (await page.textContent('#hero .name')).trim();
  check('La más cercana es Cepsa (~0,4 km)', hero4 === 'Cepsa', hero4);

  // Orden por ahorro real
  console.log('\n--- Orden por ahorro real (50 L, 7 L/100km) ---');
  await page.click('.chip[data-sort="ahorro"]');
  await page.waitForTimeout(250);
  const hero5 = (await page.textContent('#hero .name')).trim();
  check('El ahorro real sigue eligiendo Ballenoil', hero5 === 'Ballenoil', hero5);

  // Filtro "abierto ahora"
  console.log('\n--- Filtro abierto ahora ---');
  await page.click('.chip[data-sort="precio"]');
  await page.click('#chipOpen');
  await page.waitForTimeout(250);
  const openTags = await page.$$eval('.tag.closed', els => els.length);
  check('Con el filtro activo no queda ninguna cerrada', openTags === 0, openTags + ' cerradas');
  await page.click('#chipOpen');

  // Búsqueda por municipio
  console.log('\n--- Búsqueda manual de municipio ---');
  await page.selectOption('#radiusSelect', '5');
  await page.click('.tab[data-panel="panelInfo"]');
  await page.fill('#townInput', 'linea');
  await page.waitForTimeout(400);
  const townBtn = await page.textContent('#townResults button');
  check('Encuentra La Línea', /Línea|Linea|LA LINEA/i.test(townBtn), townBtn);
  await page.click('#townResults button');
  await page.waitForTimeout(300);
  const hero6 = (await page.textContent('#hero .name')).trim();
  check('Centrado en La Línea (5 km) sólo queda Shell', hero6 === 'Shell', hero6);
  const cards6 = await page.$$eval('.card', els => els.length);
  check('Y no arrastra estaciones de Algeciras', cards6 === 0, cards6 + ' extra');
  await page.selectOption('#radiusSelect', '10');

  // Mapa (Leaflet incluido en el repo, sin CDN)
  console.log('\n--- Mapa ---');
  await page.click('.tab[data-panel="panelMap"]');
  await page.waitForSelector('.leaflet-container', { timeout: 10000 });
  await page.waitForTimeout(600);
  const pins = await page.$$eval('.map-pin', els => els.length);
  const shown = await page.evaluate(() => state.results.length);
  check('Leaflet arranca desde vendor/ (sin CDN)', pins > 0, pins + ' chinchetas');
  check('Una chincheta de precio por estación mostrada', pins === shown, `${pins} de ${shown}`);
  check('Las chinchetas llevan el precio', await page.$$eval('.map-pin', els =>
        els.every(e => /^\d,\d{3}$/.test(e.textContent.trim()))));
  await page.click('.tab[data-panel="panelList"]');

  // Persistencia / recarga sin red
  console.log('\n--- Recarga usando la caché (sin llegar al Ministerio) ---');
  const before = apiHits;
  await page.reload();
  await page.waitForSelector('#hero:not(.hidden)', { timeout: 15000 });
  check('No vuelve a descargar dentro de los 30 min', apiHits === before, `${apiHits - before} peticiones nuevas`);

  // Horarios
  console.log('\n--- Parser de horarios ---');
  const sched = await page.evaluate(() => {
    const d = (s, h, m) => { const x = new Date(2026, 7, 17, h, m); return x; }; // lunes
    const sun = (h, m) => new Date(2026, 7, 16, h, m);                          // domingo
    return {
      h24:        isOpenNow('L-D: 24H', d(0, 3, 0)),
      lunes8:     isOpenNow('L-V: 07:00-22:00; S: 08:00-14:00', d(0, 8, 0)),
      lunes23:    isOpenNow('L-V: 07:00-22:00; S: 08:00-14:00', d(0, 23, 0)),
      domingo10:  isOpenNow('L-V: 07:00-22:00; S: 08:00-14:00', sun(10, 0)),
      partido13:  isOpenNow('L-V: 08:00-13:30 Y 16:00-20:00', d(0, 13, 0)),
      partido15:  isOpenNow('L-V: 08:00-13:30 Y 16:00-20:00', d(0, 15, 0)),
      vacio:      isOpenNow('')
    };
  });
  check('24H abierto de madrugada', sched.h24 === true);
  check('L-V 07-22 abierto lunes 8:00', sched.lunes8 === true);
  check('L-V 07-22 cerrado lunes 23:00', sched.lunes23 === false);
  check('Domingo cerrado si sólo abre L-V y S', sched.domingo10 === false);
  check('Horario partido: abierto 13:00', sched.partido13 === true);
  check('Horario partido: cerrado 15:00', sched.partido15 === false);
  check('Horario vacío → desconocido', sched.vacio === null);

  /* ---------- Ficha de estación con su histórico ---------- */
  console.log('\n--- Ficha de estación: la curva de precios ---');
  await page.click('.tab[data-panel="panelList"]');
  await page.selectOption('#fuelSelect', 'g95e5');
  await page.waitForTimeout(250);

  await page.click('#hero .name');
  await page.waitForSelector('#sheet.is-open', { timeout: 5000 });
  await page.waitForSelector('#sheetCuerpo .veredicto', { timeout: 8000 });

  check('Se abre la ficha de la estación destacada',
        (await page.textContent('#sheetNombre .nombre')).trim() === 'Ballenoil',
        (await page.textContent('#sheetNombre .nombre')).trim());
  check('La ficha muestra el distintivo de la marca',
        (await page.textContent('#sheetNombre .marca')).trim() === 'BA',
        (await page.textContent('#sheetNombre .marca')).trim());
  const puntos = await page.$$eval('#sheetCuerpo svg path[stroke-width="2"]',
    els => els[0].getAttribute('d').split('L').length);
  check('Dibuja la curva con un punto por día', puntos >= 10, puntos + ' puntos');
  check('El gráfico lleva descripción accesible',
        /Ballenoil/.test(await page.getAttribute('#sheetCuerpo svg', 'aria-label')),
        await page.getAttribute('#sheetCuerpo svg', 'aria-label'));

  const tiles = await page.$$eval('.tile .val', els => els.map(e => e.textContent.trim()));
  check('Muestra hoy, mínimo y máximo', tiles.length === 3, tiles.join(' | '));
  check('Máximo = 1,500 (el precio del día 1)', tiles[2] === '1,500 €', tiles[2]);
  check('Mínimo = 1,320', tiles[1] === '1,320 €', tiles[1]);

  // Tooltip del gráfico
  const caja = await page.$('#sheetCuerpo svg');
  await caja.scrollIntoViewIfNeeded();
  const bb = await caja.boundingBox();
  await caja.hover({ position: { x: bb.width * 0.35, y: bb.height / 2 } });
  await caja.hover({ position: { x: bb.width * 0.45, y: bb.height / 2 } });
  const tipOk = await page.waitForSelector('#sheetCuerpo .viz-tip.is-on', { timeout: 4000 })
    .then(() => true).catch(() => false);
  check('La cruz y el tooltip responden al puntero', tipOk,
        (await page.textContent('#sheetCuerpo .viz-tip') || '').replace(/\s+/g, ' ').trim());
  check('El tooltip nombra la serie y da el valor',
        /Gasolina 95/.test(await page.textContent('#sheetCuerpo .viz-tip')));

  // Vista de tabla (accesibilidad: ningún valor queda sólo detrás del hover)
  await page.click('#sheetCuerpo .viz-toggle');
  await page.waitForSelector('#sheetCuerpo .viz-tabla');
  const filas = await page.$$eval('#sheetCuerpo .viz-tabla tbody tr',
    els => els.map(tr => [...tr.children].map(td => td.textContent.trim())));
  check('La vista de tabla lista todos los días', filas.length >= 10, filas.length + ' filas');

  // El veredicto tiene que cuadrar con los números que la propia ficha enseña
  const veredicto = (await page.textContent('#sheetCuerpo .veredicto')).replace(/\s+/g, ' ').trim();
  const serie30 = filas.map(f => parseFloat(f[1].replace(',', '.')))
    .slice(0, 30);
  const media30 = serie30.reduce((a, b) => a + b, 0) / serie30.length;
  const hoy = parseFloat(tiles[0].replace(',', '.'));
  const pct = (hoy - media30) / media30 * 100;
  const esperado = hoy <= Math.min(...serie30) ? /precio más bajo/
                 : pct <= -1.5 ? new RegExp(Math.abs(pct).toFixed(1) + ' % por debajo')
                 : pct >= 1.5 ? new RegExp(pct.toFixed(1) + ' % por encima')
                 : /precio habitual/;
  check('El veredicto cuadra con la media que muestra su propia tabla',
        esperado.test(veredicto), `${veredicto} (media ${media30.toFixed(4)}, hoy ${hoy})`);

  const duenio = decodeURIComponent(await page.getAttribute('#sheetDuenio', 'href'));
  check('«¿Es tu gasolinera?» abre WhatsApp con la estación ya escrita',
        duenio.startsWith('https://wa.me/34653892295?text=') && duenio.includes((await page.textContent('#sheetNombre .nombre')).trim()) && /\[Ref\. \S+\]/.test(duenio), duenio.slice(0, 90));
  await page.screenshot({ path: path.join(__dirname, 'shot-ficha.png'), fullPage: false });
  await page.click('#sheetCerrar');
  await page.waitForTimeout(300);
  check('La ficha se cierra', !(await page.isVisible('#sheet.is-open')));

  console.log('\n--- Identidad de la app ---');
  const logo = await page.getAttribute('.topbar .logo', 'src');
  check('La cabecera lleva una marca propia en SVG, no un emoji',
        logo === 'assets/icono.svg', logo);
  check('Se sirve y se pinta de verdad (no es un enlace roto)',
        await page.$eval('.topbar .logo', img => img.complete && img.naturalWidth > 0));
  const emojis = await page.$$eval('.chip, .tabbar button',
    e => e.map(x => x.textContent).filter(t => /[\u{1F300}-\u{1FAFF}]/u.test(t)));
  check('Sin emojis en los controles', emojis.length === 0, emojis.join(' '));
  const fav = await page.$$eval('link[rel="icon"]', e => e.map(x => x.getAttribute('href')));
  check('Favicon en SVG con respaldo PNG',
        fav.includes('assets/icono.svg') && fav.some(h => h.endsWith('.png')), fav.join(' | '));

  console.log('\n--- Capa visual: marcas, medidor y resumen ---');
  const marcasVistas = await page.$$eval('.card > .marca, #hero .marca',
    e => e.map(x => x.textContent.trim()));
  check('Cada tarjeta lleva el distintivo de su cadena',
        marcasVistas.length >= 5, marcasVistas.join(' | '));
  check('Ballenoil sale con su color corporativo amarillo',
        await page.$eval('#hero .marca', e => e.style.background.replace(/\s/g, '')) === 'rgb(255,209,0)',
        await page.$eval('#hero .marca', e => e.style.background));
  check('Con fondo claro el texto del distintivo se pone oscuro',
        await page.$eval('#hero .marca', e => e.style.color.replace(/\s/g, '')) === 'rgb(17,22,31)',
        await page.$eval('#hero .marca', e => e.style.color));
  const anchos = await page.$$eval('.medidor i', e => e.map(x => parseFloat(x.style.width)));
  check('El medidor se vacía conforme sube el precio (lleno = la más barata)',
        anchos.length >= 4 && anchos.every((v, i, a) => i === 0 || a[i - 1] >= v), anchos.join(' > '));
  check('La más cara del radio deja el medidor casi vacío',
        Math.round(anchos.at(-1)) === 3, anchos.at(-1) + '%');
  const colores = await page.$$eval('.medidor i', e => e.map(x => x.style.background));
  check('Y cambia de color de barata a cara',
        colores[0].includes('31, 157, 87') && colores.at(-1).includes('217, 89, 38'),
        colores[0] + ' … ' + colores.at(-1));
  const resumen = (await page.textContent('#resumen')).replace(/\s+/g, ' ').trim();
  check('La tira de resumen da el rango de la zona',
        /5 estaciones en 10 km/.test(resumen) && /1,379/.test(resumen) && /1,629/.test(resumen), resumen);

  console.log('\n--- Distintivo en la lista (stats.csv) ---');
  await page.waitForFunction(
    () => typeof state !== 'undefined' && state.stats && state.stats.size > 0, { timeout: 15000 });
  await page.waitForTimeout(400);
  const tags = await page.$$eval('.card .tag, #hero .tag', els => els.map(e => e.textContent.trim()));
  check('stats.csv se carga en segundo plano y marca las que están bajo su media',
        tags.some(t => /bajo su media|mínimo en 30/i.test(t)), tags.join(' | '));

  /* ---------- Descuentos de las cadenas ---------- */
  console.log('\n--- Descuentos de las cadenas ---');
  await page.selectOption('#radiusSelect', '20');     // para que entre Shell (10,1 km)
  await page.waitForTimeout(300);

  check('Quien no usa estas apps no ve ni una palabra de ellas',
        (await page.$$eval('.promo', e => e.length)) === 0);
  check('El chip «Con mi descuento» no existe mientras no haya perfil',
        await page.isHidden('#chipPromo'));

  await page.click('.tab[data-panel="panelInfo"]');
  await page.waitForTimeout(200);
  const progs = await page.$$eval('.promo-row:not(.promo-row-pendiente) .promo-head b',
                                  e => e.map(x => x.textContent.trim()));
  check('Ajustes ofrece todos los programas verificados y con campaña viva',
        progs.length === VIGENTES_FIX, progs.join(' | '));
  check('Shell aparece como «Mi Energía DISA», que es su programa real en España',
        progs.includes('Mi Energía DISA') && !progs.some(p => /GO\s*\+/.test(p)), progs.join(' | '));
  /* Contraste con el registro oficial del Ministerio */
  await page.waitForSelector('.promo-contraste', { timeout: 8000 });
  const contraste = (await page.textContent('.promo-contraste')).replace(/\s+/g, ' ').trim();
  check('Ajustes contrasta nuestras cifras con el registro del Ministerio',
        /registro del Ministerio/i.test(contraste), contraste.slice(0, 70));
  check('El registro confirma Mi BP y Mi Energía DISA',
        /Mi BP: declara 3 cts\/L/.test(contraste) && /Mi Energía DISA: declara 5 cts\/L/.test(contraste),
        contraste.slice(0, 200));
  /* No damos por hecho qué programa falta: lo preguntamos al propio dato.
     Esta prueba se escribió contra la lista de noviembre y se cayó sola en
     diciembre; ahora se deriva del fichero. */
  const sinRegistro = await page.evaluate(() =>
    Promos.contraste().filter(c => c.estado === 'no_consta').map(c => c.nombre));
  check('De cada programa sin plan oficial se dice que no figura en el registro',
        sinRegistro.length > 0 && sinRegistro.every(n => contraste.includes(n + ': no figura en el registro')),
        sinRegistro.join(' / '));
  check('Con la advertencia de que el registro no lleva fechas',
        /no lleva fechas de validez/.test(contraste));
  const cifrasTrasContraste = await page.evaluate(() =>
    [Promos.programa('mibp').tramos[0].cts, Promos.programa('mi_energia_disa').tramos[0].cts]);
  check('EL CONTRASTE NO TOCA NINGUNA CIFRA MOSTRADA',
        cifrasTrasContraste[0] === PROMOS_FIX.programas.find(p => p.id === 'mibp').tramos[0].cts && cifrasTrasContraste[1] === PROMOS_FIX.programas.find(p => p.id === 'mi_energia_disa').tramos[0].cts, cifrasTrasContraste.join('/'));

  const txtBox = await page.textContent('#promosBox');

  /* --- Caducar no es morir -------------------------------------------------
     El 1 de diciembre de 2026 Repsol desapareció entera de la app porque su
     campaña vencía el 30 de noviembre. Un programa con la campaña pasada
     tiene que seguir nombrado, sin cifras. */
  const pend = await page.evaluate(() => Promos.pendientes().map(p => p.nombre));
  if (pend.length) {
    check('Un programa con la campaña pasada SIGUE NOMBRADO en Ajustes',
          pend.every(n => txtBox.includes(n)), pend.join(' / '));
    check('Y aparece marcado como pendiente de revisión',
          (await page.$$('.promo-row-pendiente')).length === pend.length,
          String((await page.$$('.promo-row-pendiente')).length));
    const ctsPend = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.promo-row-pendiente')).map(e => e.textContent).join(' '));
    check('Sin enseñar ni una cifra suya', !/cts\/L/.test(ctsPend), ctsPend.slice(0, 120));
    check('Y sin casilla que activar',
          (await page.$$('.promo-row-pendiente input')).length === 0);
    check('Un caducado no entra en el orden «Con mi descuento»',
          await page.evaluate(() => Promos.pendientes().every(p => !Promos.programa(p.id) || !Promos.activo(p.id))));
  } else {
    check('(hoy no hay ningún programa con la campaña pasada)', true);
  }

  const ocultosHoy = await page.evaluate(() => Promos.ocultos().map(o => o.nombre));
  if (ocultosHoy.length) {
    check('Lo que no está verificado sí queda fuera, y se dice',
          /sin verificar/.test(txtBox) && ocultosHoy.every(n => txtBox.includes(n)),
          ocultosHoy.join(' / '));
  } else {
    check('(hoy todos los programas del fichero están verificados)', true);
  }
  check('Se indica la versión y la fecha de los datos',
        /v\d+\.\d+/.test(txtBox) && /\d{2}\/\d{2}\/\d{4}/.test(txtBox),
        (txtBox.match(/Datos v[^·]*·[^·]*/) || [''])[0].trim());

  await page.check('input[data-prog="waylet"]');
  await page.waitForTimeout(200);
  const tramo0 = await page.inputValue('select[data-tramo="waylet"]');
  check('Al activar un programa se elige el tramo MÁS BAJO, nunca el más alto',
        tramo0 === 'coche', tramo0);

  await page.click('.tab[data-panel="panelList"]');
  await page.waitForTimeout(300);
  const ordenConPromo = await page.$$eval('.card .name', e => e.map(x => x.textContent.trim()));
  const avisos1 = await page.$$eval('.promo', e => e.map(x => x.textContent.trim()));
  check('El aviso sale en Repsol y sólo en Repsol', avisos1.length === 1, avisos1.join(' | '));
  check('Dice los céntimos, la cadena y que es saldo, no surtidor',
        /−10 cts\/L en saldo Waylet/.test(avisos1[0]) && /no baja el surtidor/.test(avisos1[0]), avisos1[0]);
  check('Lleva la fecha en que se revisaron las condiciones',
        /rev\. \d{2}\/\d{2}/.test(avisos1[0]), avisos1[0]);

  /* Que se VEA. No basta con que el dato esté: tiene que saltar a la vista
     mientras bajas por la lista. */
  const senales = await page.evaluate(() => {
    const c = [...document.querySelectorAll('.card')].find(x => /Repsol/i.test(x.querySelector('.name').textContent));
    const otra = [...document.querySelectorAll('.card')].find(x => /Plenoil/i.test(x.querySelector('.name').textContent));
    const b = c && c.querySelector('.promo-badge');
    return {
      badge: b ? b.textContent.trim() : null,
      badgeFondo: b ? getComputedStyle(b).backgroundColor : null,
      badgeTam: b ? parseFloat(getComputedStyle(b).fontSize) : 0,
      lineaTam: c ? parseFloat(getComputedStyle(c.querySelector('.promo b')).fontSize) : 0,
      marcada: c ? c.classList.contains('con-promo') : false,
      canto: c ? getComputedStyle(c, '::before').backgroundColor : null,
      sinPromoNoMarcada: otra ? !otra.classList.contains('con-promo') : false,
      resumen: document.querySelector('#resumen').textContent
    };
  });
  check('La pastilla con la cifra va pegada al precio', senales.badge === '−10 cts', senales.badge);
  check('Y es sólida, no un texto tenue', /rgb\(166, 180, 255\)/.test(senales.badgeFondo || ''), senales.badgeFondo);
  check('Con cuerpo suficiente para leerse de un vistazo (≥12px)',
        senales.badgeTam >= 12 && senales.lineaTam >= 13, `pastilla ${senales.badgeTam}px · línea ${senales.lineaTam}px`);
  check('La tarjeta queda marcada con un canto de color',
        senales.marcada && /rgb\(166, 180, 255\)/.test(senales.canto || ''), senales.canto);
  check('Y las estaciones sin descuento NO se marcan', senales.sinPromoNoMarcada);
  check('La tira de resumen dice en cuántas se te aplica',
        /con tus? descuentos?/.test(senales.resumen), senales.resumen.replace(/\s+/g, ' ').trim());

  const pRepsol = await page.evaluate(() => {
    const c = [...document.querySelectorAll('.card')].find(x => /Repsol/i.test(x.querySelector('.name').textContent));
    return c ? c.querySelector('.price-col .p').textContent.trim() : null;
  });
  check('EL PRECIO QUE SE MUESTRA SIGUE SIENDO EL OFICIAL (1,629)',
        pRepsol && pRepsol.startsWith('1,629'), pRepsol);
  check('EL ORDEN NO CAMBIA al declarar un descuento', ordenConPromo[0] === 'Petroprix', ordenConPromo.join(' | '));
  check('La destacada sigue siendo la más barata de verdad',
        (await page.textContent('#hero .name')).trim() === 'Ballenoil');

  await page.click('.tab[data-panel="panelInfo"]');
  await page.selectOption('select[data-tramo="waylet"]', 'coche_completo');
  await page.click('.tab[data-panel="panelList"]');
  await page.waitForTimeout(300);
  check('Al declarar un tramo superior, el aviso sube a 40 cts',
        /−40 cts/.test(await page.textContent('.card .promo')),
        (await page.textContent('.card .promo')).trim());

  check('Con perfil, ya aparece el chip «Con mi descuento»', await page.isVisible('#chipPromo'));
  await page.click('#chipPromo');
  await page.waitForTimeout(300);
  check('Sólo en ese modo explícito se reordena: gana Repsol (1,629 − 40 cts)',
        (await page.textContent('#hero .name')).trim() === 'Repsol',
        (await page.textContent('#hero .name')).trim());
  check('Incluso ahí, el precio grande es el oficial del Ministerio',
        (await page.textContent('#hero .price')).trim().startsWith('1,629'),
        (await page.textContent('#hero .price')).trim());
  check('El estimado va aparte y marcado como aproximado',
        /≈ 1,229/.test(await page.textContent('#hero .promo')),
        (await page.textContent('#hero .promo')).trim());
  check('Y el rótulo del destacado avisa de que es con descuento',
        /con tu descuento/i.test(await page.textContent('#hero .kicker')),
        (await page.textContent('#hero .kicker')).trim());

  await page.click('.chip[data-sort="precio"]');
  await page.waitForTimeout(300);
  check('Al volver a «Precio», manda otra vez el dato oficial',
        (await page.textContent('#hero .name')).trim() === 'Ballenoil');

  await page.click('.tab[data-panel="panelInfo"]');
  await page.check('input[data-prog="mi_energia_disa"]');
  await page.click('.tab[data-panel="panelList"]');
  await page.waitForTimeout(300);
  const lineaShell = await page.evaluate(() => {
    const c = [...document.querySelectorAll('.card')].find(x => /Shell/i.test(x.querySelector('.name').textContent));
    return c ? c.querySelector('.promo').textContent.trim() : null;
  });
  check('Mi Energía DISA se presenta como descuento inmediato, no como saldo',
        /al pagar/.test(lineaShell) && !/saldo/.test(lineaShell), lineaShell);

  await page.evaluate(() => {
    [...document.querySelectorAll('.card')].find(x => /Repsol/i.test(x.querySelector('.name').textContent)).click();
  });
  await page.waitForSelector('.promo-ficha', { timeout: 5000 });
  const ficha = (await page.textContent('.promo-ficha')).replace(/\s+/g, ' ').trim();
  check('La ficha detalla el tramo declarado', /Tu tramo/.test(ficha), ficha.slice(0, 90));
  check('La ficha explica que el saldo no baja el surtidor', /saldo/i.test(ficha));
  /* La fecha sale del fichero servido, no de una constante escrita a mano:
     otra prueba que caducaba sola. */
  const caducaRepsol = PROMOS_FIX.programas.find(p => p.id === 'waylet').caduca
    .split('-').reverse().join('/');
  check('La ficha avisa de la caducidad de la campaña',
        ficha.includes('caduca el ' + caducaRepsol), ficha.slice(-120));
  check('La ficha enlaza la fuente oficial de la cadena',
        /repsol\.es/.test(await page.getAttribute('.promo-ficha-enl', 'href')),
        await page.getAttribute('.promo-ficha-enl', 'href'));
  await page.click('#sheetCerrar');
  await page.waitForTimeout(200);

  // Si el histórico no carga, el aviso de descuento tiene que seguir ahí:
  // son dos datos independientes y uno no debe llevarse al otro por delante.
  await page.route('**/series/**', r => r.abort());
  await page.evaluate(() => {
    [...document.querySelectorAll('.card')].find(x => /Repsol/i.test(x.querySelector('.name').textContent)).click();
  });
  await page.waitForSelector('#sheetCuerpo .viz-vacio', { timeout: 8000 });
  check('Si el histórico falla, el aviso de descuento se mantiene',
        await page.isVisible('.promo-ficha'));
  await page.click('#sheetCerrar');
  await page.unroute('**/series/**');
  await page.waitForTimeout(200);

  const alerta = await page.evaluate(async () => {
    const j = await fetch('promociones.json').then(r => r.json());
    j._revision.ultima = '2026-01-01';          // simula una revisión olvidada
    Promos.cargar(j);
    construirPromos();
    render();
    return {
      caja: document.querySelector('.promo-alerta')?.textContent || '',
      linea: document.querySelector('.promo')?.textContent || ''
    };
  });
  check('Si la revisión se queda vieja, Ajustes lo advierte solo',
        /sin revisar/.test(alerta.caja) && /\d+ días/.test(alerta.caja), alerta.caja.slice(0, 90));
  check('Y cada aviso de la lista queda marcado como sin revisar',
        /sin revisar/.test(alerta.linea), alerta.linea);

  await page.evaluate(async () => {
    Promos.cargar(await fetch('promociones.json').then(r => r.json()));
    construirPromos();
    render();
  });
  await page.click('.tab[data-panel="panelInfo"]');
  await page.uncheck('input[data-prog="waylet"]');
  await page.uncheck('input[data-prog="mi_energia_disa"]');
  await page.click('.tab[data-panel="panelList"]');
  await page.waitForTimeout(300);
  check('Al desmarcar todo, los avisos desaparecen y el chip se esconde',
        (await page.$$eval('.promo', e => e.length)) === 0 && await page.isHidden('#chipPromo'));
  await page.selectOption('#radiusSelect', '10');
  await page.waitForTimeout(300);

  /* ---------- Panel de mercado ---------- */
  console.log('\n--- Panel de mercado ---');
  const pm = await ctx.newPage();
  pm.on('pageerror', e => errors.push('mercado: ' + e));
  await pm.goto(`http://localhost:${PORT}/mercado.html`);
  await pm.waitForSelector('#panel:not(.hidden)', { timeout: 10000 });

  await pm.waitForTimeout(400);
  await pm.screenshot({ path: path.join(__dirname, 'shot-mercado.png'), fullPage: false });
  await pm.evaluate(() => document.querySelector('#graf4').scrollIntoView({ block: 'center' }));
  await pm.waitForTimeout(300);
  await pm.screenshot({ path: path.join(__dirname, 'shot-rankings.png'), fullPage: false });

  check('El panel carga los agregados nacionales',
        /días registrados/.test(await pm.textContent('#statusLine')),
        (await pm.textContent('#statusLine')).trim());
  check('KPI de media nacional con valor',
        /^\d,\d{3}/.test((await pm.textContent('#kpiMedia')).trim()),
        (await pm.textContent('#kpiMedia')).trim());
  check('KPI del mínimo nacional = 1,320 (la estación que bajó)',
        (await pm.textContent('#kpiMin')).trim().startsWith('1,320'),
        (await pm.textContent('#kpiMin')).trim());
  check('La variación a 7 días indica bajada',
        /▼/.test(await pm.textContent('#kpiMinDelta')),
        (await pm.textContent('#kpiMinDelta')).trim());

  const nSeries1 = await pm.$$eval('#graf1 svg path[stroke-width="2"]', e => e.length);
  check('Gráfico 1: dos series (media y mínimo)', nSeries1 === 2, nSeries1 + ' series');
  check('Con leyenda, porque hay más de una serie',
        (await pm.$$eval('#leg1 span.viz-key', e => e.length)) === 2);

  const nSeries2 = await pm.$$eval('#graf2 svg path[stroke-width="2"]', e => e.length);
  check('Gráfico 2: una línea por combustible disponible', nSeries2 >= 2, nSeries2 + ' series');

  const provs = await pm.$$eval('#graf3 .viz-barra-lab', e => e.map(x => x.textContent));
  check('Ranking de provincias ordenado de más barata a más cara',
        provs.length >= 2 && provs[0] === 'Cádiz', provs.join(' | '));
  const destacada = await pm.$$eval('#graf3 .es-destacada .viz-barra-lab', e => e.map(x => x.textContent));
  check('Destaca la provincia del usuario si la app ya la conoce',
        destacada.length === 1 && destacada[0] === 'Cádiz', destacada.join(','));

  const marcas = await pm.$$eval('#graf4 .viz-barra-lab',
    e => e.map(x => x.lastChild.textContent.trim()));
  check('Ranking de marcas (sólo las que llegan al mínimo de estaciones)',
        marcas.includes('Repsol'), marcas.join(' | '));
  check('Las marcas del ranking llevan su distintivo de color',
        (await pm.$eval('#graf4 .viz-barra-lab .marca', e => e.style.background)).includes('245, 130, 32'),
        await pm.$eval('#graf4 .viz-barra-lab .marca', e => e.style.background));

  await pm.click('#tab3 ~ .viz-toggle, .viz-toggle[data-tabla="tab3"]');
  await pm.waitForSelector('#tab3 .viz-tabla');
  check('Cada bloque tiene su vista de tabla',
        (await pm.$$eval('#tab3 .viz-tabla tbody tr', e => e.length)) >= 2);

  const fuera = await pm.$$eval('#graf3 .viz-barra-val', e => e.map(x => x.textContent.trim()));
  check('Los valores van escritos junto a la barra, no sólo en el tooltip',
        fuera.every(t => /€$/.test(t)), fuera.slice(0, 3).join(' | '));

  await pm.close();

  /* ---------- Escenario 2: el Ministerio no responde ---------- */
  console.log('\n--- Respaldo: Ministerio caído y proxies caídos ---');
  const ctx2 = await browser.newContext({
    permissions: ['geolocation'],
    geolocation: { latitude: 36.1408, longitude: -5.4562 },
    locale: 'es-ES', timezoneId: 'Europe/Madrid', viewport: { width: 400, height: 860 }
  });
  let proxyHits = 0;
  await ctx2.route('**/ServiciosRESTCarburantes/**', r => r.abort());            // simula bloqueo CORS
  await ctx2.route(/corsproxy|allorigins|codetabs/, r => { proxyHits++; r.abort(); });
  await ctx2.route('**tile.openstreetmap.org**', r => r.abort());

  const page2 = await ctx2.newPage();
  await page2.goto(`http://localhost:${PORT}/index.html`);
  await page2.waitForSelector('#hero:not(.hidden)', { timeout: 20000 });
  const heroFb = (await page2.textContent('#hero .name')).trim();
  const viaTxt = await page2.textContent('#dataMeta');
  const nFb = await page2.evaluate(() => state.stations.length);
  check('La app arranca igualmente con el snapshot del repositorio', heroFb === 'Ballenoil', heroFb);
  check('Carga las 12 estaciones del snapshot', nFb === 12, String(nFb));
  check('Ajustes indica el origen real de los datos', /snapshot/i.test(viaTxt), viaTxt.replace(/\s+/g, ' ').trim());
  check('Usa el snapshot ANTES que los proxies externos', proxyHits === 0, proxyHits + ' llamadas a proxy');

  const addrFb = await page2.textContent('#hero .addr');
  check('El CSV entrecomillado se lee bien (dirección con coma)',
        await page2.evaluate(() => state.stations.find(s => s.id === '1').addr) === 'Avda Virgen Del Carmen, 12 "el Cruce"',
        await page2.evaluate(() => state.stations.find(s => s.id === '1').addr));
  await ctx2.close();

  /* --- Aviso de datos viejos ---------------------------------------------
     En diciembre de 2026 el servicio de precios actuales del Ministerio se
     cayó y la app estuvo 18 días sirviendo el último snapshot sin decir una
     palabra. Esto comprueba que eso ya no puede volver a pasar en silencio. */
  /* --- El navegador se baja el histórico cuando los precios actuales vienen
     vacíos ---------------------------------------------------------------
     Diciembre de 2026: el endpoint de precios actuales devolvía 200 con cero
     estaciones y el recolector no podía suplirlo porque el Ministerio no
     acepta conexiones desde fuera de España. El navegador del conductor sí
     está en España, así que es él quien debe tirar del histórico: dato de
     ayer, pero real, en vez de la foto vieja del repositorio. */
  console.log('\n--- Respaldo: precios actuales vacíos, histórico vivo ---');
  const ayer = new Date(Date.now() - 86400000);
  const dd = String(ayer.getDate()).padStart(2, '0');
  const mm = String(ayer.getMonth() + 1).padStart(2, '0');
  const diaAyer = `${dd}/${mm}/${ayer.getFullYear()}`;

  const ctx3 = await browser.newContext({
    permissions: ['geolocation'],
    geolocation: { latitude: 36.1408, longitude: -5.4562 },
    locale: 'es-ES', timezoneId: 'Europe/Madrid', viewport: { width: 400, height: 860 }
  });
  let pidioHist = 0, pidioSnapshot = 0;
  await ctx3.route('**/ServiciosRESTCarburantes/**', route => {
    const u = route.request().url();
    if (/EstacionesTerrestresHist/.test(u)) {
      pidioHist++;
      const m = JSON.parse(JSON.stringify(mock));
      m.Fecha = `${dd}/${mm}/${ayer.getFullYear()} 0:00:00`;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(m) });
    }
    // Precios actuales: 200, ResultadoConsulta OK… y la lista vacía.
    return route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ Fecha: diaAyer + ' 9:00:00', ResultadoConsulta: 'OK', ListaEESSPrecio: [] }) });
  });
  await ctx3.route('**/data/prices.csv', r => { pidioSnapshot++; r.continue(); });
  await ctx3.route('**tile.openstreetmap.org**', r => r.abort());
  await ctx3.route(/corsproxy|allorigins|codetabs/, r => r.abort());

  const page3 = await ctx3.newPage();
  await page3.goto(`http://localhost:${PORT}/index.html`);
  await page3.waitForSelector('#hero:not(.hidden)', { timeout: 20000 });
  const via3 = await page3.evaluate(() => state.via);
  check('Una respuesta de 200 con CERO estaciones no se da por buena', pidioHist > 0, 'peticiones al histórico: ' + pidioHist);
  check('Se tira del histórico oficial del Ministerio', /^histórico/.test(via3), via3);
  check('Y del día de ayer', via3.includes(`${dd}-${mm}-`), via3);
  check('Antes que del snapshot viejo del repositorio', pidioSnapshot === 0, 'lecturas del snapshot: ' + pidioSnapshot);
  check('Con sus 12 estaciones, no con una lista vacía',
        await page3.evaluate(() => state.stations.length) === 12);
  const aviso3 = await page3.textContent('#avisoDatos');
  check('Y se le dice al conductor de qué día son',
        !(await page3.locator('#avisoDatos').evaluate(e => e.classList.contains('hidden'))) &&
        aviso3.includes(diaAyer), aviso3.trim().slice(0, 80));
  await ctx3.close();

  console.log('\n--- Descarga por provincias (1.9.2) ---');
  const ctx4 = await browser.newContext({
    permissions: ['geolocation'],
    geolocation: { latitude: 36.1408, longitude: -5.4562 },
    locale: 'es-ES', timezoneId: 'Europe/Madrid', viewport: { width: 400, height: 860 }
  });
  let pedidas = [], caidas = false;
  await ctx4.route('**/ServiciosRESTCarburantes/**', r => {
    pedidas.push(r.request().url());
    return caidas ? r.abort() : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mock) });
  });
  await ctx4.route('**tile.openstreetmap.org**', r => r.abort());
  await ctx4.route(/corsproxy|allorigins|codetabs/, r => r.abort());
  const page4 = await ctx4.newPage();
  await page4.goto(`http://localhost:${PORT}/index.html`);
  await page4.waitForSelector('#hero:not(.hidden)', { timeout: 20000 });
  check('Sólo pide provincias, nunca España entera', pedidas.length > 0 && pedidas.every(u => /FiltroProvincia/.test(u)), pedidas.length + ' peticiones');
  check('Entre ellas Cádiz', pedidas.some(u => /FiltroProvincia\/11$/.test(u)));
  check('No duplica estaciones al juntar provincias', await page4.evaluate(() => new Set(state.stations.map(s => s.id)).size === state.stations.length));
  pedidas = [];
  await page4.selectOption('#radiusSelect', '100');
  await page4.waitForTimeout(500);
  check('Al ampliar el radio pide las que faltan', pedidas.some(u => /FiltroProvincia\/29$/.test(u)), pedidas.length + ' peticiones');
  caidas = true;
  await page4.route('**/data/prices.csv', r => r.abort());
  await page4.evaluate(async () => { state.origin = { lat: 40.4168, lon: -3.7038, label: 'Madrid', manual: true }; await asegurarZona(); });
  const vacio4 = await page4.textContent('#empty');
  check('Si falla la zona nueva lo dice, no afirma que no haya gasolineras', /No se han podido descargar/.test(vacio4), vacio4.slice(0, 60));
  await ctx4.close();

  console.log('\n--- Sin ubicación y navegadores internos (1.11.1) ---');
  const FB = 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/490.0;]';
  const abrirSin = async (modo, ua) => {
    const c = await browser.newContext({ ...(ua ? { userAgent: ua } : {}), locale: 'es-ES',
      timezoneId: 'Europe/Madrid', viewport: { width: 400, height: 860 } });
    await c.route('**/ServiciosRESTCarburantes/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mock) }));
    await c.route('**tile.openstreetmap.org**', r => r.abort());
    await c.addInitScript(m => {
      navigator.geolocation.getCurrentPosition = (ok, ko) => {
        if (m === 'niega') setTimeout(() => ko({ code: 1 }), 50);
        if (m === 'tarde') setTimeout(() => ok({ coords: { latitude: 36.1408, longitude: -5.4562 } }), 9500);
      };                                              // 'mudo': no contesta nunca
    }, modo);
    const p = await c.newPage();
    p.on('pageerror', e => errors.push(String(e)));
    await p.goto(`http://localhost:${PORT}/index.html`);
    return [c, p];
  };
  const [c5, p5] = await abrirSin('mudo', FB);
  await p5.waitForSelector('#sitioInput', { timeout: 6000 }).catch(() => {});
  check('Facebook que nunca contesta: sale el buscador, no una pantalla vacía', await p5.locator('#sitioInput').isVisible());
  check('Y no quedan huecos cargando', await p5.locator('.skeleton').count() === 0);
  check('Explica cómo abrir en el navegador', /Abrir en el navegador/.test(await p5.textContent('#empty')));
  await p5.waitForTimeout(1300);
  await p5.screenshot({ path: path.join(__dirname, 'shot-sin-ubicacion.png') });
  await p5.fill('#sitioInput', 'linea');
  await p5.evaluate(() => render());
  check('Un repintado no borra lo escrito', await p5.inputValue('#sitioInput') === 'linea');
  await p5.click('#sitioResults button');
  await p5.waitForSelector('#hero:not(.hidden)', { timeout: 8000 });
  check('Al elegir municipio salen los precios', await p5.locator('#hero').isVisible() && !(await p5.locator('#empty').isVisible()));
  await c5.close();
  const [c6, p6] = await abrirSin('niega');
  await p6.waitForSelector('#sitioGps', { timeout: 6000 }).catch(() => {});
  check('Permiso denegado en navegador normal: buscador y botón de ubicación', await p6.locator('#sitioGps').isVisible());
  check('Sin hablar de otras aplicaciones', !/otra aplicación/.test(await p6.textContent('#empty')));
  await c6.close();
  const [c7, p7] = await abrirSin('tarde');
  await p7.waitForSelector('#sitioInput', { timeout: 9200 }).catch(() => {});
  check('Permiso sin contestar: el buscador no espera', await p7.locator('#sitioInput').isVisible());
  await p7.waitForSelector('#hero:not(.hidden)', { timeout: 6000 }).catch(() => {});
  check('Si la ubicación llega tarde, se aprovecha', await p7.locator('#hero').isVisible());
  await c7.close();

  console.log('\n--- Aviso de la rebaja fiscal ---');
  const fis = async (fuel, antes) => page.evaluate(([f, a]) => {
    const prev = state.fuel; if (a) Object.keys(localStorage).filter(k => k.startsWith('fr.fiscal')).forEach(k => localStorage.removeItem(k));
    state.fuel = f; render();
    const c = document.querySelector('#avisoFiscal'), hero = document.querySelector('#hero .price')?.textContent || '';
    const r = { ve: !c.classList.contains('hidden'), txt: c.textContent, hero, min: state.results[0]?.price };
    state.fuel = prev; return r;
  }, [fuel, antes]);
  const f95 = await fis('g95e5', true);
  check('Explica la rebaja de la gasolina y que ya va en el precio', f95.ve && /15 cts\/L/.test(f95.txt) && /unos 6 cts\/L más/.test(f95.txt) && /Ya va en el precio/.test(f95.txt), f95.txt);
  check('No altera el precio oficial', f95.hero.includes(f95.min.toFixed(3).replace('.', ',')), f95.hero);
  const fA = await fis('gA', false);
  check('En gasóleo dice que se mantiene', fA.ve && /mantiene 20 cts\/L/.test(fA.txt), fA.txt);
  await page.evaluate(() => { document.querySelector('.tab[data-panel="panelList"]').click(); state.fuel = 'g95e5'; render(); });
  await page.click('#avisoFiscal button');
  check('Se cierra y no vuelve', (await fis('g95e5', false)).ve === false);

  console.log('\n--- Aviso de datos viejos ---');
  const fechaOrig = await page.evaluate(() => state.fecha);
  const probarEdad = async dias => await page.evaluate(d => {
    const t = new Date(Date.now() - d * 86400000);
    const dd = String(t.getUTCDate()).padStart(2, '0');
    const mm = String(t.getUTCMonth() + 1).padStart(2, '0');
    state.fecha = `${dd}/${mm}/${t.getUTCFullYear()} 8:00:00`;
    render();
    const c = document.querySelector('#avisoDatos');
    return { visible: !c.classList.contains('hidden'), grave: c.classList.contains('grave'), txt: c.textContent.trim() };
  }, dias);

  const a0 = await probarEdad(0.2);
  check('Con el dato de hoy no molesta con avisos', a0.visible === false, a0.txt);

  const a2 = await probarEdad(2);
  check('Con dos días de retraso avisa', a2.visible === true, String(a2.visible));
  check('El aviso de dos días es sobrio, no de alarma', a2.grave === false, 'grave=' + a2.grave);
  check('Dice de qué día son los precios', /Precios del \d{2}\/\d{2}\/\d{4}/.test(a2.txt), a2.txt);

  const a18 = await probarEdad(18);
  check('Con 18 días el aviso sube de tono', a18.grave === true, 'grave=' + a18.grave);
  check('Dice cuántos días lleva el dato parado', /hace 18 días/.test(a18.txt), a18.txt);
  check('Manda confirmar el precio en el surtidor', /confirma el precio en el surtidor/i.test(a18.txt), a18.txt);

  /* También con la lista vacía: el aviso va antes de los returns tempranos. */
  const aVacio = await page.evaluate(() => {
    const prev = state.radius;
    state.radius = 0.0001;
    render();
    const c = document.querySelector('#avisoDatos');
    const r = { visible: !c.classList.contains('hidden'), vacio: !document.querySelector('#empty').classList.contains('hidden') };
    state.radius = prev;
    return r;
  });
  check('El aviso se ve también cuando no hay ninguna estación cerca',
        aVacio.visible === true && aVacio.vacio === true, JSON.stringify(aVacio));

  await page.evaluate(f => { state.fecha = f; render(); }, fechaOrig);

  console.log('\n--- Errores de consola ---');
  check('Sin errores JavaScript', errors.length === 0, errors.slice(0, 3).join(' // '));

  await page.screenshot({ path: path.join(__dirname, 'shot-lista.png'), fullPage: false });

  await browser.close();
  server.close();
  fs.rmSync(TMP, { recursive: true, force: true });

  console.log(fails.length ? `\n✖ ${fails.length} comprobaciones fallidas` : '\n✔ Todas las comprobaciones OK');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
