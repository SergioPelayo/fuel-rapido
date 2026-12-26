#!/usr/bin/env python3
"""Ranking semanal del Campo de Gibraltar: texto e imagen (HTML) para redes.
Sólo nombra a las baratas. Uso: python3 scripts/ranking-comarca.py CARPETA_SALIDA"""
import csv, sys, json, base64, html, datetime as D, pathlib
R = pathlib.Path(__file__).resolve().parent.parent
OUT = pathlib.Path(sys.argv[1]); OUT.mkdir(parents=True, exist_ok=True)
MUN = {'Algeciras':'Algeciras','Barrios (Los)':'Los Barrios','Línea de la Concepción (La)':'La Línea','San Roque':'San Roque',
       'Tarifa':'Tarifa','Castellar de la Frontera':'Castellar','Jimena de la Frontera':'Jimena','San Martín del Tesorillo':'San Martín del Tesorillo'}
# Estaciones de aquí: rótulo propio, sin gran cadena detrás (revisado a mano el 26/12/2026)
LOCALES = {'13076':'BFuel Algeciras','14677':'BFuel Campamento','14867':'La Calle del Motor','13661':'Gafisur Palmones','5608':'E.S. Campo de Gibraltar',
  '9884':'Coloso','9407':'Codes','12915':'Torreguadiaro','12956':'WindFuel','13009':'Tarifuel','13932':'Tarifa Oil','11637':'La Almoraima',
  '14264':'Jimenoil','13722':'Tahivilla','12258':'El Fresno'}
P = {r['id']: r for r in csv.DictReader(open(R/'data/prices.csv'))}
Z = [r for r in csv.DictReader(open(R/'data/stations.csv', encoding='utf8')) if r['provincia'] == 'CÁDIZ' and r['municipio'] in MUN]
cap = D.datetime.fromisoformat(json.load(open(R/'data/meta.json'))['capturado'].replace('Z', '+00:00'))
if (D.datetime.now(D.timezone.utc) - cap).total_seconds() > 6*3600: sys.exit('Datos de hace más de 6 horas: no se publica')
from zoneinfo import ZoneInfo
cap = cap.astimezone(ZoneInfo('Europe/Madrid')); eur = lambda x, n=3: f'{x:.{n}f}'.replace('.', ',')
def nombre(r): t = r['rotulo'].strip(); return LOCALES.get(r['id'], t if len(t) <= 3 else t.title())
def niveles(ids, f, n):
    g = {}
    for r in Z:
        v = P.get(r['id'], {}).get(f)
        if v and (ids is None or r['id'] in ids): g.setdefault(float(v), []).append(r)
    return sorted(g.items())[:n], (max(g)-min(g))
def quien(rs):
    m = {}
    for r in rs: m.setdefault(nombre(r), set()).add(MUN[r['municipio']])
    y = lambda l: ', '.join(l[:-1]) + ' y ' + l[-1] if len(l) > 1 else l[0]
    return ' · '.join(f'{k} ({y(sorted(v))})' if k not in LOCALES.values() or not any(x in k for x in v) else k for k, v in sorted(m.items()))
F = (('g95e5', 'Gasolina 95'), ('gA', 'Gasóleo'))
dif = int(niveles(None, 'g95e5', 1)[1]*50)
txt = [f'Llenar el depósito en el Campo de Gibraltar puede costarte {dif} € más según dónde pares.', '',
       f'He mirado las {len(Z)} gasolineras de la comarca. {'Esta mañana' if cap.hour < 13 else 'Hoy'}, las más baratas:', '']
for f, l in F: (p, rs), = niveles(None, f, 1)[0]; txt.append(f'{l}, a {eur(p)} €: {quien(rs)}')
txt += ['', 'Y entre las de aquí, las que no son de una gran cadena:', '']
for f, l in F: (p, rs), = niveles(LOCALES, f, 1)[0]; txt.append(f'{l}, a {eur(p)} €: {quien(rs)}')
txt += ['', 'Lo miro con Fuel Rápido, una app gratis que he hecho yo. Sin registro y sin anuncios:', 'https://fuelrapido.pelayoingenieriadigital.es', '',
        '¿Llevas una gasolinera? Busca la tuya en la app, pulsa «¿Es tu gasolinera?» y te mando gratis un informe de cómo se mueven los precios a tu alrededor.']
(OUT/'texto.txt').write_text('\n'.join(txt), encoding='utf8')
def bloque(ids, n):
    return ''.join(f'<div class=c><h3>{l}</h3>' + ''.join(f'<div class="f{" u" if i==0 else ""}"><b>{eur(p)}</b><span>{html.escape(quien(rs))}</span></div>' for i, (p, rs) in enumerate(niveles(ids, f, n)[0])) + '</div>' for f, l in F)
b64 = lambda f: base64.b64encode((R/f).read_bytes()).decode()
MES = 'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split()
(OUT/'imagen.html').write_text(f'''<!doctype html><meta charset=utf-8><style>*{{box-sizing:border-box;margin:0}}body{{width:1080px;height:1350px;background:#0b0f14;color:#eef3f8;font-family:Inter,"Liberation Sans",Arial,sans-serif;padding:46px 56px 34px;display:flex;flex-direction:column}}
.t{{display:flex;align-items:center;gap:20px;font-size:32px;font-weight:700}}.t img{{height:62px}}h1{{font-size:66px;line-height:1.06;margin:22px 0 8px;letter-spacing:-1px}}.s{{font-size:29px;color:#a9b8c8}}
h2{{font-size:33px;margin:26px 0 12px;color:#3fdc7f}}.g{{display:grid;grid-template-columns:1fr 1fr;gap:22px}}.c{{background:#141c26;border-radius:22px;padding:22px 26px}}h3{{font-size:27px;color:#a9b8c8;margin-bottom:8px}}
.f{{padding:11px 0;border-top:1px solid #263240}}.f:first-of-type{{border:0}}.f b{{display:block;font-size:38px}}.f.u b{{font-size:58px;color:#3fdc7f;line-height:1.1}}.f span{{font-size:23px;line-height:1.3;color:#d5dee8}}
.p{{margin-top:auto;display:flex;align-items:center;justify-content:space-between;background:#fff;color:#1b2733;border-radius:22px;padding:18px 28px;font-size:25px;line-height:1.35}}.p img{{height:74px}}.n{{font-size:18px;color:#8493a3;margin-top:14px}}</style>
<div class=t><img src="data:image/svg+xml;base64,{b64('assets/icono.svg')}">Fuel Rápido</div><h1>Las más baratas del<br>Campo de Gibraltar</h1><div class=s>{cap.day} de {MES[cap.month-1]} · {len(Z)} gasolineras comparadas · €/litro</div>
<h2>De toda la comarca</h2><div class=g>{bloque(None,2)}</div><h2>Las de aquí, sin gran cadena</h2><div class=g>{bloque(LOCALES,2)}</div>
<div class=p><div><b>fuelrapido.pelayoingenieriadigital.es</b><br>Gratis, sin registro y sin anuncios</div><img src="data:image/svg+xml;base64,{b64('assets/logo-pid.svg')}"></div>
<div class=n>Precios comunicados al Ministerio para la Transición Ecológica, consultados a las {cap:%H:%M}. Confirma en el surtidor.</div>''', encoding='utf8')
print((OUT/'texto.txt').read_text(encoding='utf8'))
