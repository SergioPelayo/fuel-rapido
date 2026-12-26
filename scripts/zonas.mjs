#!/usr/bin/env node
/* Genera zonas.js: qué provincias tienen gasolineras en cada celda de 0,25°.
   Con eso la app pide al Ministerio sólo las provincias del radio elegido.
   Uso: node scripts/zonas.mjs   (sólo hace falta repetirlo muy de vez en cuando) */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/* Códigos del propio Ministerio (…/Listados/Provincias/, 26/12/2026) */
const IDS = Object.fromEntries(('02=ALBACETE|03=ALICANTE|04=ALMERÍA|01=ARABA/ÁLAVA|33=ASTURIAS|05=ÁVILA|06=BADAJOZ|' +
  '07=BALEARS (ILLES)|08=BARCELONA|48=BIZKAIA|09=BURGOS|10=CÁCERES|11=CÁDIZ|39=CANTABRIA|12=CASTELLÓN / CASTELLÓ|' +
  '51=CEUTA|13=CIUDAD REAL|14=CÓRDOBA|15=CORUÑA (A)|16=CUENCA|20=GIPUZKOA|17=GIRONA|18=GRANADA|19=GUADALAJARA|' +
  '21=HUELVA|22=HUESCA|23=JAÉN|24=LEÓN|25=LLEIDA|27=LUGO|28=MADRID|29=MÁLAGA|52=MELILLA|30=MURCIA|31=NAVARRA|' +
  '32=OURENSE|34=PALENCIA|35=PALMAS (LAS)|36=PONTEVEDRA|26=RIOJA (LA)|37=SALAMANCA|38=SANTA CRUZ DE TENERIFE|' +
  '40=SEGOVIA|41=SEVILLA|42=SORIA|43=TARRAGONA|44=TERUEL|45=TOLEDO|46=VALENCIA / VALÈNCIA|47=VALLADOLID|' +
  '49=ZAMORA|50=ZARAGOZA').split('|').map(x => { const [id, n] = x.split('='); return [n, id]; }));

const filas = fs.readFileSync(path.join(ROOT, 'data/stations.csv'), 'utf8').trim().split(/\r?\n/).slice(1);
const celdas = {};
for (const f of filas) {
  const c = [...f.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(m => m[1] ?? m[2]);
  const id = IDS[c[4]], lat = parseFloat(c[5]), lon = parseFloat(c[6]);
  if (!id) throw new Error('Provincia desconocida: ' + c[4]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
  (celdas[id] ||= new Set()).add(Math.floor(lat * 4) + ',' + Math.floor(lon * 4));
}
if (Object.keys(celdas).length !== 52) throw new Error('No salen 52 provincias');
const tabla = Object.keys(celdas).sort().map(id => `  '${id}': '${[...celdas[id]].sort().join(' ')}'`).join(',\n');

fs.writeFileSync(path.join(ROOT, 'zonas.js'), `/* GENERADO por scripts/zonas.mjs: no editar a mano.
   Celdas de 0,25° con gasolineras, por código de provincia del Ministerio. */
const Zonas = (() => {
  const T = {
${tabla}
  };
  const LADO = 0.25, MARGEN_KM = 5;      // margen: estaciones nuevas en una celda vacía

  // Kilómetros desde un punto hasta el borde más cercano de una celda (0 si está dentro)
  function aCelda(lat, lon, celda) {
    const [a, b] = celda.split(',').map(Number);
    const cLat = Math.min(Math.max(lat, a * LADO), (a + 1) * LADO);
    const cLon = Math.min(Math.max(lon, b * LADO), (b + 1) * LADO);
    return haversine(lat, lon, cLat, cLon);
  }

  /* Provincias con gasolineras dentro del radio. Si no hay ninguna (alta mar,
     extranjero) devuelve la más cercana, para no bajar España entera. */
  function cerca(lat, lon, km) {
    const d = Object.entries(T)
      .map(([id, cs]) => [id, Math.min(...cs.split(' ').map(c => aCelda(lat, lon, c)))])
      .sort((x, y) => x[1] - y[1]);
    const dentro = d.filter(x => x[1] <= km + MARGEN_KM).map(x => x[0]);
    return dentro.length ? dentro : [d[0][0]];
  }
  return { cerca };
})();
`);
console.log('✔ zonas.js generado');
