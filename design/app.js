/* Prototipo: datos de ejemplo en memoria, sin red y sin sesión real. */
{
const M = window.Motion;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const nf = new Intl.NumberFormat('es');
const NOW = new Date('2026-12-21T16:47:00');
const day = (iso) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
const fmt = (iso, o = { day: 'numeric', month: 'short', year: 'numeric' }) => new Intl.DateTimeFormat('es', o).format(day(iso));
const addDays = (n, from = NOW) => { const d = new Date(from); d.setDate(d.getDate() + n); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); };
const daysTo = (iso) => Math.round((day(iso) - day(addDays(0))) / 864e5);
const pl = (n, one, many) => `${nf.format(n)}\u00a0${n === 1 ? one : many}`;
const icon = (n) => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;

const SEV = ['critical', 'high', 'medium', 'low', 'info'];
const NAME = { critical: ['crítico', 'críticos'], high: ['alto', 'altos'], medium: ['medio', 'medios'], low: ['bajo', 'bajos'], info: ['informativo', 'informativos'] };
const TARGET = { critical: 7, high: 30, medium: 90, low: 180 };
const TOOL = { trivy: 'Trivy', checkov: 'Checkov' };
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const mark = (s) => `<svg class="sg" data-s="${s}" aria-hidden="true"><use href="#s-${s}"/></svg>`;
const sev = (s) => `<span class="sev">${mark(s)}${cap(NAME[s][0])}</span>`;

const F = window.FINDINGS;
// Quita el nombre del paquete repetido al inicio del título.
for (const f of F) if (f.pkg) { const t = f.t.replace(new RegExp(`^(nodejs-|python-)?${f.pkg.replace(/[^\w-]/g, '')}:\\s+`, 'i'), ''); f.t = t[0].toUpperCase() + t.slice(1); }
const active = F.filter((f) => !f.exc);
const count = (list) => Object.fromEntries(SEV.map((s) => [s, list.filter((f) => f.s === s).length]));
const sum = (c) => SEV.reduce((n, s) => n + c[s], 0);
const blocks = (s, th = 'high') => th !== 'none' && SEV.indexOf(s) <= SEV.indexOf(th);
const blocking = (c, th = 'high') => SEV.reduce((n, s) => n + (blocks(s, th) ? c[s] : 0), 0);

const PIPES = [
  ['payments-api', 'main', '20261221.4', '2026-12-21T16:12:00', 'Trivy, Opengrep, Gitleaks'],
  ['web-frontend', 'main', '20261221.9', '2026-12-21T15:38:00', 'Trivy, Opengrep, Gitleaks'],
  ['infra-terraform', 'main', '20261221.2', '2026-12-21T11:05:00', 'Checkov, Gitleaks'],
  ['base-image', 'release/4', '20261220.1', '2026-12-20T18:20:00', 'Trivy, Checkov'],
  ['network-module', 'main', '20261219.3', '2026-12-19T09:51:00', 'Checkov'],
  ['docs-site', 'main', '20261218.1', '2026-12-18T14:26:00', 'Trivy, Gitleaks'],
].map(([name, branch, build, at, tools]) => { const c = count(active.filter((f) => f.p === name)); return { name, branch, build, at, tools, c, block: blocking(c), total: sum(c) }; });
const stopped = PIPES.filter((p) => p.block);

const EXC = [
  { id: 'EXC-2026-0014', f: active.find((f) => f.s === 'high' && f.p === 'web-frontend' && f.pkg === 'path-to-regexp').id, type: 'remediation-pending', by: 'Mateo Ruiz', at: '2026-12-21', until: addDays(28), status: 'review', reason: 'La versión corregida cambia la forma de declarar rutas. La migración está en el sprint que cierra el 16 de enero.', control: 'Límite de 60 peticiones por minuto y tiempo máximo de 2 s en el balanceador.', steps: [['Solicitada', 'Mateo Ruiz', '2026-12-21', 'done'], ['Aprobador de seguridad', 'Te toca a ti', null, 'now'], ['Dueño del riesgo', 'Laura Peña', null, '']] },
  { id: 'EXC-2026-0013', f: active.find((f) => f.s === 'medium' && f.pkg === 'urllib3').id, type: 'risk-acceptance', by: 'Ana Rojas', at: '2026-12-19', until: addDays(120), status: 'review', own: true, reason: 'El servicio solo llama a dos direcciones internas y no sigue redirecciones.', control: 'Regla de salida que solo permite esas dos direcciones.', steps: [['Solicitada', 'Ana Rojas (tú)', '2026-12-19', 'done'], ['Aprobador de seguridad', 'Pendiente de otra persona', null, 'now']] },
  { id: 'EXC-2026-0011', f: active.find((f) => f.s === 'critical' && f.pkg === 'PyYAML').id, type: 'remediation-pending', by: 'Sofía Mora', at: '2026-12-17', until: addDays(9), status: 'second', reason: 'La actualización pasa las pruebas; falta la ventana de despliegue del 28 de diciembre.', control: 'El archivo YAML viene firmado del repositorio y no lo envían usuarios.', steps: [['Solicitada', 'Sofía Mora', '2026-12-17', 'done'], ['Aprobador de seguridad', 'Ana Rojas (tú)', '2026-12-18', 'done'], ['Dueño del riesgo', 'Laura Peña', null, 'now']] },
  { id: 'EXC-2026-0001', f: F.find((f) => f.exc).id, type: 'risk-acceptance', by: 'Diego Cano', at: '2026-12-01', until: '2027-02-28', status: 'active', reason: 'Servidor de salto: solo se llega por SSH desde la VPN corporativa.', control: 'VPN con segundo factor y registro de sesiones.', steps: [['Solicitada', 'Diego Cano', '2026-12-01', 'done'], ['Aprobador de seguridad', 'Ana Rojas (tú)', '2026-12-02', 'done'], ['Dueño del riesgo', 'Laura Peña', '2026-12-02', 'done']] },
];
const TYPE = { 'false-positive': 'Falso positivo', 'remediation-pending': 'Corrección pendiente', 'risk-acceptance': 'Aceptación del riesgo' };
const MAXD = { 'false-positive': { critical: 365, high: 365, medium: 365, low: 365, info: 365 }, 'remediation-pending': { critical: 14, high: 30, medium: 90, low: 180, info: 180 }, 'risk-acceptance': { critical: 30, high: 90, medium: 180, low: 365, info: 365 } };
const XST = { review: ['wait', 'clock', 'En revisión'], second: ['wait', 'clock', 'Falta el dueño del riesgo'], active: ['ok', 'check', 'Activa'], rejected: ['fail', 'x', 'Rechazada'] };
const AUDIT = [
  ['2026-12-21T16:31:00', 'Mateo Ruiz', 'Solicitó una excepción', 'EXC-2026-0014'],
  ['2026-12-21T16:12:00', 'Pipeline payments-api', 'Envió un reporte', '20261221.4'],
  ['2026-12-19T10:04:00', 'Ana Rojas', 'Solicitó una excepción', 'EXC-2026-0013'],
  ['2026-12-18T09:22:00', 'Ana Rojas', 'Aprobó como seguridad', 'EXC-2026-0011'],
  ['2026-12-17T17:45:00', 'Sofía Mora', 'Solicitó una excepción', 'EXC-2026-0011'],
  ['2026-12-02T12:10:00', 'Laura Peña', 'Aprobó como dueña del riesgo', 'EXC-2026-0001'],
];
const find = (id) => F.find((f) => f.id === id);
// La versión corregida más cercana por encima de la instalada: nunca proponer bajar de versión.
const cmp = (a, b) => { const x = a.split('.'), y = b.split('.'); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (parseInt(x[i], 10) || 0) - (parseInt(y[i], 10) || 0); if (d) return d; } return 0; };
const fixes = (f) => (f.fix || '').split(',').map((s) => s.trim()).filter((v) => v && cmp(v, f.v) > 0).sort(cmp);
const mine = () => EXC.filter((e) => e.status === 'review' && !e.own).length;

/* ---------- Piezas compartidas ---------- */
const st = (cls, ic, text) => `<span class="st ${cls}">${icon(ic)}${text}</span>`;
const gateState = (p) => p.block ? st('fail', 'stop', 'Detenido') : p.total ? st('warn', 'warn', 'Pasa con avisos') : st('ok', 'check', 'Pasa');

/* Cada corrección agrupa los hallazgos que cierra un mismo cambio. */
const keyOf = (f) => (f.pkg ? `${f.p}|${f.pkg}|${f.v}` : `${f.p}|${f.file}`);
const branch = (v) => v.split('.').slice(0, 2).join('.');
const closes = (v, f) => { const all = (f.fix || '').split(',').map((s) => s.trim()).filter(Boolean).sort(cmp); return all.length > 0 && (cmp(v, all.at(-1)) >= 0 || all.some((x) => branch(x) === branch(v) && cmp(v, x) >= 0)); };
const FIXES = (() => {
  const m = new Map();
  for (const f of active) { const k = keyOf(f); if (!m.has(k)) m.set(k, []); m.get(k).push(f); }
  return [...m].map(([key, list]) => {
    const f = list[0], all = [...new Set(list.flatMap(fixes))].sort(cmp), stable = all.filter((v) => /^[\d.]+$/.test(v)), cand = stable.length ? stable : all, to = f.pkg && (cand.find((v) => list.every((x) => closes(v, x))) || cand.at(-1));
    const left = to ? list.filter((x) => !closes(to, x)).length : 0;
    return { key, list, f, to, left, n: list.length, block: list.filter((x) => blocks(x.s)).length, title: f.pkg ? `Actualizar ${f.pkg}` : `Corregir ${f.file}`, sub: f.pkg ? (to ? `${f.v} a ${to}` : `${f.v}, sin versión corregida`) : pl(list.length, 'regla', 'reglas') };
  }).sort((x, y) => y.block - x.block || y.n - x.n);
})();
const fixOf = (f) => FIXES.find((x) => x.key === keyOf(f));
const chosen = new Set();
const gone = (f) => chosen.has(keyOf(f)) && !(fixOf(f).to && !closes(fixOf(f).to, f));
const bySev = (a, b) => SEV.indexOf(a.s) - SEV.indexOf(b.s) || keyOf(a).localeCompare(keyOf(b));
const status = (n, total) => n ? st('fail', 'stop', 'Detenido') : total ? st('warn', 'warn', 'Pasa con avisos') : st('ok', 'check', 'Pasa');

