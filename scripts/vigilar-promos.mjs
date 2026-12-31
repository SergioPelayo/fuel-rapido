#!/usr/bin/env node
/* Falla si alguna rebaja está a punto de caducar, ha caducado sin que nadie la
   revise, o si la revisión general se ha quedado vieja.
   Uso: node scripts/vigilar-promos.mjs [AAAA-MM-DD]     FUEL_DIAS=3 (margen) */
import fs from 'node:fs';
const j = JSON.parse(fs.readFileSync(new URL('../promociones.json', import.meta.url), 'utf8'));
const hoy = process.argv[2] || new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const margen = Number(process.env.FUEL_DIAS || 3);
const dias = d => Math.round((Date.parse(d) - Date.parse(hoy)) / 86400000);
const es = d => d.split('-').reverse().join('/');
const avisos = [];
for (const p of j.programas) {
  const n = p.caduca ? dias(p.caduca) : null;
  if (n === null) continue;
  console.log(`${p.nombre}: campaña hasta el ${es(p.caduca)} (${n} días)`);
  if (n < 0) avisos.push(`${p.nombre}: su campaña acabó el ${es(p.caduca)} y nadie la ha revisado. ` +
    (p.base ? 'La app muestra las cifras de siempre.' : 'La app NO muestra sus cifras.'));
  else if (n <= margen) avisos.push(`${p.nombre}: su campaña acaba el ${es(p.caduca)}. Mirar si la prorrogan.`);
}
const f = j.rebaja_fiscal;
if (f && f.hasta) {
  const n = dias(f.hasta);
  console.log(`Rebaja fiscal: hasta el ${es(f.hasta)} (${n} días)`);
  if (n < 0) avisos.push(`Rebaja fiscal: acabó el ${es(f.hasta)} y nadie la ha revisado. La app ya no la menciona.`);
  else if (n <= margen) avisos.push(`Rebaja fiscal: acaba el ${es(f.hasta)}. Mirar si la prorrogan.`);
}
const edad = -dias(j._revision.ultima), tope = 2 * j._revision.cadencia_dias;
if (edad > tope) avisos.push(`Hace ${edad} días que no se revisan las rebajas. La revisión automática no está funcionando.`);
avisos.forEach(a => console.log('::error::' + a));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, avisos.length ? avisos.map(a => '- ' + a).join('\n') + '\n' : 'Rebajas al día.\n');
if (avisos.length) process.exit(1);
console.log('✔ Rebajas al día');
