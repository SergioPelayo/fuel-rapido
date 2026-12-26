/* Zonas: a ninguna posición puede faltarle una provincia con estaciones en su radio. */
import fs from 'node:fs';
import vm from 'node:vm';
const R = new URL('..', import.meta.url);
const src = f => fs.readFileSync(new URL(f, R), 'utf8');
const hav = (a, b, c, d) => { const r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 +
  Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); };
const Zonas = vm.runInNewContext(src('zonas.js') + ';Zonas', { haversine: hav });
const IDS = Object.fromEntries(src('scripts/zonas.mjs').match(/'(\d\d=[^']*)'/g).join('').replace(/'/g, '')
  .split('|').map(x => x.split('=').reverse()));
const est = src('data/stations.csv').trim().split(/\r?\n/).slice(1).map(f => {
  const c = [...f.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(m => m[1] ?? m[2]);
  return { id: IDS[c[4]], lat: +c[5], lon: +c[6] }; });
let mal = 0;
const ok = (n, c, x = '') => { console.log(`${c ? '  OK  ' : ' FAIL '} ${n}${x !== '' ? ' → ' + x : ''}`); if (!c) mal++; };
console.log('\n--- Zonas ---');
ok('Las 52 provincias tienen código', est.every(e => e.id));
const alg = Zonas.cerca(36.1408, -5.4562, 10);
ok('Algeciras a 10 km incluye Cádiz (11)', alg.includes('11'), alg.join(','));
ok('Madrid a 10 km no pide media España', Zonas.cerca(40.4168, -3.7038, 10).length <= 3, Zonas.cerca(40.4168, -3.7038, 10).join(','));
ok('En alta mar pide una sola', Zonas.cerca(38, -20, 10).length === 1);
let faltan = 0, n = 0, max = 0;
for (let i = 0; i < est.length; i += 23) for (const km of [3, 10, 50, 100]) {
  const o = est[i], z = new Set(Zonas.cerca(o.lat, o.lon, km)); n++; max = Math.max(max, z.size);
  if (est.some(e => !z.has(e.id) && hav(o.lat, o.lon, e.lat, e.lon) <= km)) faltan++;
}
ok(`En ${n} búsquedas reales no falta ninguna estación`, faltan === 0, `faltan ${faltan}; máximo ${max} provincias`);
if (mal) process.exit(1);