/* La compuerta: un carril por grupo, una celda por hallazgo, un poste para la política. */
function lanes(groups, { th = 'high', intro = false, plain = false, rows = 2, pick = false, me = '' } = {}) {
  const split = groups.map((g) => { const l = [...g.list].sort(bySev); return { ...g, a: l.filter((f) => blocks(f.s, th)), b: l.filter((f) => !blocks(f.s, th)) }; });
  const cols = (k) => Math.max(1, ...split.map((g) => Math.ceil(g[k].length / rows)));
  const A = cols('a'), B = cols('b');
  const cell = (f) => `<i data-s="${f.s}"${plain ? '' : ` data-id="${f.id}" data-k="${esc(keyOf(f))}"`}${f.id === me ? ' class="me"' : ''}></i>`;
  return `<div class="lanes${intro ? ' intro' : ''}${plain ? ' plain' : ''}${pick ? ' pick' : ''}" style="--A:${A};--B:${B};--R:${rows}">${split.map((g, i) => `<div class="lane${g.a.length ? '' : ' open'}" data-lane="${esc(g.id)}" style="--i:${i}">
    ${pick ? `<label class="lane-pick" data-k="${esc(g.id)}"><input type="checkbox" name="fix" value="${esc(g.id)}"><span><b>${esc(g.label)}</b><small>${esc(g.sub)}</small></span></label>` : plain ? '' : `<div class="lane-name">${g.href ? `<a href="${g.href}">${esc(g.label)}</a>` : `<b>${esc(g.label)}</b>`}<small>${esc(g.sub)}</small></div>`}
    <div class="track" aria-hidden="true"><div class="cells a">${g.a.map(cell).join('')}</div><span class="post"></span><div class="cells b">${g.b.map(cell).join('')}</div></div>
    ${plain || pick ? '' : `<div class="lane-st">${laneState(g, th)}</div>`}</div>`).join('')}</div>`;
}
function laneState(g, th = 'high') {
  const l = g.list.filter((f) => !gone(f)), n = l.filter((f) => blocks(f.s, th)).length, was = g.list.filter((f) => blocks(f.s, th)).length;
  return `${status(n, l.length)}<small>${n ? `por ${pl(n, 'hallazgo', 'hallazgos')}` : l.length ? pl(l.length, 'aviso', 'avisos') : 'sin hallazgos'}${n < was ? `, antes ${was}` : ''}</small>`;
}
const key = (c, text = '') => `<div class="keys">${SEV.filter((s) => c[s]).map((s) => `<a href="#hallazgos" data-sev="${s}">${mark(s)}${pl(c[s], ...NAME[s])}</a>`).join('')}${text}</div>`;
const pipeGroups = () => PIPES.map((p) => ({ id: p.name, label: p.name, sub: ago(p.at), href: `#pipeline-${p.name}`, list: active.filter((f) => f.p === p.name) }));
const ago = (iso) => { const h = Math.round((NOW - day(iso)) / 36e5), r = new Intl.RelativeTimeFormat('es', { numeric: 'auto' }); return h < 1 ? 'hace minutos' : h < 24 ? r.format(-h, 'hour') : r.format(-Math.round(h / 24), 'day'); };
const fileGroups = (list) => [...new Set(list.map((f) => f.file))].map((x) => ({ id: x, label: x.split('/').pop(), sub: x, list: list.filter((f) => f.file === x) }));

/* Plan: marcar correcciones y ver qué se abre, sin tocar nada. */
let planGroups = [], planAll = false;
function plan(scope = '') {
  const l = FIXES.filter((x) => !scope || x.f.p === scope), show = planAll ? l : l.slice(0, 5);
  return `<section class="plan" data-scope="${scope}" aria-labelledby="plan-h"><h2 id="plan-h">Qué abre la compuerta</h2><p class="muted">Marca una corrección y mira qué ${planGroups[0]?.href ? 'pipeline' : 'archivo'} deja de detener el build.</p>
    <ul${planAll ? ' class="all" tabindex="0" aria-label="Todas las correcciones"' : ''}>${show.map((x) => `<li data-k="${esc(x.key)}"><label><input type="checkbox" name="fix" value="${esc(x.key)}"${chosen.has(x.key) ? ' checked' : ''}><span><b>${esc(x.title)}</b><small>${esc(x.sub)}</small></span><span class="gain num"><b>${x.n - x.left}</b><small>${x.block ? `${x.block} ${x.block === 1 ? 'detiene' : 'detienen'}` : 'solo avisos'}</small></span></label></li>`).join('')}</ul>
    ${l.length > 5 ? `<button type="button" class="btn link" data-planall>${planAll ? 'Ver menos' : `Ver las ${l.length} correcciones`}</button>` : ''}
    <div class="plan-sum" role="status">${planSum()}</div></section>`;
}
function planSum() {
  const open = planGroups.filter((g) => { const b = (l) => l.some((f) => blocks(f.s)); return b(g.list) && !b(g.list.filter((f) => !gone(f))); });
  const n = planGroups.flatMap((g) => g.list).filter(gone).length;
  if (!chosen.size) return '<span class="muted">Nada marcado todavía.</span>';
  return `<p><b>${open.length ? planGroups.length > 1 ? `Se ${open.length === 1 ? 'abre' : 'abren'} ${open.map((g) => esc(g.label)).join(', ')}` : 'La compuerta se abre' : planGroups.length > 1 ? 'Aún no se abre ningún carril' : planGroups[0].list.some((f) => blocks(f.s)) ? 'La compuerta sigue cerrada' : 'La compuerta ya estaba abierta'}</b><br>${pl(n, 'hallazgo cerrado', 'hallazgos cerrados')} con ${pl(chosen.size, 'cambio', 'cambios')}.</p><button type="button" class="btn link" data-planclear>Desmarcar</button>`;
}
function paintPlan() {
  const closed = [];
  $$('#app .lanes .cells [data-k]').forEach((c) => { const g = gone(find(c.dataset.id)); if (g && !c.classList.contains('gone')) closed.push(c); c.style.transitionDelay = g ? `${Math.min(closed.length * 9, 300)}ms` : ''; c.classList.toggle('gone', g); });
  M.burst(closed);
  const swapState = (el, g) => { const was = $('.st', el)?.textContent, html = laneState(g); if (el.innerHTML === html) return; el.innerHTML = html; if ($('.st', el)?.textContent !== was) M.pop($('.st', el)); };
  $$('#app .lanes:not(.sim, .plain) .lane').forEach((l) => {
    const g = planGroups.find((x) => x.id === l.dataset.lane), stop = $$('.cells.a i', l), open = !stop.some((x) => !x.classList.contains('gone'));
    if (open && !l.classList.contains('open')) M.sweep(l); l.classList.toggle('open', open);
    if (g && $('.lane-st', l)) swapState($('.lane-st', l), g);
  });
  if ($('.plan-sum')) $('.plan-sum').innerHTML = planSum();
  if ($('.lane-now')) swapState($('.lane-now'), planGroups[0]);
  headline();
}
/* El titular responde al plan: el número rueda y el verbo pasa a condicional. */
function headline() {
  const n = $('#h-n'), v = $('#h-v'); if (!n) return;
  const left = (g) => g.list.filter((f) => !gone(f) && blocks(f.s)).length, build = base === 'build';
  const x = build ? planGroups.reduce((s, g) => s + left(g), 0) : planGroups.filter(left).length, one = x === 1, sim_ = chosen.size > 0;
  M.roll(n, x);
  v.textContent = build ? (sim_ ? `${one ? 'hallazgo detendría' : 'hallazgos detendrían'}` : `${one ? 'hallazgo detiene' : 'hallazgos detienen'}`) : `de ${PIPES.length} pipelines ${sim_ ? (one ? 'seguiría detenido' : 'seguirían detenidos') : one ? 'está detenido' : 'están detenidos'}`;
}
const single = (name) => {
  const p = PIPES.find((x) => x.name === name), list = active.filter((f) => f.p === name), one = { id: name, label: name, list };
  planGroups = [one];
  return `<div class="instrument one-pipe"><div><h2>Correcciones</h2><p class="muted">Marca las que harías y mira si se abre la compuerta.</p>${lanes(FIXES.filter((x) => x.f.p === name).map((x) => ({ id: x.key, label: x.title, sub: x.sub, list: x.list })), { intro: true, rows: 1, pick: true })}${key(p.c)}</div>
    <div class="verdict"><div class="lane-now">${laneState(one)}</div><div class="plan-sum" role="status">${planSum()}</div><h2>Últimos escaneos</h2>${history(p)}</div></div>`;
};
const instrument = (groups, scope = '') => { planGroups = groups; return `<div class="instrument"><div><div class="scale-h"><span>Detiene el build</span><button type="button" class="replay" data-replay>${icon('play')}Repetir entrada</button><span>Pasa con aviso</span></div>${lanes(groups, { intro: true })}${key(count(groups.flatMap((g) => g.list)), '<span class="muted">Cada celda es un hallazgo.</span>')}</div>${plan(scope)}</div>`; };

