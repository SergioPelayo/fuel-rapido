#!/usr/bin/env node
/* Convierte stations.csv + prices.csv de una captura ya guardada al formato del
   Ministerio, para poder repetirla con snapshot.mjs. Lo usa rellenar.sh.
   Uso: node scripts/foto-a-json.mjs stations.csv prices.csv salida.json */
import fs from 'node:fs';
const [, , fEst, fPre, salida] = process.argv;
const leer = f => { const [h, ...r] = fs.readFileSync(f, 'utf8').trim().split(/\r?\n/).map(l =>
  [...l.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(m => m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]));
  return r.map(c => Object.fromEntries(h.map((k, i) => [k, c[i] ?? '']))); };
const src = fs.readFileSync(new URL('./snapshot.mjs', import.meta.url), 'utf8');
const FUELS = [...src.matchAll(/^\s*\['(\w+)',\s*'(Precio [^']+)'\]/gm)].map(m => [m[1], m[2]]);
const precios = new Map(leer(fPre).map(p => [p.id, p]));
const ListaEESSPrecio = leer(fEst).map(s => ({
  IDEESS: s.id, 'Rótulo': s.rotulo, 'Dirección': s.direccion, Municipio: s.municipio, Provincia: s.provincia,
  Latitud: s.lat, 'Longitud (WGS84)': s.lon, Horario: s.horario, 'Tipo Venta': s.venta,
  ...Object.fromEntries(FUELS.map(([id, k]) => [k, precios.get(s.id)?.[id] ?? '']))
}));
fs.writeFileSync(salida, JSON.stringify({ Fecha: '', ResultadoConsulta: 'OK', ListaEESSPrecio }));