const mini = (p, max) => p.total ? `<span class="mini" role="img" aria-label="${p.block} detenidos, ${p.total - p.block} con aviso">${SEV.map((s) => (p.c[s] ? `<i data-s="${s}" style="width:${(p.c[s] / max) * 82}%"></i>` : '') + (s === 'high' ? '<b></b>' : '')).join('')}</span>` : '<span class="muted">Sin hallazgos</span>';

function pipeTable(host) {
  const max = Math.max(...PIPES.map((p) => p.total));
  return `<table class="stack"><thead><tr><th>Pipeline</th><th>Compuerta</th><th style="width:34%">Hallazgos</th><th class="r">Detienen</th><th class="r">Total</th><th>Último escaneo</th>${host ? '<th><span class="vh">Acciones</span></th>' : ''}</tr></thead><tbody>${PIPES.map((p) => `<tr>
    <td><a class="row" href="#pipeline-${p.name}">${p.name}</a><small>${p.branch}</small></td><td>${gateState(p)}</td><td data-l="Hallazgos">${mini(p, max)}</td>
    <td class="r num" data-l="Detienen">${p.block}</td><td class="r num" data-l="Total">${p.total}</td>
    <td data-l="Último escaneo">${fmt(p.at, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}<small>${p.build}</small></td>${host ? `<td><button class="btn sec sm" type="button" data-scan="${p.name}">Escanear ahora</button></td>` : ''}</tr>`).join('')}</tbody></table>`;
}

/* ---------- Tendencia: arriba lo que detiene, abajo lo que pasa ---------- */
const TREND = Array.from({ length: 30 }, (_, i) => {
  const c = count(active), k = 29 - i, w = (n) => Math.round(Math.sin(i * 1.7 + n) * 1.4);
  return { d: addDays(-k), c: k === 0 ? c : { critical: Math.max(1, c.critical + Math.round(k * 0.34) + w(1)), high: c.high + Math.round(k * 0.72) + w(2) * 2, medium: c.medium + Math.round(k * 0.3) + w(3), low: c.low - Math.round(k * 0.2) + w(4), info: 2 } };
});
let trendTable = false;
function trend() {
  return `<div class="legend">${SEV.slice(0, 4).map((s) => `<span class="sev">${mark(s)}${cap(NAME[s][1])}</span>`).join('')}</div>${trendTable
    ? `<div class="wrap"><table><thead><tr><th>Día</th>${SEV.map((s) => `<th class="r">${cap(NAME[s][1])}</th>`).join('')}</tr></thead><tbody>${[...TREND].reverse().map((t) => `<tr><td>${fmt(t.d)}</td>${SEV.map((s) => `<td class="r num">${t.c[s]}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
    : `<svg id="trend" role="img" aria-label="Hallazgos activos por día durante 30 días. Los que detienen un build pasaron de ${TREND[0].c.critical + TREND[0].c.high} a ${TREND[29].c.critical + TREND[29].c.high}."></svg>`}`;
}
function drawTrend() {
  const svg = $('#trend'); if (!svg) return;
  const W = svg.clientWidth, H = 280, L = 30, R = 6, T = 20, B = 26;
  const up = Math.max(...TREND.map((t) => t.c.critical + t.c.high)), dn = Math.max(...TREND.map((t) => t.c.medium + t.c.low));
  const k = (H - T - B) / (up + dn + 4), y0 = T + (up + 2) * k, step = (W - L - R) / 30, bw = Math.min(24, Math.max(4, step - (W < 500 ? 2 : 7)));
  let o = '';
  for (const v of [80, 40, -40, -80]) if (v <= up && -v <= dn) o += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y0 - v * k}" y2="${y0 - v * k}"/><text x="${L - 6}" y="${y0 - v * k + 4}" text-anchor="end">${Math.abs(v)}</text>`;
  const bar = (x, y, h, s, end) => { const r = Math.min(end ? 4 : 0, h, bw / 2); const p = end === 'up' ? `M${x} ${y + h}V${y + r}q0-${r} ${r}-${r}h${bw - 2 * r}q${r} 0 ${r} ${r}V${y + h}z` : end ? `M${x} ${y}h${bw}V${y + h - r}q0 ${r}-${r} ${r}h-${bw - 2 * r}q-${r} 0-${r}-${r}z` : `M${x} ${y}h${bw}v${h}h-${bw}z`; return `<path data-s="${s}" style="fill:var(--c)" d="${p}"/>`; };
  TREND.forEach((t, i) => {
    o += `<g class="day" data-i="${i}">`;
    const x = L + i * step + (step - bw) / 2, h = t.c.high * k, c = t.c.critical * k, m = t.c.medium * k, l = t.c.low * k;
    o += `<g class="bars" style="transform-origin:0 ${y0}px">${bar(x, y0 - 2 - h, h, 'high') + bar(x, y0 - 4 - h - c, c, 'critical', 'up') + bar(x, y0 + 2, m, 'medium') + bar(x, y0 + 4 + m, l, 'low', 'down')}</g>`;
    if (i % (W < 600 ? 9 : 5) === 0 && i < 27 || i === 29) o += `<text x="${i === 29 ? W - R : x + bw / 2}" y="${H - 4}" text-anchor="${i === 29 ? 'end' : 'middle'}">${i === 29 ? 'Hoy' : fmt(t.d, { day: 'numeric', month: 'short' })}</text>`;
    o += `<rect class="hit" x="${L + i * step}" y="${T - 8}" width="${step}" height="${H - T - B + 12}" data-tip="${esc(`${fmt(t.d, { weekday: 'long', day: 'numeric', month: 'long' })}|Detienen: ${t.c.critical + t.c.high}|${SEV.slice(0, 4).map((s) => `${cap(NAME[s][1])}: ${t.c[s]}`).join('|')}`)}"/></g>`;
  });
  svg.innerHTML = `${o}<line class="base" x1="${L}" x2="${W - R}" y1="${y0}" y2="${y0}"/>`;
}

/* ---------- Explorador de hallazgos ---------- */
const q0 = () => ({ text: '', sev: new Set(), pipe: '', tool: '', status: 'active', group: 'fix', n: 25 });
let q = q0();
function rows(scope) {
  const t = q.text.trim().toLowerCase();
  return F.filter((f) => (!scope || f.p === scope) && (q.status === 'all' || (q.status === 'active' ? !f.exc : f.exc)) && (!q.sev.size || q.sev.has(f.s)) && (!q.pipe || scope || f.p === q.pipe) && (!q.tool || f.tool === q.tool)
    && (!t || [f.t, f.rule, f.pkg, f.file].some((v) => v && v.toLowerCase().includes(t)))).sort((a, b) => SEV.indexOf(a.s) - SEV.indexOf(b.s) || (b.score || 0) - (a.score || 0));
}
const clean = () => !q.text && !q.sev.size && !q.pipe && !q.tool && q.status === 'active';
function explorer({ scope = '', pipe = true } = {}) {
  const sel = (id, label, opts, v) => `<label class="f">${label}<select id="${id}">${opts.map(([k, n]) => `<option value="${k}"${k === v ? ' selected' : ''}>${n}</option>`).join('')}</select></label>`;
  return `<div id="explorer" data-scope="${scope}" data-pipe="${pipe ? 1 : ''}"><div class="filters">
    <label class="f search">Buscar<input id="q-text" type="search" name="q" autocomplete="off" spellcheck="false" placeholder="CVE, paquete, regla o archivo…" value="${esc(q.text)}"></label>
    <fieldset class="togs"><legend class="vh">Severidad</legend>${SEV.slice(0, 4).map((s) => `<label class="tog"><input type="checkbox" name="sev" value="${s}"${q.sev.has(s) ? ' checked' : ''}><span>${mark(s)}${cap(NAME[s][0])}</span></label>`).join('')}</fieldset>
    ${pipe && !scope ? sel('q-pipe', 'Pipeline', [['', 'Todos'], ...PIPES.map((p) => [p.name, p.name])], q.pipe) : ''}
    ${sel('q-tool', 'Herramienta', [['', 'Todas'], ['trivy', 'Trivy'], ['checkov', 'Checkov']], q.tool)}
    ${sel('q-status', 'Estado', [['active', 'Activos'], ['excepted', 'Con excepción'], ['all', 'Todos']], q.status)}
    ${sel('q-group', 'Agrupar por', [['fix', 'Corrección'], ['none', 'Sin agrupar']], q.group)}
  </div><div id="results"></div></div>`;
}
let order = [];
function table(list, pipe, inGroup) {
  return `<table class="stack t-find"><thead><tr><th>Severidad</th><th>Hallazgo</th>${inGroup ? '' : '<th>Ubicación</th>'}${pipe && !inGroup ? '<th>Pipeline</th>' : ''}<th>Plazo</th></tr></thead><tbody>${list.map((f) => `<tr class="${f.exc ? 'supp' : ''}"><td>${sev(f.s)}</td><td><a class="row" href="#hallazgo-${f.id}">${esc(f.t)}</a><small>${f.pkg && !inGroup ? `${esc(f.pkg)} ${esc(f.v)}, ` : ''}<span translate="no">${esc(f.rule)}</span>${inGroup && !f.pkg ? `, línea ${f.line}` : ''}</small></td>${inGroup ? '' : `<td data-l="Ubicación"><code>${esc(f.file)}:${f.line}</code></td>`}${pipe && !inGroup ? `<td data-l="Pipeline">${f.p}</td>` : ''}<td data-l="Plazo">${due(f)}</td></tr>`).join('')}</tbody></table>`;
}
function results() {
  const box = $('#explorer'); if (!box) return;
  const list = rows(box.dataset.scope), pipe = box.dataset.pipe && !box.dataset.scope, n = list.filter((f) => !f.exc && blocks(f.s)).length;
  const info = `<div class="count"><p role="status">${pl(list.length, 'hallazgo', 'hallazgos')}${n ? `, ${n} ${n === 1 ? 'detiene' : 'detienen'} un build` : ''}</p>${clean() ? '' : '<button type="button" class="btn link" data-clear>Quitar filtros</button>'}</div>`;
  let body;
  if (!list.length) body = `<div class="state">${icon('find')}<h3>Ningún hallazgo coincide</h3><p>Prueba con otra búsqueda o quita los filtros para ver los ${active.length} hallazgos activos.</p><button type="button" class="btn sec sm" data-clear>Quitar filtros</button></div>`;
  else if (q.group === 'fix') {
    const m = new Map(); for (const f of list) { const k = keyOf(f); if (!m.has(k)) m.set(k, []); m.get(k).push(f); }
    const gs = [...m].map(([k, l]) => ({ l, x: FIXES.find((y) => y.key === k), b: l.filter((f) => !f.exc && blocks(f.s)).length })).sort((a, b) => b.b - a.b || b.l.length - a.l.length);
    order = gs.flatMap((g) => g.l);
    body = `<div class="groups">${gs.map((g, i) => { const f = g.l[0], c = count(g.l); return `<details${i === 0 || gs.length < 3 ? ' open' : ''}><summary><svg class="i chev" aria-hidden="true"><use href="#i-chev"/></svg><span class="g-t"><b>${esc(g.x ? g.x.title : `Corregir ${f.file}`)}</b><small>${esc(g.x ? g.x.sub : pl(g.l.length, 'regla', 'reglas'))}${pipe ? `, ${f.p}` : ''}</small></span><span class="g-c">${SEV.filter((s) => c[s]).map((s) => `<span class="sev num">${mark(s)}${c[s]}<span class="vh"> ${NAME[s][c[s] === 1 ? 0 : 1]}</span></span>`).join('')}</span><span class="g-b">${g.b ? st('fail', 'stop', `Detiene ${g.b}`) : `<span class="muted">Solo avisos</span>`}</span></summary>${table(g.l, pipe, true)}</details>`; }).join('')}</div>`;
  } else {
    order = list; const show = list.slice(0, q.n);
    body = table(show, pipe) + (list.length > show.length ? `<div class="more"><button type="button" class="btn sec" data-more>Mostrar ${Math.min(25, list.length - show.length)} más</button></div>` : '');
  }
  $('#results').innerHTML = info + body;
}
function due(f) {
  if (f.exc) return `<span class="muted">Excepción hasta ${fmt(EXC.find((e) => e.id === f.exc).until)}</span>`;
  if (!TARGET[f.s]) return '<span class="muted">Sin plazo</span>';
  const left = daysTo(addDays(TARGET[f.s], day(f.first)));
  return left < 0 ? `<span class="st fail">Vencido hace ${pl(-left, 'día', 'días')}</span>` : left === 0 ? '<span class="st warn">Vence hoy</span>' : `Quedan ${pl(left, 'día', 'días')}`;
}

/* ---------- Páginas ---------- */
const top_ = (cur) => `<header class="top"><a class="brand" href="#inicio" translate="no"><svg aria-hidden="true"><use href="#logo"/></svg>ShiftGuard</a>
  <nav class="menu" aria-label="Principal">${[['inicio', 'home', 'Resumen'], ['pipelines', 'pipe', 'Pipelines'], ['hallazgos', 'find', 'Hallazgos'], ['excepciones', 'exc', 'Excepciones'], ['auditoria', 'log', 'Auditoría']].map(([h, i, t]) => `<a href="#${h}"${h === cur ? ' aria-current="page"' : ''}>${icon(i)}${t}${h === 'excepciones' && mine() ? `<b>${mine()}<span class="vh"> por revisar</span></b>` : ''}</a>`).join('')}</nav>
  <button type="button" class="ask" data-cmd aria-label="Buscar en ShiftGuard">${icon('find')}<span>Buscar</span><kbd>${/Mac|iPhone/.test(navigator.platform) ? '⌘' : 'Ctrl'} K</kbd></button>
  <p class="who">Ana Rojas<span>Aprobadora de seguridad</span></p></header>`;
const page = (cur, lead, body) => `<div class="band">${top_(cur)}<div class="lead">${lead}</div></div><main id="main" tabindex="-1">${body}</main>`;
const secH = (h, p = '', extra = '') => `<div class="sec-h"><h2>${h}</h2>${extra || (p ? `<p>${p}</p>` : '')}</div>`;

const MTTR = [['critical', 5, 6], ['high', 22, 18], ['medium', 104, 11], ['low', 71, 4]];

const LOGIN = [[5, 18, 22, 6, 0], [1, 9, 12, 8, 2], [0, 5, 16, 10, 0], [0, 0, 9, 14, 3]].map((c, g) => ({ id: `l${g}`, label: '', sub: '', list: c.flatMap((n, s) => Array.from({ length: n }, (_, i) => ({ id: `${g}${s}${i}`, s: SEV[s], p: '', file: '' }))) }));
const VIEWS = {
  inicio: () => page('inicio', `<h1><span id="h-n" class="roll">${stopped.length}</span> <span id="h-v">de ${PIPES.length} pipelines están detenidos</span> en la compuerta</h1>${instrument(pipeGroups())}`,
    `<div class="two"><section class="trend">${secH('30 días a cada lado de la compuerta', '', `<button type="button" class="btn link" data-trend>${trendTable ? 'Ver como gráfica' : 'Ver como tabla'}</button>`)}<p class="muted" style="margin:-8px 0 14px">Arriba de la línea, lo que detiene un build. Abajo, lo que pasa con aviso.</p>${trend()}</section>
    <section>${secH('Tiempo de corrección')}<p class="muted" style="margin:-6px 0 20px">Media de 30 días. La marca es el objetivo.</p><div class="sla">${MTTR.map(([s, d, n]) => { const late = d > TARGET[s]; return `<div class="sla-row" data-tip="${esc(`${cap(NAME[s][1])}|Media: ${d} días|Objetivo: ${TARGET[s]} días|Corregidos: ${n}`)}"><div class="sla-top">${sev(s)}<span class="num">${late ? `<span class="st fail">${icon('warn')}${pl(d, 'día', 'días')}</span>` : `<b>${pl(d, 'día', 'días')}</b>`} <span class="muted">de ${TARGET[s]}</span></span></div><div class="sla-bar${late ? ' late' : ''}"><span style="width:${Math.min(100, (d / TARGET[s]) * 66.66)}%"></span></div></div>`; }).join('')}</div></section></div>
    <section>${secH('Vencidos y por vencer', '', '<a href="#hallazgos">Ver todos los hallazgos</a>')}${(() => { const l = active.filter((f) => TARGET[f.s]).map((f) => ({ f, d: daysTo(addDays(TARGET[f.s], day(f.first))) })).sort((a, b) => a.d - b.d).slice(0, 6).map((x) => x.f); order = l; return table(l, true); })()}</section>`),
  pipelines: () => page('pipelines', `<div class="lead-row"><h1>Pipelines</h1><p>${stopped.length} detenidos, ${PIPES.length - stopped.length} pasan. Para lanzar un escaneo, usa el hub de Azure DevOps.</p></div>`, `<section>${pipeTable()}</section>`),
  hallazgos: () => page('hallazgos', `<div class="lead-row"><h1>Hallazgos</h1><p>Agrupados por el cambio que los cierra. Primero, los que más builds desbloquean.</p></div>`, `<section>${explorer()}</section>`),
  excepciones: () => page('excepciones', `<div class="lead-row"><h1>${mine() ? `${mine() === 1 ? 'Una excepción espera' : `${mine()} excepciones esperan`} tu decisión` : 'No tienes excepciones por revisar'}</h1><p>Una excepción acepta un riesgo por un tiempo limitado. Al vencer, el hallazgo vuelve a detener el build.</p></div>`,
    `<section><table class="stack"><thead><tr><th>Excepción</th><th>Hallazgo</th><th>Severidad</th><th>Estado</th><th>Vence</th></tr></thead><tbody>${EXC.map((e) => { const f = find(e.f), [c, i, t] = XST[e.status]; return `<tr><td><a class="row" href="#excepcion-${e.id}">${e.id}</a><small>${esc(e.by)}</small></td><td>${esc(f.t)}<small>${f.p}, ${TYPE[e.type].toLowerCase()}</small></td><td>${sev(f.s)}</td><td>${st(c, i, t)}</td><td data-l="Vence">${fmt(e.until)}<small>${e.status === 'active' ? `quedan ${pl(daysTo(e.until), 'día', 'días')}` : 'fecha pedida'}</small></td></tr>`; }).join('')}</tbody></table></section>`),
  auditoria: () => page('auditoria', `<div class="lead-row"><h1>Auditoría</h1><p>Quién hizo qué y cuándo. Los registros se guardan en un almacén que no permite borrarlos ni cambiarlos.</p></div>`,
    `<section><table class="stack"><thead><tr><th>Fecha</th><th>Quién</th><th>Qué hizo</th><th>Sobre</th></tr></thead><tbody>${AUDIT.map((a) => `<tr><td class="num">${fmt(a[0], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</td><td data-l="Quién">${esc(a[1])}</td><td data-l="Qué hizo">${esc(a[2])}</td><td data-l="Sobre">${a[3].startsWith('EXC') ? `<a href="#excepcion-${a[3]}">${a[3]}</a>` : a[3]}</td></tr>`).join('')}</tbody></table></section>`),
  // Página pública: el dibujo es fijo y no revela cuántos hallazgos hay.
  entrar: (failed) => `<div class="band login"><header class="top"><span class="brand" translate="no"><svg aria-hidden="true"><use href="#logo"/></svg>ShiftGuard</span></header><main class="login-in" id="main" tabindex="-1" style="display:grid;padding:32px 0;gap:22px">
    <h1>Lo que no debe llegar a producción se queda aquí</h1>${failed ? `<p class="login-err" role="alert">${icon('warn')}No se completó el inicio de sesión. Inténtalo otra vez; si se repite, pide a tu administrador que revise tu cuenta.</p>` : ''}
    <p>Consulta los hallazgos de seguridad de tus pipelines de Azure DevOps y decide qué se corrige primero.</p><a class="btn" href="#inicio">Iniciar sesión</a><p style="font-size:15px">Necesitas tu contraseña y el código de tu app de verificación. Las cuentas las crea tu administrador.</p></main><div class="stage">${lanes(LOGIN, { plain: true })}<button type="button" class="replay" data-pause aria-pressed="false">${icon('pause')}<span>Pausar animación</span></button></div></div>`,
  build: () => host(['Proyecto', 'Pipelines', 'shiftguard-demo', '20261221.1'], ['Resumen', 'Pruebas', 'ShiftGuard'], `<section><div class="sec-h"><h1><span id="h-n" class="roll">${blocking(count(active))}</span> <span id="h-v">hallazgos detienen</span> este build</h1><a class="btn sec sm" href="#hallazgos">Abrir en el portal ${icon('link')}</a></div>
    <p class="scan"><span>Política <b>alta o superior</b></span><span>Trivy 0.77.0 <b>16 s</b></span><span>Checkov 3.4.5 <b>12 s</b></span><span>Con excepción <b>1</b></span></p>${instrument(fileGroups(active))}</section><section>${secH('Hallazgos de este build')}${explorer({ pipe: false })}</section>`),
  hub: () => host(['Proyecto', 'Pipelines', 'ShiftGuard'], null, `<section><h1>${stopped.length} de ${PIPES.length} pipelines detenidos</h1><p class="muted">Último build de cada pipeline de este proyecto.</p><div class="wrap" style="margin-top:16px">${pipeTable(true)}</div></section>
    <section>${secH('Simulador de política', 'Mueve la compuerta y mira qué cambiaría antes de editar shiftguard.yml.')}<fieldset class="togs"><legend class="vh">Detener el build desde</legend>${[['critical', 'Solo críticos'], ['high', 'Altos o más (actual)'], ['medium', 'Medios o más'], ['low', 'Bajos o más'], ['none', 'No detener']].map(([v, t]) => `<label class="tog"><input type="radio" name="sim" value="${v}"${v === sim ? ' checked' : ''}><span>${t}</span></label>`).join('')}</fieldset><div id="sim">${simView()}</div></section>
    <div class="two"><section>${secH('Versiones de los escáneres')}<table><thead><tr><th>Escáner</th><th>En uso</th><th>Aprobada</th><th>Estado</th></tr></thead><tbody>${[['Trivy', '0.77.0', '0.77.0'], ['Checkov', '3.4.5', '3.4.5'], ['Gitleaks', '8.29.0', '8.30.1'], ['Opengrep', '2.2.0', '2.2.0']].map(([n, a, b]) => `<tr><td>${n}</td><td class="num">${a}</td><td class="num">${b}</td><td>${a === b ? st('ok', 'check', 'Al día') : st('warn', 'warn', 'Actualizar')}</td></tr>`).join('')}</tbody></table></section>
    <section>${secH('Para aprender esta semana')}<ol class="fix">${[['CWE-89', 'Inyección SQL', 6], ['CWE-1321', 'Contaminación de prototipos', 5], ['CWE-1333', 'Expresiones regulares costosas', 4]].map(([c, t, n]) => `<li><a href="https://cwe.mitre.org/data/definitions/${c.slice(4)}.html" target="_blank" rel="noopener noreferrer">${t}</a><span class="n">${n}<small>hallazgos</small></span><span class="muted">${c}</span></li>`).join('')}</ol></section></div>`),
  estados: () => `<main id="main" tabindex="-1"><div><h1>Estados</h1><p class="muted" style="margin-top:10px;max-width:60ch">Cada pantalla dice qué pasó y qué hacer. Ninguna queda en blanco.</p></div><div class="states">${[
    ['Cargando', '<div class="state" style="justify-items:stretch" aria-busy="true"><span class="vh">Cargando hallazgos…</span><span class="sk" style="width:45%;height:24px"></span><span class="sk"></span><span class="sk" style="width:88%"></span><span class="sk" style="width:94%"></span><span class="sk" style="width:70%"></span></div>'],
    ['Primera vez, sin reportes', `<div class="state">${icon('pipe')}<h2>Aún no llega ningún reporte</h2><p>Añade la tarea ShiftGuard a un pipeline y activa el envío a AWS. El primer escaneo aparece aquí al terminar el build.</p><a class="btn sm" href="#estados">Ver cómo conectarlo</a></div>`],
    ['Todo pasa', `<div class="state">${st('ok', 'check', 'Pasa')}<h2>Ningún pipeline está detenido</h2><p>Quedan 78 hallazgos con aviso. Es buen momento para bajar los medios.</p><a class="btn sec sm" href="#hallazgos" data-sev="medium">Ver los medios</a></div>`],
    ['Falla al cargar', `<div class="state" role="group">${icon('warn')}<h2>No se pudieron cargar los hallazgos</h2><p>El servicio no respondió. Tus filtros siguen puestos; vuelve a intentarlo.</p><button type="button" class="btn sm" data-toast="Hallazgos cargados">Reintentar</button></div>`],
    ['Sesión cerrada por inactividad', `<div class="state">${icon('clock')}<h2>Tu sesión se cerró</h2><p>Pasaron 30 minutos sin actividad. Al entrar vuelves a esta misma página.</p><a class="btn sm" href="#entrar">Iniciar sesión</a></div>`],
    ['Cuenta sin rol', `<div class="state">${icon('exc')}<h2>Tu cuenta no tiene un rol asignado</h2><p>Pide a un administrador de ShiftGuard que te añada a un grupo. Para consultar basta con el rol Viewer.</p><button type="button" class="btn sec sm" data-toast="Sesión cerrada">Cerrar sesión</button></div>`],
    ['Inicio de sesión fallido', `<div class="state">${icon('warn')}<h2>No se completó el inicio de sesión</h2><p>La pantalla de entrada muestra el aviso sobre el botón.</p><a class="btn sec sm" href="#entrar-fallo">Ver la pantalla</a></div>`],
    ['Un escáner falló', `<div class="state">${st('fail', 'stop', 'Detenido')}<h2>Checkov no terminó</h2><p>La compuerta se cierra cuando falta un resultado. Revisa el registro de la tarea y vuelve a lanzar el build.</p><button type="button" class="btn sec sm" data-toast="Registro abierto">Abrir el registro</button></div>`],
  ].map(([t, h]) => `<figure><figcaption>${t}</figcaption>${h}</figure>`).join('')}</div></main>`,
  sistema: () => `<main id="main" tabindex="-1"><div><h1>Un sistema para las tres interfaces</h1><p class="muted" style="margin-top:10px;max-width:64ch">El portal usa la identidad completa. La pestaña del build y el hub heredan la tipografía y el azul de Azure DevOps, y comparten la compuerta, las severidades y los componentes.</p></div>
    <section>${secH('La compuerta', 'Un carril por pipeline o archivo, una celda por hallazgo y un poste para la política.')}${lanes(pipeGroups())}</section>
    <section>${secH('Severidad', 'Color, forma, tamaño y texto a la vez: se entiende sin distinguir colores.')}<div class="wrap"><table><thead><tr><th>Nivel</th><th>Tema claro</th><th>Tema oscuro</th><th>Plazo</th></tr></thead><tbody>${[['critical', '#8f0e58', '#f551ad'], ['high', '#ea4218', '#cf3a12'], ['medium', '#dcaf0c', '#bc980f'], ['low', '#1c72a6', '#4b93de'], ['info', '#7f9297', '#8fa6ab']].map(([s, a, b]) => `<tr><td>${sev(s)}</td><td><code>${a}</code></td><td><code>${b}</code></td><td>${TARGET[s] ? `${TARGET[s]} días` : 'Sin plazo'}</td></tr>`).join('')}</tbody></table></div></section>
    <section>${secH('Color')}<div class="swatches">${[['Petróleo', '#08303a', '#fff'], ['Agua', '#0a6572', '#fff'], ['Agua clara', '#5cc4d0', '#04242b'], ['Bruma', '#f1f6f6', '#08262e'], ['Blanco', '#ffffff', '#08262e'], ['Tinta', '#08262e', '#fff']].map(([n, h, c]) => `<div style="background:${h};color:${c}">${n}<code>${h}</code></div>`).join('')}</div></section>
    <section class="scale">${secH('Tipografía', 'Archivo, una sola familia con eje de ancho. Los títulos se ensanchan; las tablas no.')}<div><span class="muted">Título, 46/50</span><span style="font-size:clamp(28px,3.7vw,46px);font-weight:600;font-stretch:112%;line-height:1.08">4 de 6 detenidos</span></div><div><span class="muted">Sección, 21/26</span><span style="font-size:21px;font-weight:600;font-stretch:106%">Qué arreglar primero</span></div><div><span class="muted">Texto, 15/22</span><span>El plazo cuenta desde el día en que apareció el hallazgo.</span></div><div><span class="muted">Apoyo, 13/19</span><span style="font-size:13px">Django 2.2.0, CVE-2019-14234</span></div><div><span class="muted">Código, 13/19</span><code>app/requirements.txt:2</code></div></section>
    <section>${secH('Controles')}<div class="d-act"><button type="button" class="btn">Aprobar</button><button type="button" class="btn sec">Rechazar</button><button type="button" class="btn" disabled>No disponible</button><button type="button" class="btn link">Quitar filtros</button></div><div class="scan" style="margin-top:22px">${st('fail', 'stop', 'Detenido')}${st('warn', 'warn', 'Pasa con avisos')}${st('ok', 'check', 'Pasa')}${st('wait', 'clock', 'En revisión')}</div></section>
    <section>${secH('Reglas')}<ul class="rules">${[['Espacio antes que cajas', 'Las secciones se separan con aire y una línea. El fondo solo aparece cuando agrupa algo.'], ['El movimiento explica', 'Los hallazgos chocan con el poste o lo cruzan, y la compuerta se abre al quedar libre. Con movimiento reducido, no se anima nada.'], ['Teclado completo', 'Foco visible de 3 px, paneles que devuelven el foco y objetivos de 44 px en el portal.'], ['Contraste AA', 'Texto a 4.5:1 o más en los dos temas. Los colores de severidad nunca pintan texto.'], ['Los botones dicen qué hacen', '«Aprobar» termina en «Aprobada». El mismo verbo de principio a fin.'], ['Seguro por diseño', 'Fuentes propias, sin CDN ni estilos incrustados en el HTML, compatible con la CSP estricta del portal.']].map(([a, b]) => `<li><b>${a}</b>${b}</li>`).join('')}</ul></section></main>`,
};
const host = (crumbs, tabs, body) => `<div class="host"><p class="host-top"><span>Azure DevOps (marco simulado)</span>${crumbs.map((c) => `<span aria-hidden="true">/</span><span>${c}</span>`).join('')}</p>${tabs ? `<div class="host-tabs">${tabs.map((t, i) => `<span${i === tabs.length - 1 ? ' aria-current="true"' : ''}>${t}</span>`).join('')}</div>` : ''}<main id="main" tabindex="-1">${body}</main></div>`;
function pipeView(name) {
  const p = PIPES.find((x) => x.name === name); if (!p) return VIEWS.pipelines();
  return page('pipelines', `<div class="lead-row"><h1><span>${p.name}</span></h1><p>Rama ${p.branch}, build ${p.build}, ${ago(p.at)}<br>${p.tools}</p></div>${p.total ? single(name) : ''}`,
    `<section>${p.total ? secH('Hallazgos') + explorer({ scope: name }) : `<div class="state">${st('ok', 'check', 'Pasa')}<h2>Este pipeline no tiene hallazgos</h2><p>Los escáneres terminaron bien y no encontraron nada.</p></div>`}</section>`);
}
const history = (p) => `<ol class="hist">${Array.from({ length: 12 }, (_, i) => { const k = 11 - i, b = k === 0 ? p.block : Math.max(0, p.block + Math.round(k * p.block * 0.05) - (k % 4 === 1 ? 1 : 0)); return `<li${k ? '' : ' aria-current="true"'} data-tip="${esc(`${k ? `Hace ${k} escaneos` : `Build ${p.build}`}|${b ? `${b} detienen` : 'Pasa'}`)}"><i class="${b ? 'bad' : ''}" style="height:${b ? 14 + (b / Math.max(12, p.block * 1.6)) * 50 : 8}px"></i><span class="num">${b}</span></li>`; }).join('')}</ol><p class="muted">Hallazgos que detuvieron el build en cada escaneo. El último está a la derecha.</p>`;
let sim = 'high';
function simView() {
  const n = PIPES.filter((p) => blocking(p.c, sim)).length, d = n - stopped.length;
  return `${lanes(pipeGroups(), { th: sim }).replace('class="lanes', 'class="sim lanes')}<p role="status" style="margin-top:16px;font-size:16px"><b>${n} de ${PIPES.length} pipelines quedarían detenidos</b>${d ? `, ${Math.abs(d)} ${d > 0 ? 'más' : 'menos'} que hoy.` : ', igual que hoy.'}</p>`;
}

/* ---------- Paneles ---------- */
const head = (t, nav = '') => `<div class="d-head"><span class="muted">${t}</span><span class="d-nav">${nav}<button type="button" class="x" data-close aria-label="Cerrar">${icon('x')}</button></span></div>`;
function findingPanel(id) {
  const f = find(id); if (!f) return '';
  const e = EXC.find((x) => x.f === id && x.status !== 'rejected'), fx = fixes(f), x = f.exc ? null : fixOf(f), at = order.findIndex((o) => o.id === id);
  const go = (o, ic, t, k) => o ? `<a class="x" href="#hallazgo-${o.id}" data-replace aria-label="${t} (tecla ${k})" title="${t} (${k})">${icon(ic)}</a>` : `<span class="x off">${icon(ic)}</span>`;
  const nav = at < 0 ? '' : `<span class="muted num">${at + 1} de ${order.length}</span>${go(order[at - 1], 'up', 'Anterior', 'K')}${go(order[at + 1], 'down', 'Siguiente', 'J')}`;
  return `${head(`${TOOL[f.tool]}, ${esc(f.rule)}`, nav)}<div class="d-body"><div style="display:grid;gap:12px"><p class="scan">${sev(f.s)}${f.exc ? st('off', 'exc', 'Con excepción') : blocks(f.s) ? st('fail', 'stop', 'Detiene el build') : st('warn', 'warn', 'Pasa con aviso')}</p><h2 id="drawer-title">${esc(f.t)}</h2></div>
    <section><h3>Cómo arreglarlo</h3>${fx.length ? `<div class="fixbox"><p>Sube ${esc(f.pkg)} de ${esc(f.v)} a ${esc(fx[0])}</p><p>${fx[1] ? `También corregido en ${esc(fx.slice(1).join(', '))}. ` : ''}Cambia la versión en ${esc(f.file)}.</p>${x && x.n > 1 ? `<p class="also">Sube a <b>${esc(x.to)}</b> y cierras ${x.left ? x.n - x.left : `los ${x.n}`} hallazgos de ${esc(f.pkg)} de una vez.</p>` : ''}</div>` : f.pkg ? `<div class="fixbox none"><p>Aún no hay versión corregida</p><p>Limita su uso o pide una excepción mientras se publica.</p></div>` : `<div class="fixbox none"><p>Corrige la configuración en ${esc(f.file)}</p><p>La regla ${esc(f.rule)} vuelve a pasar en el siguiente escaneo.</p></div>`}</section>
    <section><h3>Datos</h3><dl class="facts"><dt>Dónde</dt><dd><code>${esc(f.file)}:${f.line}</code></dd><dt>Pipeline</dt><dd><a href="#pipeline-${f.p}">${f.p}</a></dd><dt>Apareció</dt><dd>${fmt(f.first)}</dd><dt>Plazo</dt><dd>${due(f)}</dd>${f.score ? `<dt>CVSS</dt><dd class="num">${nf.format(f.score)}</dd>` : ''}</dl></section>
    ${f.d ? `<section><h3>Descripción</h3><p lang="en">${esc(f.d)}</p></section>` : ''}
    <div class="d-act">${e ? `<a class="btn" href="#excepcion-${e.id}">Ver ${e.id}</a>` : `<button type="button" class="btn" data-ask="${f.id}">Solicitar excepción</button>`}${f.url ? `<a class="btn sec" href="${esc(f.url)}" target="_blank" rel="noopener noreferrer">Leer el aviso ${icon('link')}</a>` : ''}</div></div>`;
}
function excPanel(id) {
  const e = EXC.find((x) => x.id === id); if (!e) return '';
  const f = find(e.f), [c, i, t] = XST[e.status];
  const act = e.status === 'review' && !e.own ? `<form id="decide" novalidate style="display:grid;gap:14px"><label class="f">Comentario <textarea id="d-note" name="note" placeholder="Qué revisaste y por qué…"></textarea></label><p class="err" id="d-err" hidden>Escribe un comentario: queda en la auditoría.</p><div class="d-act"><button class="btn" name="go" value="ok">Aprobar</button><button class="btn sec" name="go" value="no">Rechazar</button></div></form>`
    : e.own && e.status === 'review' ? `<p class="note">${icon('warn')}<span>Tú la solicitaste, así que otra persona debe aprobarla.</span></p>` : '';
  return `${head(e.id)}<div class="d-body"><div style="display:grid;gap:12px"><p class="scan">${st(c, i, t)}${sev(f.s)}</p><h2 id="drawer-title">${esc(f.t)}</h2><p><a href="#hallazgo-${f.id}">Ver el hallazgo</a></p></div>
    <section><h3>Solicitud</h3><dl class="facts"><dt>Tipo</dt><dd>${TYPE[e.type]}</dd><dt>Vence</dt><dd>${fmt(e.until)}, máximo ${pl(MAXD[e.type][f.s], 'día', 'días')}</dd><dt>Motivo</dt><dd>${esc(e.reason)}</dd>${e.control ? `<dt>Protección</dt><dd>${esc(e.control)}</dd>` : ''}</dl></section>
    <section><h3>Aprobaciones</h3><ol class="steps">${e.steps.map(([r, w, d, k]) => `<li class="${k}"><span class="dot">${icon(k === 'done' ? 'check' : k === 'no' ? 'x' : 'clock')}</span><div><b>${r}</b><small>${esc(w)}${d ? `, ${fmt(d)}` : ''}</small></div></li>`).join('')}</ol></section>${e.status === 'review' || e.status === 'second' ? effect(f) : ''}${act}</div>`;
}
function effect(f) {
  const l = active.filter((x) => x.p === f.p), n = l.filter((x) => blocks(x.s)).length, m = l.filter((x) => blocks(x.s) && x.id !== f.id).length;
  return `<section><h3>Qué cambia si se aprueba</h3><p>${n === m ? `Nada en la compuerta: es un hallazgo ${NAME[f.s][0]} y ya pasa con aviso.` : m ? `<b>${f.p} seguiría detenido</b>, por ${pl(m, 'hallazgo', 'hallazgos')} en lugar de ${n}.` : `<b>${f.p} dejaría de estar detenido.</b>`}</p>${lanes([{ id: f.p, label: f.p, sub: '', list: l }], { plain: true, me: f.id }).replace('class="lanes', 'class="one lanes')}</section>`;
}
function askForm(id) {
  const f = find(id);
  return `${head('Solicitar excepción')}<form id="ask" data-id="${id}" class="d-body" novalidate><div><h2 id="form-title">${esc(f.t)}</h2><p class="scan" style="margin-top:10px">${sev(f.s)}<span>${f.p}</span></p></div>
    <fieldset class="kinds"><legend>¿Por qué la necesitas?</legend>${[['remediation-pending', 'Se va a corregir, pero no todavía.'], ['risk-acceptance', 'Es real y el negocio decide asumirlo.'], ['false-positive', 'El escáner se equivoca: no aplica aquí.']].map(([k, d], i) => `<label class="kind"><input type="radio" name="type" value="${k}"${i ? '' : ' checked'}><b>${TYPE[k]}</b><span class="muted num">hasta ${MAXD[k][f.s]} días</span><small>${d}</small></label>`).join('')}</fieldset>
    <div class="fields"><label class="f">Motivo<textarea id="a-reason" name="reason" aria-describedby="e-reason"></textarea><span class="err" id="e-reason" hidden></span></label><label class="f">Qué lo protege mientras tanto<input id="a-control" name="control" autocomplete="off" placeholder="Regla del WAF, red aislada…" aria-describedby="e-control"><span class="err" id="e-control" hidden></span></label>
    <div class="fields c2"><label class="f">Vence el<input id="a-until" name="until" type="date" min="${addDays(1)}" max="${addDays(MAXD['remediation-pending'][f.s])}" value="${addDays(Math.min(14, MAXD['remediation-pending'][f.s]))}" aria-describedby="e-until"><span class="err" id="e-until" hidden></span></label><label class="f">Ticket <input id="a-ticket" name="ticket" autocomplete="off" placeholder="AB#1234…"></label></div></div>
    <p class="note">${icon('exc')}<span>${blocks(f.s) ? 'La aprueban dos personas: seguridad y el dueño del riesgo.' : 'La aprueba una persona de seguridad.'} Hasta entonces, el hallazgo ${blocks(f.s) ? 'sigue deteniendo el build' : 'sigue activo'}.</span></p>
    <div class="d-act"><button class="btn">Solicitar excepción</button><button type="button" class="btn sec" data-close>Cancelar</button></div></form>`;
}

/* ---------- Navegación ---------- */
let base = '', animated = new Set();
const drawer = $('#drawer'), form = $('#form');
/* Escaneo de ejemplo: el botón cuenta en qué paso va y la luz recorre la fila. */
function scan(btn, name) {
  const row = btn.closest('tr'), steps = ['En cola…', 'Trivy…', 'Checkov…', 'Opengrep…']; let i = 0;
  btn.disabled = true; row.classList.add('scanning'); toast(`Escaneo de ${name} en cola`);
  const next = () => { if (!btn.isConnected) return; if (i < steps.length) { btn.textContent = steps[i++]; setTimeout(next, 1100); return; }
    row.classList.remove('scanning'); btn.disabled = false; btn.textContent = 'Escanear ahora'; toast(`Escaneo de ${name} terminado, sin cambios`); };
  next();
}
let setPause, morph = null;
let toastT; const toast = (m) => { $('#toast').textContent = m; M.pop($('#toast')); clearTimeout(toastT); toastT = setTimeout(() => { $('#toast').textContent = ''; }, 5000); };
function render(b) {
  const app = $('#app'); chosen.clear(); planAll = false; $('#tip').hidden = true;
  /* La dirección solo elige entre vistas y pipelines conocidos; su texto nunca llega al HTML. */
  const pipe = PIPES.find((p) => `pipeline-${p.name}` === b), view = Object.keys(VIEWS).find((k) => k === b) ?? 'inicio';
  app.innerHTML = pipe ? pipeView(pipe.name) : b === 'entrar-fallo' ? VIEWS.entrar(true) : b.startsWith('pipeline-') ? VIEWS.pipelines() : VIEWS[view]();
  if (animated.has(b)) $$('.intro', app).forEach((n) => n.classList.remove('intro')); animated.add(b);
  const first = $('.lanes.intro', app); if (first) M.arrive(first);
  M.onView($('#trend'), () => M.grow($$('#trend .bars'), 'scaleY(0)', 14));
  M.onView($('.sla'), () => { M.grow($$('.sla-bar span'), 'scaleX(0)', 70, 700); });
  M.onView($('.hist'), () => M.grow($$('.hist i'), 'scaleY(0)', 28, 480));
  M.onView($('table .mini'), () => M.grow($$('table .mini'), 'scaleX(0)', 45, 560));
  setPause = M.live($('.stage'));
  results(); drawTrend();
  const part = ['build', 'hub', 'estados', 'sistema'].includes(b) ? b : 'portal';
  $$('.review a').forEach((a) => a.dataset.part === part ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
}
const history_ = (h) => { window.history.replaceState(null, '', h); route(); };
function route() {
  const h = location.hash.slice(1) || 'inicio', m = h.match(/^(hallazgo|excepcion)-(.+)$/);
  if (m) {
    if (!base) { base = m[1] === 'hallazgo' ? 'hallazgos' : 'excepciones'; render(base); }
    drawer.className = `drawer${['build', 'hub'].includes(base) ? ' host' : ''}`;
    drawer.innerHTML = m[1] === 'hallazgo' ? findingPanel(m[2]) : excPanel(m[2]);
    if (!drawer.innerHTML) { location.hash = base; return; }
    drawer.scrollTop = 0; if (!drawer.open) drawer.showModal(); return;
  }
  if (drawer.open) drawer.close(); if (form.open) form.close();
  if (h === base) return;
  const first = !base, from = base; base = h;
  const go = () => { render(h); if (!first) { scrollTo(0, 0); $('#main')?.focus({ preventScroll: true }); } };
  if (first) { go(); return; }
  // El nombre del pipeline viaja entre la lista y su página.
  const name = (h.match(/^pipeline-(.+)/) || from.match(/^pipeline-(.+)/) || [])[1], spot = () => name && (base === `pipeline-${name}` ? $('.lead h1 span') : morph?.isConnected ? morph : $(`#app a[href="#pipeline-${name}"]`));
  const old = name && (from === `pipeline-${name}` ? $('.lead h1 span') : morph?.isConnected ? morph : $(`#app a[href="#pipeline-${name}"]`)); if (old) old.style.viewTransitionName = 'pipe';
  let to; const t = M.swap(() => { if (old) old.style.viewTransitionName = ''; morph = null; go(); to = spot(); if (to) to.style.viewTransitionName = 'pipe'; });
  if (t) t.finished.finally(() => { if (to) to.style.viewTransitionName = ''; }); else if (to) to.style.viewTransitionName = '';
}
addEventListener('hashchange', route);
/* Resaltar todo lo que cierra el mismo cambio */
const light = (k) => $$('.lanes:not(.plain)').forEach((l) => { l.classList.toggle('hl', !!k); if (k) $$('[data-k]', l).forEach((c) => c.classList.toggle('on', c.dataset.k === k)); });
document.addEventListener('pointerover', (e) => { if (e.pointerType === 'touch') return; light(e.target.closest?.('.plan li, .lane-pick, .cells i[data-k]')?.dataset.k); });
document.addEventListener('focusin', (e) => light(e.target.matches(':focus-visible') ? e.target.closest('.plan li, .lane-pick')?.dataset.k : ''));
/* Búsqueda global: abre sin animación porque se usa muchas veces */
const cmd = $('#cmd'); let hits = [], cur = 0;
const PAGES = [['Resumen', '#inicio'], ['Pipelines', '#pipelines'], ['Hallazgos', '#hallazgos'], ['Excepciones', '#excepciones'], ['Auditoría', '#auditoria']];
function openCmd() { if (cmd.open || form.open) return; cmd.innerHTML = '<div class="cmd-in"><svg class="i" aria-hidden="true"><use href="#i-find"/></svg><input id="cmd-q" type="text" role="combobox" aria-expanded="true" aria-controls="cmd-l" aria-autocomplete="list" autocomplete="off" spellcheck="false" aria-label="Buscar en ShiftGuard" placeholder="Pipeline, CVE, paquete o página…"></div><ul id="cmd-l" role="listbox" aria-label="Resultados"></ul>'; cur = 0; cmd.showModal(); drawCmd(); $('#cmd-q').focus(); }
function drawCmd() {
  const t = $('#cmd-q').value.trim().toLowerCase(), has = (...v) => v.some((x) => x && x.toLowerCase().includes(t));
  hits = [...PIPES.filter((p) => has(p.name)).map((p) => ['pipe', p.name, p.block ? 'Detenido' : 'Pasa', `#pipeline-${p.name}`]), ...PAGES.filter(([n]) => has(n)).map(([n, h]) => ['home', n, 'Página', h]), ...(t ? [...FIXES.filter((x) => x.f.pkg && has(x.f.pkg)).map((x) => ['check', x.title, `${pl(x.n, 'hallazgo', 'hallazgos')} en ${x.f.p}`, '#hallazgos', x.f.pkg]), ...F.filter((f) => has(f.t, f.rule, f.pkg)).sort(bySev).map((f) => ['find', f.t, `${f.rule}, ${f.p}`, `#hallazgo-${f.id}`]), ...EXC.filter((x) => has(x.id)).map((x) => ['exc', x.id, XST[x.status][2], `#excepcion-${x.id}`])] : [])].slice(0, 9);
  cur = Math.min(cur, Math.max(0, hits.length - 1));
  $('#cmd-l').innerHTML = hits.map((h, i) => `<li role="option" id="h${i}" data-i="${i}" aria-selected="${i === cur}">${icon(h[0])}<span>${esc(h[1])}</span><small>${esc(h[2])}</small></li>`).join('') || '<li class="muted">Nada coincide. Prueba con un CVE o el nombre de un paquete.</li>';
  $('#cmd-q').setAttribute('aria-activedescendant', hits.length ? `h${cur}` : '');
}
function goCmd(i) { const h = hits[i]; if (!h) return; cmd.close(); if (h[4]) { q = q0(); q.text = h[4]; if (base === 'hallazgos') render(base); } location.hash = h[3]; }
cmd.addEventListener('input', () => { cur = 0; drawCmd(); });
cmd.addEventListener('click', (e) => { if (e.target === cmd) cmd.close(); const o = e.target.closest('[data-i]'); if (o) goCmd(+o.dataset.i); });
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); cmd.open ? cmd.close() : openCmd(); return; }
  if (cmd.open) { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); cur = (cur + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % (hits.length || 1); drawCmd(); } if (e.key === 'Enter') { e.preventDefault(); goCmd(cur); } return; }
  if (drawer.open && !form.open && !e.metaKey && !e.ctrlKey && !e.altKey && !e.target.matches('input,textarea,select')) { const n = { j: 1, k: -1 }[e.key.toLowerCase()]; if (n) $$('.d-nav a', drawer).find((x) => x.title.includes(n > 0 ? 'J' : 'K'))?.click(); }
});
drawer.addEventListener('close', () => { if (!drawer.open && /^#(hallazgo|excepcion)-/.test(location.hash)) location.hash = base; });
for (const d of [drawer, form]) d.addEventListener('click', (e) => { if (e.target === d) d.close(); });

document.addEventListener('click', (e) => {
  const cell = e.target.closest('.lanes:not(.plain) .cells i[data-id]'); if (cell) { order = $$('.cells i', cell.closest('.lane')).map((c) => find(c.dataset.id)); location.hash = `hallazgo-${cell.dataset.id}`; return; }
  const t = e.target.closest('a,button'); if (!t) return;
  const D = t.dataset;
  if (t.matches('a[href="#hallazgos"]')) { q = q0(); if (D.sev) q.sev.add(D.sev); if (D.text) q.text = D.text; if (base === 'hallazgos') { e.preventDefault(); render(base); } }
  if ('cmd' in D) openCmd();
  if ('replace' in D) { e.preventDefault(); history_(t.hash); }
  if ('planall' in D) { planAll = !planAll; const p = $('.plan'); p.outerHTML = plan(p.dataset.scope); $('[data-planall]').focus(); }
  if ('planclear' in D) { chosen.clear(); $$('[name=fix]').forEach((x) => { x.checked = false; }); paintPlan(); $('[name=fix]')?.focus(); }
  if (t.matches('.review a, .menu a')) q = q0();
  if (t.matches('a[href^="#pipeline-"]')) { q = q0(); morph = t.closest('#app') ? t : null; }
  if ('replay' in D) M.arrive(t.closest('.instrument'));
  if ('pause' in D) { const p = t.getAttribute('aria-pressed') !== 'true'; t.setAttribute('aria-pressed', p); t.innerHTML = `${icon(p ? 'play' : 'pause')}<span>${p ? 'Reanudar' : 'Pausar'} animación</span>`; setPause?.(p); }
  if ('close' in D) { if (t.closest('#drawer')) location.hash = base; else form.close(); }
  if ('clear' in D) { q = q0(); const x = $('#explorer'); x.outerHTML = explorer({ scope: x.dataset.scope, pipe: !!x.dataset.pipe }); results(); $('#q-text').focus({ preventScroll: true }); }
  if ('more' in D) { const n = q.n; q.n += 25; results(); $$('#results a.row')[n]?.focus({ preventScroll: true }); }
  if ('trend' in D) { trendTable = !trendTable; const s = $('.trend'); $$('.legend,svg#trend,.wrap', s).forEach((n) => n.remove()); s.insertAdjacentHTML('beforeend', trend()); t.textContent = trendTable ? 'Ver como gráfica' : 'Ver como tabla'; drawTrend(); }
  if (D.scan) scan(t, D.scan);
  if (D.toast) toast(D.toast);
  if (D.ask) { form.className = `modal${['build', 'hub'].includes(base) ? ' host' : ''}`; form.innerHTML = askForm(D.ask); form.showModal(); form.scrollTop = 0; $('#a-reason').focus({ preventScroll: true }); }
  if (t.id === 'theme') M.theme(t, () => { const r = document.documentElement; r.dataset.theme = r.dataset.theme === 'dark' ? 'light' : 'dark'; try { localStorage.setItem('sg-theme', r.dataset.theme); } catch {} });
});
document.addEventListener('input', (e) => { if (e.target.id === 'q-text') { q.text = e.target.value; q.n = 25; results(); } });
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.name === 'sev') { t.checked ? q.sev.add(t.value) : q.sev.delete(t.value); q.n = 25; results(); }
  for (const k of ['pipe', 'tool', 'status', 'group']) if (t.id === `q-${k}`) { q[k] = t.value; q.n = 25; results(); }
  if (t.name === 'fix') { t.checked ? chosen.add(t.value) : chosen.delete(t.value); paintPlan(); }
  if (t.name === 'sim') {
    const was = M.spots($('#sim')); sim = t.value; $('#sim').innerHTML = simView(); M.flip($('#sim'), was);
  }
  if (t.name === 'type') { const m = addDays(MAXD[t.value][find($('#ask').dataset.id).s]), u = $('#a-until'); u.max = m; if (u.value > m) u.value = m; }
});
document.addEventListener('submit', (e) => {
  e.preventDefault(); const x = e.target;
  if (x.id === 'ask') {
    const f = find(x.dataset.id), v = Object.fromEntries(new FormData(x)), bad = [];
    const chk = (k, msg) => { const i = $(`#a-${k}`), m = $(`#e-${k}`); m.hidden = !msg; m.textContent = msg || ''; msg ? (i.setAttribute('aria-invalid', 'true'), bad.push(i)) : i.removeAttribute('aria-invalid'); };
    chk('reason', v.reason.trim().length < 20 ? 'Explica el motivo en una frase completa (20 caracteres o más).' : '');
    chk('control', v.type === 'risk-acceptance' && !v.control.trim() ? 'Para aceptar el riesgo, di qué lo protege.' : '');
    const max = addDays(MAXD[v.type][f.s]); chk('until', !v.until || v.until > max || v.until <= addDays(0) ? `Elige una fecha hasta el ${fmt(max)}.` : '');
    if (bad.length) { bad[0].focus(); return; }
    const id = 'EXC-2026-0015';
    EXC.unshift({ id, f: f.id, type: v.type, by: 'Ana Rojas', at: addDays(0), until: v.until, status: 'review', own: true, reason: v.reason, control: v.control, steps: [['Solicitada', 'Ana Rojas (tú)', addDays(0), 'done'], ['Aprobador de seguridad', 'Pendiente de otra persona', null, 'now'], ...(blocks(f.s) ? [['Dueño del riesgo', 'Laura Peña', null, '']] : [])] });
    form.close(); toast('Excepción solicitada'); base = 'excepciones'; render(base); location.hash = `excepcion-${id}`;
  }
  if (x.id === 'decide') {
    const n = $('#d-note'); if (!n.value.trim()) { $('#d-err').hidden = false; n.setAttribute('aria-invalid', 'true'); n.focus(); return; }
    const e2 = EXC.find((v) => `#excepcion-${v.id}` === location.hash), ok = e.submitter?.value !== 'no';
    e2.steps[1] = ['Aprobador de seguridad', 'Ana Rojas (tú)', addDays(0), ok ? 'done' : 'no'];
    e2.status = !ok ? 'rejected' : e2.steps[2] ? 'second' : 'active'; if (ok && e2.steps[2]) e2.steps[2][3] = 'now';
    AUDIT.unshift(['2026-12-21T16:47:00', 'Ana Rojas', ok ? 'Aprobó como seguridad' : 'Rechazó la excepción', e2.id]);
    if (base) render(base); drawer.innerHTML = excPanel(e2.id); $('.steps', drawer)?.classList.add('fresh'); $('.x', drawer).focus(); toast(!ok ? 'Excepción rechazada' : e2.status === 'second' ? 'Aprobaste. Falta la segunda aprobación' : 'Excepción aprobada');
  }
});

/* Ayuda al pasar el puntero: los mismos datos están en texto o en la tabla */
const tip = $('#tip');
document.addEventListener('pointermove', (e) => {
  const c = e.target.closest?.('.cells i[data-id]'), t = c || e.target.closest?.('[data-tip]'); if (!t || e.pointerType === 'touch') { tip.hidden = true; return; }
  const f = c && find(c.dataset.id), [a, ...r] = f ? [f.t, `${cap(NAME[f.s][0])}, ${f.rule}`, `${fixOf(f).title}: cierra ${fixOf(f).n - fixOf(f).left}`] : t.dataset.tip.split('|'); tip.replaceChildren(Object.assign(document.createElement('b'), { textContent: a }), ...r.map((s) => Object.assign(document.createElement('div'), { textContent: s })));
  tip.hidden = false; const b = tip.getBoundingClientRect(); tip.style.left = `${Math.min(e.clientX + 14, innerWidth - b.width - 8)}px`; tip.style.top = `${e.clientY + b.height + 24 > innerHeight ? e.clientY - b.height - 12 : e.clientY + 16}px`;
});
const ro = new ResizeObserver(() => drawTrend()); ro.observe($('#app'));
{ let s; try { s = localStorage.getItem('sg-theme'); } catch {} const r = document.documentElement; if (s) r.dataset.theme = s; else if (!r.dataset.theme) r.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; }
route();
}
