// GastApp v3: cuánto gasté, en qué y con qué medio de pago.
// Todo se guarda en este dispositivo (localStorage). Nada sale a otro servidor salvo la lectura de Gmail
// con tu sesión de Google, los nombres de comercio a Gemini (si lo activas) y la consulta del dólar observado.
const APP_VERSION = '3.0.0';
const LS = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};
const M = Modelo;
const QUERY_DEFECTO = 'from:enviodigital@bancochile.cl newer_than:100d';
const MODELOS_GEMINI = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.1-flash-lite'];

// Colores de identidad. Valores claro/oscuro en index.html. Verde y rojo están reservados (abonos, errores).
const COLORES = [['indigo', 'Índigo'], ['naranjo', 'Naranjo'], ['azul', 'Azul'], ['rosa', 'Rosa'], ['violeta', 'Violeta'], ['ambar', 'Ámbar'], ['pizarra', 'Pizarra']];

// ---------- Migración v2 → v3 ----------
(function migrar() {
  localStorage.removeItem('apartados'); // "apartar" se elimina por completo; no se migra a nada.
  const cfg = LS.get('cfg', null);
  if (cfg && cfg.query === 'from:enviodigital@bancochile.cl newer_than:60d') { cfg.query = QUERY_DEFECTO; LS.set('cfg', cfg); }
})();

const st = {
  config: Object.assign({
    clientId: '', query: QUERY_DEFECTO,
    tarjetas: {}, colores: {}, cierres: {}, pagos: {}, ocultas: [], nombreCuenta: '',
    email: '', lastSync: null, desconectado: false,
    geminiKey: '', geminiModel: MODELOS_GEMINI[0],
    tipoCambio: null,  // { valor, fecha, fuente, manual }
    guia: '',          // 'hecha' cuando se completó o se saltó la configuración guiada
  }, LS.get('cfg', {})),
  movs: LS.get('movs', {}),
  vistos: LS.get('vistos', {}),
  cats: LS.get('cats', {}),       // comercio normalizado -> { c, m: true si es manual }
  cuotas: LS.get('cuotas', {}),   // id movimiento -> { n, valorCuota, primerPeriodo }
  tab: 'resumen',
  subs: [],                       // pila de subpantallas: { tipo: 'tarjeta', t, offset } | { tipo: 'ajuste', k }
  periodo: { tipo: 'mes', offset: 0 },
  filtros: { origenes: [], usd: false, cats: [], q: '' },
  grafOrigen: 'todo',
  destacados: new Set(),
  sync: { activo: false, paso: '', error: null },
  ia: { activo: false, msg: '', error: false },
  guia: null,                     // { paso: 1..4 } mientras se muestra la configuración guiada
  guardado: '',                   // id del campo que muestra "Guardado ✓"
  agregando: false,
};
function guardar() {
  LS.set('cfg', st.config); LS.set('movs', st.movs); LS.set('vistos', st.vistos);
  LS.set('cats', st.cats); LS.set('cuotas', st.cuotas);
}

// ---------- Utilidades ----------
const hoy = () => M.diaLocal(new Date());
const diaDe = m => M.diaLocal(m.fecha);
const fechaLocal = iso => new Date(iso + 'T12:00');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const $ = s => document.querySelector(s);
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const sinPunto = s => s.replace(/\./g, '').replace(/,/g, '');
const fmtCLP = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });
const fmtUSD = new Intl.NumberFormat('es-CL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const clp = n => fmtCLP.format(Math.round(n));
const usd = n => 'US$' + fmtUSD.format(n);
const mesCorto = d => sinPunto(d.toLocaleDateString('es-CL', { month: 'short' }));
const diaMes = iso => { const d = fechaLocal(iso); return `${d.getDate()} ${mesCorto(d)}`; };
const rangoTexto = r => `${diaMes(r.inicio)} – ${diaMes(r.fin)}`;
function etiquetaDia(iso) {
  if (iso === hoy()) return 'Hoy';
  if (iso === M.sumarDias(hoy(), -1)) return 'Ayer';
  const d = fechaLocal(iso);
  return cap(sinPunto(d.toLocaleDateString('es-CL', { weekday: 'short' }))) + ' ' + diaMes(iso);
}
const etiquetaMes = clave => cap(fechaLocal(clave + '-01').toLocaleDateString('es-CL', { month: 'long', year: 'numeric' }).replace(' de ', ' '));
const hora = m => new Date(m.fecha).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function haceCuanto(ts) {
  const min = Math.round((Date.now() - ts) / 60000);
  if (min < 1) return 'recién';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  return h < 24 ? `hace ${h} h` : `el ${new Date(ts).toLocaleDateString('es-CL')}`;
}

// ---------- Orígenes ----------
function tarjetas() { return Object.keys(st.config.tarjetas).filter(t => !st.config.ocultas.includes(t)); }
const origenDe = m => M.origenDe(m, st.config.ocultas);
function nombreOrigen(o) {
  if (o === 'cc') return st.config.nombreCuenta || 'Cuenta corriente';
  const t = o.slice(3);
  if (t === '?') return 'Tarjeta sin identificar';
  return st.config.tarjetas[t] || `Tarjeta ${tarjetas().indexOf(t) + 1}`;
}
function cuentaDigitos() { const m = Object.values(st.movs).find(x => x.tipo !== 'credito' && x.cuenta); return m ? m.cuenta : ''; }
const digitosOrigen = o => o === 'cc' ? cuentaDigitos() : o.slice(3) !== '?' ? o.slice(3) : '';
function colorOrigen(o) {
  if (o === 'cc') return '--c:var(--account);--c-soft:var(--account-soft)';
  const k = st.config.colores[o.slice(3)] || 'pizarra';
  return `--c:var(--c-${k});--c-soft:var(--c-${k}-soft)`;
}
function origenesConocidos() { return [...tarjetas().map(t => 'tc:' + t), 'tc:?', 'cc']; }
function registrarTarjetas() {
  let cambio = false;
  for (const m of Object.values(st.movs)) {
    if (m.tipo === 'credito' && m.tarjeta && !(m.tarjeta in st.config.tarjetas) && !st.config.ocultas.includes(m.tarjeta)) { st.config.tarjetas[m.tarjeta] = ''; cambio = true; }
  }
  for (const t of tarjetas()) if (!st.config.colores[t]) {
    const usados = Object.values(st.config.colores);
    st.config.colores[t] = (COLORES.find(([k]) => !usados.includes(k)) || COLORES[0])[0]; cambio = true;
  }
  if (cambio) guardar();
}

// ---------- Datos derivados ----------
const lista = () => Object.values(st.movs).sort((a, b) => b.fecha.localeCompare(a.fecha));
const enRango = r => m => M.enRango(diaDe(m), r);
const gastos = r => lista().filter(m => M.esGasto(m) && M.enRango(diaDe(m), r));
const tc = () => st.config.tipoCambio?.valor || null;
function equivalenteTexto(t) {
  if (!t.usd) return '';
  const e = M.equivalente(t, tc());
  return e == null ? '' : ` (≈ ${clp(e)})`;
}
function fuenteTC() {
  const x = st.config.tipoCambio; if (!x) return 'sin tipo de cambio';
  return x.manual ? `$${fmtUSD.format(x.valor)} (manual)` : `$${fmtUSD.format(x.valor)} · BCCh, ${diaMes(x.fecha)}`;
}
function rangoActual() { return M.rangoResumen(st.periodo.tipo, st.periodo.offset, hoy()); }
function tituloPeriodo() {
  const { tipo, offset } = st.periodo, r = rangoActual();
  if (tipo === 'hoy') return offset === 0 ? 'Hoy' : etiquetaDia(r.inicio);
  if (tipo === 'semana') return offset === 0 ? 'Esta semana' : offset === -1 ? 'Semana pasada' : rangoTexto(r);
  return etiquetaMes(r.inicio.slice(0, 7));
}
function claveActualTarjeta(t) { return M.periodoDe(st.config.cierres[t], hoy()); }

// ---------- Categorías ----------
const CATEGORIAS = ['Supermercado', 'Comida y restaurantes', 'Delivery', 'Transporte', 'Combustible', 'Suscripciones',
  'Compras', 'Salud', 'Servicios y cuentas', 'Entretención', 'Viajes', 'Educación', 'Hogar', 'Transferencias', 'Otros'];
const claveComercio = s => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();
const catInfo = m => st.cats[claveComercio(m.comercio)] || null;
const categoriaDe = m => catInfo(m)?.c || null;

// ---------- Componentes ----------
function Amount(v, variante = 'normal', moneda = 'CLP') { return `<span class="amt amt-${variante}">${moneda === 'USD' ? usd(v) : clp(v)}</span>`; }
function Totales(t, variante = 'normal') { // "$182.300" y debajo "+ US$15,99" con su "≈ $15.000"
  if (!t.usd) return Amount(t.clp, variante);
  const e = M.equivalente(t, tc());
  const eq = e == null ? '' : `<span class="eq">≈ ${clp(e)}</span>`;
  return t.clp ? `${Amount(t.clp, variante)}<span class="amt-usd">+ ${usd(t.usd)}${eq}</span>` : `${Amount(t.usd, variante, 'USD')}${eq ? `<span class="amt-usd">${eq}</span>` : ''}`;
}
const textoTotal = t => [t.clp || !t.usd ? clp(t.clp) : '', t.usd ? usd(t.usd) : ''].filter(Boolean).join(' + ');
const Dot = o => `<i class="dot" style="${colorOrigen(o)}"></i>`;
function OrigenNombre(o) {
  const d = digitosOrigen(o);
  return `<span class="origen">${Dot(o)}<span class="origen-nombre">${esc(nombreOrigen(o))}</span>${d ? `<span class="digits">•••• ${d}</span>` : ''}</span>`;
}
function TransactionRow(m, { conFecha = false } = {}) {
  const info = m.tipo === 'abono' ? null : catInfo(m);
  const cat = m.tipo === 'abono' ? 'Abono' : info ? `${esc(info.c)}${info.m ? '' : ' <span class="ia" title="Categoría puesta por IA">✦</span>'}` : '<span class="sin-cat">Sin categoría</span>';
  const cuota = st.cuotas[m.id] ? `<span class="tag">${st.cuotas[m.id].n} cuotas</span>` : '';
  return `<li><button class="tx ${st.destacados.has(m.id) ? 'nuevo' : ''}" data-a="mov" data-id="${esc(m.id)}">
    ${Dot(origenDe(m))}
    <span class="tx-main"><span class="tx-name">${esc(m.comercio)}</span><span class="tx-sub">${conFecha ? etiquetaDia(diaDe(m)) + ' · ' : ''}${hora(m)} · ${cat}${cuota}</span></span>
    <span class="tx-amt ${m.tipo === 'abono' ? 'abono' : ''}">${m.tipo === 'abono' ? '+' : ''}${Amount(m.monto, 'normal', m.moneda)}</span>
  </button></li>`;
}
function EmptyState(texto, accion = '') { return `<div class="empty"><p>${texto}</p>${accion}</div>`; }
function Skeleton() { return '<div class="skel skel-hero"></div><div class="skel skel-row"></div><div class="skel skel-row"></div>'; }
function IconBtn(a, icono, label, extra = '') { return `<button class="icon-btn" data-a="${a}" aria-label="${label}" ${extra}>${ICONOS[icono]}</button>`; }

function SyncStatus() {
  const s = st.sync, c = st.config;
  if (s.activo) return `<div class="sync"><span class="spinner"></span><span>${esc(s.paso || 'Actualizando…')}</span></div>`;
  if (!navigator.onLine) return `<div class="sync">Sin conexión${c.lastSync ? ' · datos de las ' + new Date(c.lastSync).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : ''}</div>`;
  if (s.error) return ErrorBanner(s.error);
  if (!c.clientId || c.desconectado || !c.lastSync)
    return `<div class="banner"><span>Google desconectado. Conéctalo para leer tus compras.</span><button class="btn-sm" data-a="${c.clientId ? 'sync' : 'ajuste'}" data-k="google">Conectar</button></div>`;
  return `<button class="sync link" data-a="sync">Actualizado ${haceCuanto(c.lastSync)} · <span class="u">Actualizar</span></button>`;
}
// Errores: mensaje simple + la acción correcta; el detalle técnico queda plegado.
function ErrorBanner(e) {
  const acciones = {
    sesion: ['sync', 'Volver a conectar'], popup: ['sync', 'Conectar de nuevo'], permiso: ['sync', 'Conectar de nuevo'],
    clientId: ['ajuste', 'Revisar en Ajustes'], api: ['ajuste', 'Revisar en Ajustes'],
  };
  const [a, txt] = acciones[e.code] || ['sync', 'Reintentar'];
  return `<div class="banner error" role="alert"><div class="col"><span>${esc(e.msg)}</span>
    ${e.detalle ? `<details class="tecnico"><summary>Detalle técnico</summary><code>${esc(e.detalle)}</code></details>` : ''}</div>
    <button class="btn-sm" data-a="${a}" data-k="google">${txt}</button></div>`;
}
function datosViejos() {
  const c = st.config;
  return c.lastSync && !tokenValido() && !st.sync.activo && !st.sync.error && navigator.onLine && Date.now() - c.lastSync > 2 * 3600e3;
}
function Encabezado(titulo, { refrescar = true } = {}) {
  return `<header class="screen-head"><div class="row between"><h1>${titulo}</h1>${refrescar ? IconBtn('sync', 'refresh', 'Actualizar', st.sync.activo ? 'disabled' : '') : ''}</div>${SyncStatus()}</header>`;
}
function SelectorPeriodo() {
  const tipos = [['hoy', 'Hoy'], ['semana', 'Semana'], ['mes', 'Mes']];
  return `<div class="periodo"><div class="seg" role="tablist" aria-label="Período">${tipos.map(([k, n]) =>
    `<button role="tab" aria-selected="${st.periodo.tipo === k}" class="${st.periodo.tipo === k ? 'on' : ''}" data-a="periodo" data-p="${k}">${n}</button>`).join('')}</div>
    ${IconBtn('offset', 'chevL', 'Período anterior', 'data-d="-1"')}${IconBtn('offset', 'chevR', 'Período siguiente', `data-d="1" ${st.periodo.offset >= 0 ? 'disabled' : ''}`)}</div>`;
}

// Barras por categoría, segmentadas por origen. Largo por equivalente en pesos (US$ convertidos con el tipo de cambio).
function GraficoCategorias(movs, { filtroOrigen = true, origenFijo = null } = {}) {
  const origenesPresentes = origenesConocidos().filter(o => movs.some(m => origenDe(m) === o));
  if (!origenFijo && st.grafOrigen !== 'todo' && !origenesPresentes.includes(st.grafOrigen)) st.grafOrigen = 'todo';
  const sel = origenFijo || st.grafOrigen;
  const ms = sel === 'todo' ? movs : movs.filter(m => origenDe(m) === sel);
  const chips = filtroOrigen && origenesPresentes.length > 1 ? `<div class="chips scroll" role="tablist" aria-label="Origen">
    <button class="chip-f ${sel === 'todo' ? 'on' : ''}" data-a="graf-origen" data-o="todo">Todo</button>
    ${origenesPresentes.map(o => `<button class="chip-f ${sel === o ? 'on' : ''}" data-a="graf-origen" data-o="${o}">${Dot(o)}${esc(nombreOrigen(o))}</button>`).join('')}</div>` : '';
  if (!ms.length) return chips + '<p class="muted pad">Sin gastos para mostrar.</p>';
  const valor = m => m.moneda === 'USD' ? (tc() ? m.monto * tc() : 0) : m.monto;
  const grupos = {};
  for (const m of ms) {
    const c = categoriaDe(m) || 'Sin categoría', o = origenDe(m);
    grupos[c] ??= { eq: 0, por: {}, movs: [] };
    grupos[c].eq += valor(m); grupos[c].por[o] = (grupos[c].por[o] || 0) + valor(m); grupos[c].movs.push(m);
  }
  const filas = Object.entries(grupos).sort((a, b) => (a[0] === 'Sin categoría') - (b[0] === 'Sin categoría') || b[1].eq - a[1].eq);
  const max = Math.max(1, ...filas.map(([, g]) => g.eq));
  const total = filas.reduce((s, [, g]) => s + g.eq, 0) || 1;
  const series = origenesConocidos().filter(o => ms.some(m => origenDe(m) === o));
  const leyenda = series.length > 1 && sel === 'todo' ? `<div class="legend">${series.map(o => `<span class="leg">${Dot(o)}${esc(nombreOrigen(o))}</span>`).join('')}</div>` : '';
  const sinTC = ms.some(m => m.moneda === 'USD') && !tc() ? '<p class="help-inline">Las compras en US$ no se dibujan hasta tener tipo de cambio.</p>' : '';
  const aviso = !st.config.geminiKey && grupos['Sin categoría'] ? `<button class="hint" data-a="ajuste" data-k="ia">Activa las categorías con IA en Ajustes ›</button>` : '';
  return chips + leyenda + `<ul class="bars">${filas.map(([c, g]) => {
    const t = M.sumar(g.movs);
    return `<li><button class="bar-row" data-a="ver-cat" data-c="${esc(c)}" data-o="${sel}">
      <span class="bar-label">${esc(c)}</span>
      <span class="bar-val">${textoTotal(t)} <span class="muted">· ${Math.round(g.eq / total * 100)}%</span></span>
      <span class="bar-track" style="width:${Math.max(2, g.eq / max * 100)}%">${series.filter(o => g.por[o]).map(o => `<i style="${colorOrigen(o)};flex:${g.por[o]}"></i>`).join('')}</span>
    </button></li>`;
  }).join('')}</ul>` + sinTC + aviso;
}

// ---------- Pantallas ----------
function vistaResumen() {
  let html = Encabezado(tituloPeriodo()) + SelectorPeriodo();
  if (st.sync.activo && !Object.keys(st.movs).length) return html + Skeleton();
  const r = rangoActual(), movs = gastos(r);
  if (datosViejos()) html += `<div class="banner"><span>Datos de ${haceCuanto(st.config.lastSync)}</span><button class="btn-sm" data-a="sync">Actualizar</button></div>`;
  if (!movs.length) return html + EmptyState('Sin gastos en este período', `<button class="btn-sec" data-a="offset" data-d="-1">Ver período anterior</button>`);
  const t = M.sumar(movs);
  html += `<section class="total"><span class="label">Gastado</span>${Amount(t.clp, 'hero')}
    ${t.usd ? `<span class="total-usd">+ ${usd(t.usd)}${equivalenteTexto(t)}</span>` : ''}</section>`;

  const origenes = origenesConocidos().filter(o => o !== 'tc:?' || movs.some(m => origenDe(m) === o));
  html += `<h2 class="section-title">Por origen</h2><ul class="list">${origenes.map(o => {
    const tt = M.sumar(movs.filter(m => origenDe(m) === o));
    const accion = o.startsWith('tc:') && o !== 'tc:?' ? `data-a="tarjeta" data-t="${o.slice(3)}"` : `data-a="ver-origen" data-o="${o}"`;
    return `<li><button class="row-item" ${accion}>${OrigenNombre(o)}<span class="row-val">${Totales(tt)}</span>${ICONOS.chevR}</button></li>`;
  }).join('')}</ul>`;

  if (tarjetas().length) {
    html += `<h2 class="section-title">Tarjetas este período</h2><ul class="list">${tarjetas().map(tj => {
      const cierre = st.config.cierres[tj], rg = M.rangoPeriodo(cierre, claveActualTarjeta(tj));
      const tt = M.sumar(lista().filter(m => m.tipo === 'credito' && m.tarjeta === tj && M.enRango(diaDe(m), rg)));
      const dias = M.diasHasta(hoy(), rg.fin);
      const sub = cierre ? `${rangoTexto(rg)} · ${dias === 0 ? 'cierra hoy' : `cierra en ${dias} día${dias === 1 ? '' : 's'}`}` : 'Mes calendario · falta el día de cierre';
      return `<li><button class="row-item" data-a="tarjeta" data-t="${tj}"><span class="col">${OrigenNombre('tc:' + tj)}<small>${sub}</small></span><span class="row-val">${Totales(tt)}</span>${ICONOS.chevR}</button></li>`;
    }).join('')}</ul>`;
  }
  html += `<h2 class="section-title">En qué gastaste</h2><section class="panel">${GraficoCategorias(movs)}</section>`;
  return html;
}

function filtrar(movs) {
  const f = st.filtros;
  return movs.filter(m =>
    (!f.origenes.length || f.origenes.includes(origenDe(m))) &&
    (!f.usd || m.moneda === 'USD') &&
    (!f.cats.length || (m.tipo !== 'abono' && f.cats.includes(categoriaDe(m) || 'Sin categoría'))) &&
    (!f.q || claveComercio(m.comercio).includes(claveComercio(f.q))));
}
function vistaMovimientos() {
  const f = st.filtros;
  let html = Encabezado('Movimientos') + SelectorPeriodo() + `<p class="periodo-txt">${tituloPeriodo()}${st.periodo.tipo !== 'hoy' ? ' · ' + rangoTexto(rangoActual()) : ''}</p>`;
  html += `<label class="search"><span class="sr">Buscar comercio</span>${ICONOS.buscar}<input type="search" data-a="buscar" value="${esc(f.q)}" placeholder="Buscar comercio" autocomplete="off"></label>`;
  const origenes = origenesConocidos().filter(o => o !== 'tc:?' || Object.values(st.movs).some(m => origenDe(m) === o));
  const ninguno = !f.origenes.length && !f.usd && !f.cats.length;
  html += `<div class="chips scroll">
    <button class="chip-f ${ninguno ? 'on' : ''}" data-a="filtro-todo">Todo</button>
    ${origenes.map(o => { const on = f.origenes.includes(o); return `<button class="chip-f ${on ? 'on' : ''}" data-a="filtro-origen" data-o="${o}" aria-pressed="${on}">${Dot(o)}${esc(nombreOrigen(o))}${on ? '<span class="x" aria-hidden="true">×</span>' : ''}</button>`; }).join('')}
    <button class="chip-f ${f.usd ? 'on' : ''}" data-a="filtro-usd" aria-pressed="${f.usd}">US$${f.usd ? '<span class="x" aria-hidden="true">×</span>' : ''}</button>
    <button class="chip-f ${f.cats.length ? 'on' : ''}" data-a="filtro-cats">${f.cats.length ? `Categoría (${f.cats.length})` : 'Categoría'}${ICONOS.chev}</button>
  </div>`;
  if (f.cats.length) html += `<div class="chips">${f.cats.map(c => `<button class="chip-f on" data-a="quitar-cat" data-c="${esc(c)}">${esc(c)}<span class="x" aria-hidden="true">×</span></button>`).join('')}</div>`;
  if (st.sync.activo && !Object.keys(st.movs).length) return html + Skeleton();
  const movs = filtrar(lista().filter(enRango(rangoActual())));
  if (!movs.length) return html + EmptyState(ninguno && !f.q ? 'Sin movimientos en este período' : 'Ningún movimiento coincide con los filtros',
    ninguno && !f.q ? `<button class="btn-sec" data-a="offset" data-d="-1">Ver período anterior</button>` : `<button class="btn-sec" data-a="filtro-todo">Quitar filtros</button>`);
  const grupos = {};
  for (const m of movs) (grupos[diaDe(m)] ??= []).push(m);
  html += Object.entries(grupos).map(([d, ms]) => {
    const t = M.sumar(ms.filter(M.esGasto));
    return `<h3 class="day-header"><span>${etiquetaDia(d)}</span><span class="muted">${textoTotal(t)}</span></h3><ul class="list">${ms.map(m => TransactionRow(m)).join('')}</ul>`;
  }).join('');
  return html;
}

function vistaTarjeta(sub) {
  const t = sub.t, o = 'tc:' + t, cierre = st.config.cierres[t], pago = st.config.pagos[t];
  const off = sub.offset || 0, clave = M.sumarMeses(claveActualTarjeta(t), off);
  const movsT = lista().filter(m => m.tipo === 'credito' && m.tarjeta === t);
  const c = M.cargosPeriodo(movsT, st.cuotas, cierre, clave);
  const dias = M.diasHasta(hoy(), c.rango.fin);
  let fechaPago = '';
  if (pago) fechaPago = diaMes(pago > (cierre || 31) ? `${clave}-${String(pago).padStart(2, '0')}` : `${M.sumarMeses(clave, 1)}-${String(pago).padStart(2, '0')}`);
  const etiqueta = off < 0 ? `Facturado · cierre ${diaMes(c.rango.fin)}${fechaPago ? ` · pago ${fechaPago}` : ''}` : `Gastado en este período · ${dias === 0 ? 'cierra hoy' : `cierra en ${dias} día${dias === 1 ? '' : 's'}`}`;
  const compras = movsT.filter(m => M.enRango(diaDe(m), c.rango));
  let html = `<header class="screen-head sub"><button class="back" data-a="atras">${ICONOS.chevL}<span>Atrás</span></button>
    <h1>${esc(nombreOrigen(o))}</h1><span class="origen">${Dot(o)}<span class="digits">•••• ${t}</span></span></header>`;
  if (!cierre) html += `<div class="banner"><span>Configura el día de cierre para ver el período de facturación.</span><button class="btn-sm" data-a="ajuste" data-k="tarjetas">Configurar</button></div>`;
  html += `<div class="periodo">${IconBtn('tj-offset', 'chevL', 'Período anterior', 'data-d="-1"')}<span class="periodo-rango">${rangoTexto(c.rango)}</span>${IconBtn('tj-offset', 'chevR', 'Período siguiente', `data-d="1" ${off >= 0 ? 'disabled' : ''}`)}</div>`;
  html += `<section class="total"><span class="label">${etiqueta}</span>${Amount(c.clp, 'hero')}
    ${c.usd ? `<span class="total-usd">+ ${usd(c.usd)}${equivalenteTexto(c)}</span>` : ''}
    <p class="help-inline">Aproximado: incluye las cuotas que marcaste, pero no comisiones, intereses ni compras que no generan correo.</p></section>`;
  if (c.cuotas.length || c.porPagar) {
    html += `<h2 class="section-title">Cuotas de este período</h2><ul class="list">${c.cuotas.map(x => `<li><button class="row-item" data-a="mov" data-id="${esc(x.mov.id)}">
      <span class="col"><span class="tx-name">${esc(x.mov.comercio)}</span><small>Cuota ${x.numero}/${x.n}</small></span><span class="row-val">${Amount(x.valor)}</span></button></li>`).join('') || '<li class="row-item muted">Ninguna cuota cae en este período.</li>'}</ul>
      <p class="kv"><span>Cuotas por pagar después de este período</span><b>${clp(c.porPagar)}</b></p>`;
  }
  if (compras.length) {
    html += `<h2 class="section-title">En qué gastaste</h2><section class="panel">${GraficoCategorias(compras, { filtroOrigen: false, origenFijo: o })}</section>`;
    html += `<h2 class="section-title">Compras del período</h2><ul class="list">${compras.map(m => TransactionRow(m, { conFecha: true })).join('')}</ul>`;
  } else html += EmptyState('Sin compras en este período');
  return html;
}

// ---------- Ajustes ----------
const SUBAJUSTES = { tarjetas: 'Tarjetas y cuentas', google: 'Cuenta Google', ia: 'Categorías con IA', moneda: 'Moneda', datos: 'Datos y privacidad' };
function resumenCategorias() {
  const todos = new Set(Object.values(st.movs).filter(m => m.tipo !== 'abono' && m.comercio).map(m => claveComercio(m.comercio)));
  let ia = 0, manual = 0; for (const k of todos) { const x = st.cats[k]; if (x) x.m ? manual++ : ia++; }
  return { ia, manual, pendientes: todos.size - ia - manual };
}
function vistaAjustes() {
  const c = st.config, r = resumenCategorias();
  const conectado = c.clientId && !c.desconectado && c.lastSync;
  const fila = (k, sub, extra = '') => `<li><button class="row-item" data-a="ajuste" data-k="${k}"><span class="col"><span class="row-title">${SUBAJUSTES[k]}</span><small>${sub}</small></span>${extra}${ICONOS.chevR}</button></li>`;
  const ts = tarjetas();
  return Encabezado('Ajustes', { refrescar: false }) + `
  <ul class="list">
    ${fila('tarjetas', ts.length ? `${esc(ts.map(t => nombreOrigen('tc:' + t)).join(', '))} y cuenta corriente` : 'Aún no hay tarjetas')}
    ${fila('google', conectado ? esc(c.email || 'Conectada') : 'No conectada', `<span class="estado ${conectado ? 'ok' : ''}">${conectado ? 'Conectada' : 'Desconectada'}</span>`)}
    ${fila('ia', c.geminiKey ? `${r.ia} con IA · ${r.manual} manuales · ${r.pendientes} pendientes` : 'Desactivadas')}
    ${fila('moneda', `Dólar: ${fuenteTC()}`)}
  </ul>
  <ul class="list">
    ${fila('datos', 'Qué se guarda y borrar datos')}
    <li><button class="row-item" data-a="guia-retomar"><span class="col"><span class="row-title">Configuración guiada</span><small>Repetir los pasos iniciales</small></span>${ICONOS.chevR}</button></li>
  </ul>
  <p class="version">GastApp v${APP_VERSION}</p>`;
}
const Guardado = id => st.guardado === id ? '<span class="guardado" role="status">Guardado ✓</span>' : '';
function selectDia(a, t, valor, vacio) {
  return `<select data-a="${a}" data-t="${t}"><option value="">${vacio}</option>${Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}" ${+valor === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('')}</select>`;
}
function FormTarjeta(t) {
  const c = st.config;
  return `<div class="group-item">
      <div class="row between"><span class="origen">${Dot('tc:' + t)}<span class="origen-nombre">${esc(nombreOrigen('tc:' + t))}</span><span class="digits">•••• ${t}</span></span><button class="link danger" data-a="quitar-tarjeta" data-t="${t}">Quitar</button></div>
      <label class="field"><span>Nombre ${Guardado('nombre-' + t)}</span><input data-a="nombre" data-t="${t}" value="${esc(c.tarjetas[t])}" placeholder="Ej: Visa, Mastercard" autocomplete="off"></label>
      <div class="field"><span>Color</span></div>
      <div class="swatches" role="radiogroup" aria-label="Color">${COLORES.map(([k, n]) => `<button class="swatch ${c.colores[t] === k ? 'on' : ''}" style="--s:var(--c-${k})" data-a="color" data-t="${t}" data-c="${k}" role="radio" aria-checked="${c.colores[t] === k}" aria-label="${n}"></button>`).join('')}</div>
      <div class="row gap2">
        <label class="field half"><span>Día de cierre ${Guardado('cierre-' + t)}</span>${selectDia('cierre', t, c.cierres[t], 'Sin día')}</label>
        <label class="field half"><span>Día de pago ${Guardado('pago-' + t)}</span>${selectDia('pago', t, c.pagos[t], 'Opcional')}</label>
      </div></div>`;
}
function subAjuste(k) {
  const c = st.config;
  const head = `<header class="screen-head sub"><button class="back" data-a="atras">${ICONOS.chevL}<span>Ajustes</span></button><h1>${SUBAJUSTES[k]}</h1></header>`;
  if (k === 'tarjetas') {
    const ts = tarjetas();
    return head + `<p class="help">Las tarjetas se detectan solas por sus últimos 4 dígitos. El día de cierre define el período de facturación.</p>
    <h2 class="group-title">Tarjetas de crédito</h2>
    <div class="group">${ts.map(FormTarjeta).join('') || '<div class="group-item muted">Aparecerán aquí cuando lleguen compras.</div>'}
      <div class="group-item">${st.agregando ? `<label class="field"><span>Últimos 4 dígitos</span><span class="row gap2"><input id="nueva" inputmode="numeric" maxlength="4" placeholder="1234" autocomplete="off" data-a="nueva-input"><button class="btn-sm" data-a="agregar-ok" disabled>Agregar</button></span><small class="err-text" id="nueva-err"></small></label>` : '<button class="link" data-a="agregar">Agregar tarjeta</button>'}</div>
    </div>
    <h2 class="group-title">Cuenta corriente</h2>
    <div class="group"><div class="group-item"><span class="origen">${Dot('cc')}<span class="origen-nombre">${esc(nombreOrigen('cc'))}</span>${cuentaDigitos() ? `<span class="digits">•••• ${cuentaDigitos()}</span>` : ''}</span>
      <label class="field"><span>Nombre ${Guardado('nombreCuenta')}</span><input data-a="nombreCuenta" value="${esc(c.nombreCuenta)}" placeholder="Cuenta corriente" autocomplete="off"></label></div></div>`;
  }
  if (k === 'google') {
    const conectado = c.clientId && !c.desconectado && c.lastSync;
    return head + SyncStatus() + (c.clientId ? '' : `<p class="help">Para leer tus correos necesitas un Client ID de Google. Sigue la guía y pégalo aquí.</p>`) + `
    <div class="group">
      <div class="group-item"><label class="field"><span>Client ID de Google ${Guardado('clientId')}</span><input data-a="clientId" value="${esc(c.clientId)}" placeholder="123456-abc.apps.googleusercontent.com" autocomplete="off" spellcheck="false"><small class="err-text" id="clientId-err"></small></label></div>
      ${c.clientId ? '' : `<details class="group-item guia" open><summary>Cómo obtener el Client ID</summary>${GuiaClientId()}</details>`}
    </div>
    <div class="group">
      <div class="group-item row between"><span>Estado</span><span class="estado ${conectado ? 'ok' : ''}">${conectado ? 'Conectada' : 'Desconectada'}</span></div>
      ${c.email ? `<div class="group-item row between"><span>Correo</span><span class="muted trunc">${esc(c.email)}</span></div>` : ''}
      ${c.lastSync ? `<div class="group-item row between"><span>Última actualización</span><span class="muted">${haceCuanto(c.lastSync)}</span></div>` : ''}
      <div class="group-item">${conectado ? '<button class="link danger" data-a="desconectar">Desconectar</button>' : `<button class="btn-primary" data-a="sync" ${c.clientId ? '' : 'disabled'}>Conectar</button>`}</div>
    </div>
    <h2 class="group-title">Avanzado</h2>
    <div class="group"><div class="group-item"><label class="field"><span>Búsqueda en Gmail ${Guardado('query')}</span><input data-a="query" value="${esc(c.query)}" spellcheck="false"><small class="err-text" id="query-err"></small></label>
      ${c.query !== QUERY_DEFECTO ? '<button class="link" data-a="query-restaurar">Restaurar valor por defecto</button>' : ''}</div>
      ${c.clientId ? `<details class="group-item guia"><summary>Cómo obtener el Client ID</summary>${GuiaClientId()}</details>` : ''}</div>
    <p class="help">GastApp solo tiene permiso de lectura y solo busca los correos del banco. Desconectar no borra tus datos del teléfono.</p>`;
  }
  if (k === 'ia') {
    const r = resumenCategorias(), otro = !MODELOS_GEMINI.includes(c.geminiModel);
    return head + `<p class="help">Gemini clasifica cada comercio en una categoría. Las que puso la IA llevan ✦. Si corriges una, queda como manual y la IA no la vuelve a cambiar.</p>
    <div class="group">
      <div class="group-item row between"><span>Puestas por IA ✦</span><span class="muted">${r.ia}</span></div>
      <div class="group-item row between"><span>Corregidas a mano</span><span class="muted">${r.manual}</span></div>
      <div class="group-item row between"><span>Pendientes</span><span class="muted">${r.pendientes}</span></div>
      ${st.ia.activo || st.ia.msg ? `<div class="group-item ${st.ia.error ? 'err-text' : 'muted'}">${st.ia.activo ? '<span class="spinner"></span> ' : ''}${esc(st.ia.msg)}</div>` : ''}
      <div class="group-item"><button class="link" data-a="categorizar" ${c.geminiKey && !st.ia.activo && r.pendientes ? '' : 'disabled'}>Categorizar ahora</button></div>
    </div>
    <h2 class="group-title">Conexión con Gemini</h2>
    <div class="group">
      <div class="group-item"><label class="field"><span>API key ${Guardado('geminiKey')}</span><input type="password" data-a="geminiKey" value="${esc(c.geminiKey)}" placeholder="Pega aquí tu API key" autocomplete="off"></label></div>
      <div class="group-item"><label class="field"><span>Modelo ${Guardado('geminiModel')}</span><select data-a="geminiModelSel">
        ${MODELOS_GEMINI.map((m, i) => `<option value="${m}" ${c.geminiModel === m ? 'selected' : ''}>${m}${i === 0 ? ' (recomendado)' : ''}</option>`).join('')}
        <option value="otro" ${otro ? 'selected' : ''}>Otro…</option></select></label>
        ${otro ? `<label class="field"><span>Nombre del modelo</span><input data-a="geminiModel" value="${esc(c.geminiModel)}" spellcheck="false" placeholder="gemini-…"></label>` : ''}</div>
      <details class="group-item guia"><summary>Cómo obtener tu API key gratis</summary>${GuiaGemini()}</details>
    </div>
    <p class="help">A Gemini solo se envía el nombre del comercio, nunca montos, tarjetas ni tu correo. En el plan gratuito Google puede usar esos textos para mejorar sus productos.</p>`;
  }
  if (k === 'moneda') {
    const x = c.tipoCambio;
    return head + `<p class="help">Las compras en dólares se cuentan en US$, como factura el banco. Para el total general y el gráfico se muestra un equivalente aproximado en pesos (≈) con el dólar observado del Banco Central.</p>
    <div class="group">
      <div class="group-item row between"><span>Tipo de cambio</span><span class="muted">${x ? `$${fmtUSD.format(x.valor)}` : 'Sin dato'}</span></div>
      <div class="group-item row between"><span>Fuente</span><span class="muted">${x ? (x.manual ? 'Valor manual' : `BCCh vía mindicador.cl · ${diaMes(x.fecha)}`) : '—'}</span></div>
      <div class="group-item"><button class="link" data-a="tc-actualizar">Actualizar dólar observado</button><small class="err-text" id="tc-err"></small></div>
    </div>
    <h2 class="group-title">Valor manual</h2>
    <div class="group"><div class="group-item"><label class="field"><span>Pesos por dólar ${Guardado('tc')}</span><input data-a="tc-manual" inputmode="decimal" value="${x?.manual ? esc(String(x.valor).replace('.', ',')) : ''}" placeholder="Ej: 935"><small class="err-text" id="tcm-err"></small></label>
      ${x?.manual ? '<button class="link" data-a="tc-auto">Volver al valor automático</button>' : ''}</div></div>`;
  }
  return head + `<div class="group">
      <div class="group-item row between"><span>Movimientos guardados</span><span class="muted">${Object.keys(st.movs).length}</span></div>
      <div class="group-item row between"><span>Compras en cuotas</span><span class="muted">${Object.keys(st.cuotas).length}</span></div>
      <div class="group-item row between"><span>Comercios categorizados</span><span class="muted">${Object.keys(st.cats).length}</span></div>
    </div>
    <p class="help">Todo se guarda solo en este teléfono. GastApp no tiene servidor: lee Gmail directamente con tu sesión de Google, envía a Gemini solo nombres de comercio si activas la IA, y consulta el dólar observado en mindicador.cl.</p>
    <div class="group"><div class="group-item"><button class="link danger" data-a="borrar">Borrar todos los datos</button></div></div>`;
}
function GuiaClientId() {
  return `<ol>
    <li>En <a href="https://console.cloud.google.com/" target="_blank" rel="noopener">Google Cloud Console</a> crea un proyecto.</li>
    <li>Habilita la <b>Gmail API</b> (APIs y servicios → Biblioteca).</li>
    <li>En <a href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noopener">Google Auth Platform</a> crea la pantalla de consentimiento: público <b>Externo</b>, estado <b>Prueba</b>. Agrégate como usuario de prueba en <a href="https://console.cloud.google.com/auth/audience" target="_blank" rel="noopener">Público</a>.</li>
    <li>En <a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noopener">Clientes</a> crea un ID de cliente de tipo <b>Aplicación web</b> con este origen autorizado: <code>${esc(location.origin)}</code></li>
    <li>Copia el ID de cliente (termina en <code>.apps.googleusercontent.com</code>) y pégalo aquí.</li></ol>`;
}
function GuiaGemini() {
  return `<ol>
    <li>Entra a <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> con tu cuenta de Google.</li>
    <li>Toca <b>Create API key</b>. Si pide un proyecto, usa el de GastApp o uno nuevo.</li>
    <li>Copia la clave y pégala aquí. Se guarda solo en este teléfono.</li></ol>`;
}

// ---------- Configuración guiada ----------
function necesitaGuia() { return !st.config.clientId && !Object.keys(st.movs).length && st.config.guia !== 'hecha'; }
function vistaGuia() {
  const p = st.guia.paso, c = st.config;
  const pasos = `<p class="pasos">Paso ${Math.min(p, 3)} de 3</p>`;
  if (p === 1) {
    const id = limpiarClientId(c.clientId), ok = CLIENT_ID_OK.test(id);
    return `<div class="guia-screen">${pasos}<h1>Conecta tu Gmail</h1>
      <p class="lead">GastApp lee los correos de compra del Banco de Chile directamente desde tu Gmail. Para eso necesitas un Client ID de Google. Es gratis y toma unos 10 minutos.</p>
      ${GuiaClientId()}
      <label class="field"><span>Client ID de Google</span><input data-a="guia-clientId" value="${esc(c.clientId)}" placeholder="123456-abc.apps.googleusercontent.com" autocomplete="off" spellcheck="false">
        <small class="${ok ? 'ok' : 'err-text'}" id="guia-err">${id ? (ok ? 'Formato correcto ✓' : 'Debe verse como números-letras.apps.googleusercontent.com') : ''}</small></label>
      <div class="guia-actions"><button class="btn-primary" data-a="guia-sig" ${ok ? '' : 'disabled'}>Continuar</button><button class="link" data-a="guia-salir">Salir de la guía</button></div></div>`;
  }
  if (p === 2) {
    const n = Object.keys(st.movs).length;
    return `<div class="guia-screen">${pasos}<h1>Autoriza la lectura</h1>
      <p class="lead">Google te pedirá permiso para <b>ver</b> tus correos. GastApp no puede enviar, borrar ni modificar nada, y solo busca los del banco.</p>
      <p class="lead">Como la app es tuya y está en modo prueba, Google mostrará el aviso "Google no verificó esta app". Toca <b>Continuar</b>.</p>
      ${st.sync.activo ? `<div class="sync"><span class="spinner"></span><span>${esc(st.sync.paso)}</span></div>` : st.sync.error ? ErrorBanner(st.sync.error) : n ? `<p class="ok">Listo: ${n} movimientos leídos ✓</p>` : ''}
      <div class="guia-actions">${n && !st.sync.activo ? '<button class="btn-primary" data-a="guia-sig">Continuar</button>' : `<button class="btn-primary" data-a="sync" ${st.sync.activo ? 'disabled' : ''}>Conectar con Google</button>`}
        <button class="link" data-a="guia-ant">Volver</button></div></div>`;
  }
  if (p === 3) {
    const ts = tarjetas();
    return `<div class="guia-screen">${pasos}<h1>Tus tarjetas</h1>
      <p class="lead">${ts.length ? 'Encontramos estas tarjetas. Ponles nombre, color y el día de cierre de su facturación. También puedes hacerlo después en Ajustes.' : 'Aún no hay compras con tarjeta en tus correos. Las tarjetas aparecerán solas cuando lleguen.'}</p>
      ${ts.length ? `<div class="group">${ts.map(FormTarjeta).join('')}</div>` : ''}
      <h2 class="group-title">Categorías con IA (opcional)</h2>
      <div class="group"><div class="group-item"><label class="field"><span>API key de Gemini</span><input type="password" data-a="geminiKey" value="${esc(c.geminiKey)}" placeholder="Pega aquí tu API key" autocomplete="off"></label></div>
        <details class="group-item guia"><summary>Cómo obtenerla gratis</summary>${GuiaGemini()}</details></div>
      <div class="guia-actions"><button class="btn-primary" data-a="guia-sig">${c.geminiKey ? 'Continuar' : 'Saltar y continuar'}</button></div></div>`;
  }
  const n = Object.keys(st.movs).length, ts = tarjetas().length, cc = Object.values(st.movs).some(m => m.tipo !== 'credito');
  return `<div class="guia-screen fin"><h1>Listo</h1>
    <p class="lead">${n} movimiento${n === 1 ? '' : 's'} en ${ts} tarjeta${ts === 1 ? '' : 's'}${cc ? ' y 1 cuenta' : ''}.</p>
    <div class="guia-actions"><button class="btn-primary" data-a="guia-fin">Ver resumen</button></div></div>`;
}

// ---------- Render y navegación ----------
const VISTAS = { resumen: vistaResumen, movimientos: vistaMovimientos, ajustes: vistaAjustes };
function render() {
  registrarTarjetas();
  const enGuia = !!st.guia;
  document.body.classList.toggle('en-guia', enGuia);
  const sub = st.subs[st.subs.length - 1];
  $('#main').innerHTML = enGuia ? vistaGuia() : sub ? (sub.tipo === 'tarjeta' ? vistaTarjeta(sub) : subAjuste(sub.k)) : VISTAS[st.tab]();
  document.querySelectorAll('.tabbar button').forEach(b => {
    const on = b.dataset.v === st.tab; b.classList.toggle('on', on); b.setAttribute('aria-current', on ? 'page' : 'false');
  });
}
function abrir(sub) { st.subs.push(sub); history.pushState({ n: st.subs.length }, ''); scrollTo(0, 0); render(); }
function atras() { if (st.subs.length) history.back(); }
addEventListener('popstate', () => { if (st.subs.length) { st.subs.pop(); render(); } });
function irTab(t) {
  const n = st.subs.length; st.subs = []; if (n) history.go(-n);
  st.tab = t; scrollTo(0, 0); render();
}

// ---------- Toast y hojas ----------
let toastTimer;
function toast(texto, accion, fn) {
  const e = $('#toast');
  e.innerHTML = `<span>${esc(texto)}</span>${accion ? `<button class="toast-btn">${esc(accion)}</button>` : ''}`;
  if (accion) e.querySelector('button').onclick = () => { e.classList.remove('show'); fn(); };
  e.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => e.classList.remove('show'), accion ? 5000 : 2800);
}
function abrirHoja(html) {
  const s = $('#sheet');
  s.innerHTML = `<div class="sheet-bg" data-a="sheet-cerrar"></div><div class="sheet-panel" role="dialog" aria-modal="true"><div class="grip"></div>${html}</div>`;
  s.hidden = false; requestAnimationFrame(() => s.classList.add('open'));
}
function cerrarHoja() { const s = $('#sheet'); s.classList.remove('open'); setTimeout(() => { s.hidden = true; }, 200); }
function confirmar({ titulo, texto, ok, peligro, onOk }) {
  abrirHoja(`<h2>${titulo}</h2><p>${texto}</p><button class="btn-primary ${peligro ? 'danger' : ''}" id="sheetOk">${ok}</button><button class="btn-sec full" data-a="sheet-cerrar">Cancelar</button>`);
  $('#sheetOk').onclick = () => { cerrarHoja(); onOk(); };
}

// Hoja de movimiento: datos completos, cuotas y categoría.
function hojaMovimiento(id, editandoCuotas = false) {
  const m = st.movs[id]; if (!m) return;
  const info = catInfo(m), q = st.cuotas[id];
  const puedeCuotas = m.tipo === 'credito' && m.moneda !== 'USD';
  const fecha = new Date(m.fecha).toLocaleString('es-CL', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  let cuotasHtml = '';
  if (puedeCuotas) {
    if (editandoCuotas) {
      const n = q?.n || 3, val = q?.valorCuota || Math.round(m.monto / n), pp = q?.primerPeriodo || 0;
      cuotasHtml = `<div class="form-cuotas">
        <div class="row gap2"><label class="field half"><span>Número de cuotas</span><select id="q-n" data-monto="${m.monto}">${Array.from({ length: 47 }, (_, i) => i + 2).map(k => `<option ${k === n ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
        <label class="field half"><span>Valor cuota</span><input id="q-val" inputmode="numeric" value="${val}"></label></div>
        <label class="field"><span>Primera cuota</span><select id="q-pp"><option value="0" ${pp === 0 ? 'selected' : ''}>En este período</option><option value="1" ${pp === 1 ? 'selected' : ''}>En el período siguiente</option>
          ${[2, 3, 4, 5, 6].map(k => `<option value="${k}" ${pp === k ? 'selected' : ''}>En ${k} meses</option>`).join('')}</select></label>
        <p class="help-inline">Con interés, la cuota es mayor que el monto dividido. Puedes editarla.</p>
        <div class="row gap2"><button class="btn-primary" data-a="cuotas-ok" data-id="${esc(id)}">Guardar cuotas</button><button class="btn-sec" data-a="mov" data-id="${esc(id)}">Cancelar</button></div></div>`;
    } else if (q) {
      cuotasHtml = `<p class="kv"><span>${q.n} cuotas de ${clp(q.valorCuota)}${q.primerPeriodo ? ` · desde ${q.primerPeriodo === 1 ? 'el período siguiente' : `en ${q.primerPeriodo} meses`}` : ''}</span></p>
        <div class="row gap3"><button class="link" data-a="cuotas-editar" data-id="${esc(id)}">Editar cuotas</button><button class="link danger" data-a="cuotas-quitar" data-id="${esc(id)}">Quitar cuotas</button></div>`;
    } else cuotasHtml = `<button class="link" data-a="cuotas-editar" data-id="${esc(id)}">Marcar en cuotas</button>`;
  }
  abrirHoja(`<h2>${esc(m.comercio)}</h2>
    <p class="sheet-amt ${m.tipo === 'abono' ? 'abono' : ''}">${m.tipo === 'abono' ? '+' : ''}${Amount(m.monto, 'grande', m.moneda)}${m.moneda === 'USD' && tc() ? ` <span class="muted">≈ ${clp(m.monto * tc())}</span>` : ''}</p>
    <dl class="datos">
      <div><dt>Origen</dt><dd>${OrigenNombre(origenDe(m))}</dd></div>
      <div><dt>Fecha</dt><dd>${cap(fecha)}</dd></div>
      <div><dt>Moneda</dt><dd>${m.moneda === 'USD' ? 'Dólares (US$)' : 'Pesos (CLP)'}</dd></div>
      ${m.asunto ? `<div><dt>Correo</dt><dd>${esc(m.asunto)}</dd></div>` : ''}
    </dl>
    ${puedeCuotas ? `<h3 class="sheet-sec">Cuotas</h3>${cuotasHtml}` : ''}
    ${m.tipo !== 'abono' ? `<h3 class="sheet-sec">Categoría ${info ? (info.m ? '<span class="muted">· manual</span>' : '<span class="muted">· puesta por IA ✦</span>') : ''}</h3>
      <div class="cat-grid">${CATEGORIAS.map(c => `<button class="cat-opt ${info?.c === c ? 'on' : ''}" data-a="set-cat" data-id="${esc(id)}" data-c="${c}" aria-pressed="${info?.c === c}">${c}</button>`).join('')}</div>
      ${info?.m ? `<button class="link" data-a="cat-ia" data-id="${esc(id)}">Dejar que la IA decida</button>` : ''}
      <p class="help-inline">La categoría se aplica a todas las compras de este comercio.</p>` : ''}
    <button class="btn-sec full" data-a="sheet-cerrar">Cerrar</button>`);
}
function hojaCategoria(c, origen, movsBase) {
  const movs = movsBase.filter(m => (categoriaDe(m) || 'Sin categoría') === c && (origen === 'todo' || origenDe(m) === origen));
  abrirHoja(`<h2>${esc(c)}</h2><p class="sheet-amt">${Totales(M.sumar(movs), 'grande')}</p>
    <p class="help-inline">${origen === 'todo' ? 'Todos los orígenes' : esc(nombreOrigen(origen))}. Toca un movimiento para ver o cambiar su categoría.</p>
    <ul class="list">${movs.map(m => TransactionRow(m, { conFecha: true })).join('')}</ul>
    <button class="btn-sec full" data-a="sheet-cerrar">Cerrar</button>`);
}
function hojaFiltroCategorias() {
  const presentes = [...new Set(lista().filter(enRango(rangoActual())).filter(m => m.tipo !== 'abono').map(m => categoriaDe(m) || 'Sin categoría'))];
  const todas = [...CATEGORIAS, 'Sin categoría'].filter(c => presentes.includes(c) || st.filtros.cats.includes(c));
  abrirHoja(`<h2>Filtrar por categoría</h2><p class="help-inline">Puedes elegir varias.</p>
    <div class="cat-grid">${todas.map(c => { const on = st.filtros.cats.includes(c); return `<button class="cat-opt ${on ? 'on' : ''}" data-a="toggle-cat" data-c="${esc(c)}" aria-pressed="${on}">${esc(c)}</button>`; }).join('') || '<p class="muted">No hay categorías en este período.</p>'}</div>
    <button class="btn-primary" data-a="sheet-cerrar">Listo</button>`);
}

// ---------- Eventos ----------
document.addEventListener('click', e => {
  const b = e.target.closest('[data-a], [data-v]');
  if (!b || b.disabled) return;
  if (b.dataset.v) return irTab(b.dataset.v);
  const d = b.dataset;
  switch (d.a) {
    case 'sync': return sincronizar();
    case 'atras': return atras();
    case 'ajuste': if (st.subs.at(-1)?.k === d.k) return; cerrarHoja(); return abrir({ tipo: 'ajuste', k: d.k || 'google' });
    case 'tarjeta': return abrir({ tipo: 'tarjeta', t: d.t, offset: 0 });
    case 'tj-offset': { const s = st.subs.at(-1); s.offset = Math.min(0, (s.offset || 0) + +d.d); return render(); }
    case 'periodo': st.periodo = { tipo: d.p, offset: 0 }; return render();
    case 'offset': st.periodo.offset = Math.min(0, st.periodo.offset + +d.d); return render();
    case 'ver-origen': st.filtros = { origenes: [d.o], usd: false, cats: [], q: '' }; return irTab('movimientos');
    case 'graf-origen': st.grafOrigen = d.o; return render();
    case 'ver-cat': {
      const sub = st.subs.at(-1);
      const base = sub?.tipo === 'tarjeta'
        ? lista().filter(m => m.tipo === 'credito' && m.tarjeta === sub.t && M.enRango(diaDe(m), M.rangoPeriodo(st.config.cierres[sub.t], M.sumarMeses(claveActualTarjeta(sub.t), sub.offset || 0))))
        : gastos(rangoActual());
      return hojaCategoria(d.c, d.o, base);
    }
    case 'filtro-todo': st.filtros = { origenes: [], usd: false, cats: [], q: '' }; return render();
    case 'filtro-origen': { const f = st.filtros.origenes; f.includes(d.o) ? f.splice(f.indexOf(d.o), 1) : f.push(d.o); return render(); }
    case 'filtro-usd': st.filtros.usd = !st.filtros.usd; return render();
    case 'filtro-cats': return hojaFiltroCategorias();
    case 'toggle-cat': { const f = st.filtros.cats; f.includes(d.c) ? f.splice(f.indexOf(d.c), 1) : f.push(d.c); render(); return hojaFiltroCategorias(); }
    case 'quitar-cat': st.filtros.cats = st.filtros.cats.filter(c => c !== d.c); return render();
    case 'mov': return hojaMovimiento(d.id);
    case 'set-cat': {
      const m = st.movs[d.id], k = claveComercio(m.comercio), antes = st.cats[k] ? { ...st.cats[k] } : null;
      st.cats[k] = { c: d.c, m: true }; guardar(); cerrarHoja(); render();
      return toast(`Guardado: ${d.c}`, 'Deshacer', () => { if (antes) st.cats[k] = antes; else delete st.cats[k]; guardar(); render(); });
    }
    case 'cat-ia': {
      const m = st.movs[d.id]; delete st.cats[claveComercio(m.comercio)]; guardar(); cerrarHoja(); render();
      toast(st.config.geminiKey ? 'La IA volverá a categorizar este comercio' : 'Quedó sin categoría. Activa la IA en Ajustes para categorizarlo.');
      return categorizar(true);
    }
    case 'cuotas-editar': return hojaMovimiento(d.id, true);
    case 'cuotas-ok': {
      const n = +$('#q-n').value, val = Math.round(+String($('#q-val').value).replace(/\D/g, '')), pp = +$('#q-pp').value;
      if (!val) { $('#q-val').focus(); return; }
      st.cuotas[d.id] = { n, valorCuota: val, primerPeriodo: pp }; guardar(); render(); return hojaMovimiento(d.id);
    }
    case 'cuotas-quitar': { const antes = st.cuotas[d.id]; delete st.cuotas[d.id]; guardar(); render(); hojaMovimiento(d.id); return toast('Cuotas quitadas', 'Deshacer', () => { st.cuotas[d.id] = antes; guardar(); render(); }); }
    case 'sheet-cerrar': return cerrarHoja();
    case 'color': st.config.colores[d.t] = d.c; guardar(); return render();
    case 'agregar': st.agregando = true; render(); return $('#nueva')?.focus();
    case 'agregar-ok': {
      const v = $('#nueva').value.trim();
      st.config.ocultas = st.config.ocultas.filter(x => x !== v);
      st.config.tarjetas[v] ??= ''; st.agregando = false; guardar(); return render();
    }
    case 'quitar-tarjeta': {
      const t = d.t, n = Object.values(st.movs).filter(m => m.tipo === 'credito' && m.tarjeta === t).length;
      return confirmar({
        titulo: `¿Quitar ${esc(nombreOrigen('tc:' + t))} •••• ${t}?`,
        texto: n ? `Tiene ${n} movimiento${n === 1 ? '' : 's'}. No se borran, pero pasarán a "Tarjeta sin identificar". Si vuelves a agregar estos 4 dígitos, se recuperan.` : 'No tiene movimientos guardados.',
        ok: 'Quitar tarjeta', peligro: true,
        onOk: () => { st.config.ocultas.push(t); delete st.config.tarjetas[t]; guardar(); render(); },
      });
    }
    case 'query-restaurar': st.config.query = QUERY_DEFECTO; return marcarGuardado('query');
    case 'desconectar': return desconectar();
    case 'categorizar': return categorizar(true);
    case 'tc-actualizar': return actualizarTC(true);
    case 'tc-auto': st.config.tipoCambio = null; guardar(); render(); return actualizarTC(true);
    case 'borrar': return confirmar({
      titulo: '¿Borrar todos los datos?',
      texto: 'Se borran de este teléfono los movimientos leídos, las categorías, las cuotas, los nombres y colores de tus tarjetas, el tipo de cambio y la conexión con Google y Gemini. Tus correos en Gmail no se tocan y puedes volver a leerlos.',
      ok: 'Borrar todo', peligro: true,
      onOk: () => { if (token) window.google?.accounts?.oauth2?.revoke?.(token, () => {}); localStorage.clear(); location.reload(); },
    });
    case 'guia-retomar': { const n = st.subs.length; st.subs = []; if (n) history.go(-n); st.guia = { paso: 1 }; scrollTo(0, 0); return render(); }
    case 'guia-sig': st.guia.paso++; scrollTo(0, 0); return render();
    case 'guia-ant': st.guia.paso--; return render();
    case 'guia-salir': case 'guia-fin': st.guia = null; st.config.guia = 'hecha'; guardar(); st.tab = 'resumen'; scrollTo(0, 0); return render();
  }
});
function marcarGuardado(id) {
  st.guardado = id; guardar(); render();
  setTimeout(() => { if (st.guardado === id) { st.guardado = ''; document.querySelector('.guardado')?.remove(); } }, 2500);
}
document.addEventListener('change', e => {
  const i = e.target, a = i.dataset.a, t = i.dataset.t;
  if (a === 'nombre') { st.config.tarjetas[t] = i.value.trim(); return marcarGuardado('nombre-' + t); }
  if (a === 'nombreCuenta') { st.config.nombreCuenta = i.value.trim(); return marcarGuardado('nombreCuenta'); }
  if (a === 'cierre') { if (i.value) st.config.cierres[t] = +i.value; else delete st.config.cierres[t]; return marcarGuardado('cierre-' + t); }
  if (a === 'pago') { if (i.value) st.config.pagos[t] = +i.value; else delete st.config.pagos[t]; return marcarGuardado('pago-' + t); }
  if (a === 'query') {
    if (!i.value.trim()) { $('#query-err').textContent = 'La búsqueda no puede quedar vacía.'; i.value = st.config.query; return; }
    st.config.query = i.value.trim(); return marcarGuardado('query');
  }
  if (a === 'clientId') {
    const id = limpiarClientId(i.value);
    if (id && !CLIENT_ID_OK.test(id)) return;
    st.config.clientId = id; st.config.desconectado = false; return marcarGuardado('clientId');
  }
  if (a === 'geminiKey') { st.config.geminiKey = i.value.trim(); if (st.guia) { guardar(); render(); } else marcarGuardado('geminiKey'); if (st.config.geminiKey) categorizar(true); return; }
  if (a === 'geminiModelSel') { if (i.value === 'otro') { st.config.geminiModel = ''; guardar(); return render(); } st.config.geminiModel = i.value; return marcarGuardado('geminiModel'); }
  if (a === 'geminiModel') { st.config.geminiModel = i.value.trim() || MODELOS_GEMINI[0]; return marcarGuardado('geminiModel'); }
  if (a === 'tc-manual') {
    if (!i.value.trim()) return;
    const v = parseFloat(i.value.replace(/\./g, '').replace(',', '.'));
    if (!v || v < 100 || v > 5000) { $('#tcm-err').textContent = 'Ingresa un valor entre 100 y 5.000 pesos.'; return; }
    st.config.tipoCambio = { valor: v, fecha: hoy(), fuente: 'manual', manual: true }; return marcarGuardado('tc');
  }
  if (i.id === 'q-n') { const val = $('#q-val'); if (val) val.value = Math.round(+i.dataset.monto / +i.value); }
});
// Validación en línea mientras se escribe (sin toasts).
document.addEventListener('input', e => {
  const i = e.target, a = i.dataset.a;
  if (a === 'buscar') { st.filtros.q = i.value; const pos = i.selectionStart; render(); const n = document.querySelector('[data-a=buscar]'); n.focus(); n.setSelectionRange(pos, pos); }
  if (a === 'clientId' || a === 'guia-clientId') {
    const id = limpiarClientId(i.value), ok = CLIENT_ID_OK.test(id);
    const err = $(a === 'clientId' ? '#clientId-err' : '#guia-err');
    if (err) { err.textContent = !id ? '' : ok ? 'Formato correcto ✓' : 'Debe verse como números-letras.apps.googleusercontent.com'; err.className = ok ? 'ok' : 'err-text'; }
    if (a === 'guia-clientId') { st.config.clientId = id; guardar(); const btn = document.querySelector('[data-a=guia-sig]'); if (btn) btn.disabled = !ok; }
  }
  if (a === 'nueva-input') {
    const v = i.value.trim(), ok = /^\d{4}$/.test(v), ya = tarjetas().includes(v);
    $('#nueva-err').textContent = v && !ok ? 'Deben ser 4 dígitos.' : ya ? 'Esa tarjeta ya está.' : '';
    document.querySelector('[data-a=agregar-ok]').disabled = !ok || ya;
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#sheet').hidden) cerrarHoja(); });
addEventListener('online', render);
addEventListener('offline', render);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !document.activeElement?.matches('input,select,textarea')) render(); });

// Deslizar hacia abajo para actualizar (atajo; también está el botón ↻ y la línea de estado).
(function pullToRefresh() {
  let y0 = null, dy = 0;
  const ind = $('#ptr');
  addEventListener('touchstart', e => { y0 = scrollY <= 0 && $('#sheet').hidden && !st.guia ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
  addEventListener('touchmove', e => {
    if (y0 === null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    ind.style.transform = `translate(-50%, ${Math.min(dy, 90) - 50}px) rotate(${dy * 3}deg)`;
    ind.classList.toggle('ready', dy > 70);
  }, { passive: true });
  addEventListener('touchend', () => { if (y0 !== null && dy > 70 && !st.sync.activo) sincronizar(); ind.style.transform = ''; ind.classList.remove('ready'); y0 = null; });
})();

// ---------- Gmail ----------
const CLIENT_ID_OK = /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/;
function limpiarClientId(v) { return String(v || '').replace(/[\s​-‏⁠﻿]/g, ''); }
class ErrorApp extends Error { constructor(code, msg, detalle = '') { super(msg); this.code = code; this.detalle = detalle; } }
let tokenClient, token = null;
(function () { const t = LS.get('tok', null); if (t && t.exp > Date.now() + 60000) token = t.v; })();
function tokenValido() { const t = LS.get('tok', null); return !!(token && t && t.exp > Date.now() + 60000); }
function pedirToken() {
  return new Promise((ok, err) => {
    st.config.clientId = limpiarClientId(st.config.clientId);
    if (!st.config.clientId) return err(new ErrorApp('clientId', 'Falta el Client ID de Google.'));
    if (!CLIENT_ID_OK.test(st.config.clientId)) return err(new ErrorApp('clientId', 'El Client ID no tiene el formato correcto.'));
    if (!window.google?.accounts?.oauth2) return err(new ErrorApp('otro', 'No cargó el inicio de sesión de Google. Revisa tu conexión.', 'Google Identity Services no disponible'));
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: st.config.clientId,
      scope: 'https://www.googleapis.com/auth/gmail.readonly',
      callback: r => {
        if (r.error) return err(/invalid_client|unauthorized_client|origin/i.test(r.error) ? new ErrorApp('clientId', 'Google no reconoce el Client ID o el origen autorizado.', r.error) : new ErrorApp('otro', 'Google no permitió conectar.', r.error));
        if (!google.accounts.oauth2.hasGrantedAllScopes(r, 'https://www.googleapis.com/auth/gmail.readonly'))
          return err(new ErrorApp('permiso', 'Falta el permiso para leer Gmail. Marca la casilla "Ver tus mensajes de correo".'));
        token = r.access_token;
        LS.set('tok', { v: token, exp: Date.now() + (+r.expires_in || 3600) * 1000 });
        ok(token);
      },
      error_callback: e => err(new ErrorApp('popup', 'Se cerró la ventana de Google antes de terminar.', e.type || e.message || '')),
    });
    tokenClient.requestAccessToken({ prompt: st.config.email ? '' : undefined, login_hint: st.config.email || undefined });
  });
}
async function gmail(path) {
  const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/' + path, { headers: { Authorization: 'Bearer ' + token } });
  if (r.status === 401) { token = null; localStorage.removeItem('tok'); throw new ErrorApp('sesion', 'Tu sesión de Google venció.'); }
  if (!r.ok) {
    let msg = ''; try { msg = (await r.json()).error.message; } catch {}
    if (r.status === 403 && /has not been used|disabled/i.test(msg)) throw new ErrorApp('api', 'La Gmail API no está habilitada en tu proyecto de Google Cloud.', msg);
    if (r.status === 403) { token = null; localStorage.removeItem('tok'); throw new ErrorApp('sesion', 'Gmail negó el acceso. Vuelve a conectar.', msg); }
    throw new ErrorApp('otro', 'No se pudo actualizar.', `Gmail ${r.status}${msg ? ': ' + msg : ''}`);
  }
  return r.json();
}
function b64(s) { const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/')); return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))); }
function cuerpoDe(payload) {
  let html = '', txt = '';
  (function rec(p) {
    if (p.body?.data) { if (p.mimeType === 'text/html') html += b64(p.body.data); else if (p.mimeType === 'text/plain') txt += b64(p.body.data); }
    (p.parts || []).forEach(rec);
  })(payload);
  return html || txt;
}
function paso(t) { st.sync.paso = t; document.querySelectorAll('.sync span:last-child').forEach(s => { s.textContent = t; }); }
async function sincronizar() {
  if (st.sync.activo) return;
  if (!navigator.onLine) { render(); return toast('Sin conexión'); }
  st.sync = { activo: true, paso: 'Conectando con Google…', error: null }; render();
  try {
    if (!tokenValido()) await pedirToken();
    if (!st.config.email) { try { st.config.email = (await gmail('profile')).emailAddress || ''; } catch {} }
    paso('Buscando correos del banco…');
    let ids = [], page = '';
    do {
      const r = await gmail(`messages?maxResults=100&q=${encodeURIComponent(st.config.query)}${page ? '&pageToken=' + page : ''}`);
      ids.push(...(r.messages || []).map(m => m.id)); page = r.nextPageToken;
    } while (page && ids.length < 1000);
    const nuevos = ids.filter(id => !st.vistos[id]), agregados = [];
    let i = 0;
    for (const id of nuevos) {
      paso(`Leyendo correo ${++i} de ${nuevos.length}…`);
      const m = await gmail(`messages/${id}?format=full`);
      const asunto = (m.payload.headers.find(h => h.name.toLowerCase() === 'subject') || {}).value || '';
      const mov = Parser.parsear({ id, asunto, cuerpo: cuerpoDe(m.payload), fechaCorreo: +m.internalDate });
      if (mov) { st.movs[id] = mov; agregados.push(id); }
      st.vistos[id] = true;
      if (i % 20 === 0) guardar();
    }
    st.config.lastSync = Date.now(); st.config.desconectado = false;
    guardar();
    st.sync = { activo: false, paso: '', error: null }; render();
    if (agregados.length && !st.guia) toast(`${agregados.length} movimiento${agregados.length === 1 ? '' : 's'} nuevo${agregados.length === 1 ? '' : 's'}`, 'Ver', () => {
      st.destacados = new Set(agregados); st.filtros = { origenes: [], usd: false, cats: [], q: '' }; st.periodo = { tipo: 'mes', offset: 0 }; irTab('movimientos');
    });
    categorizar();
  } catch (e) {
    guardar();
    const err = e instanceof ErrorApp ? { code: e.code, msg: e.message, detalle: e.detalle } : { code: 'otro', msg: 'No se pudo actualizar.', detalle: String(e.message || e) };
    st.sync = { activo: false, paso: '', error: err }; render();
  }
}
function desconectar() {
  if (token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(token, () => {});
  token = null; localStorage.removeItem('tok');
  st.config.desconectado = true; st.config.email = ''; guardar(); render();
  toast('Google desconectado. Tus datos siguen en el teléfono.');
}

// ---------- Tipo de cambio (dólar observado) ----------
async function actualizarTC(manual = false) {
  const x = st.config.tipoCambio;
  if (x?.manual && !manual) return;
  if (!manual && x && x.fecha === hoy()) return;
  if (!navigator.onLine) return;
  try {
    const r = await fetch('https://mindicador.cl/api/dolar');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json(), s = j.serie?.[0];
    if (!s?.valor) throw new Error('sin datos');
    st.config.tipoCambio = { valor: s.valor, fecha: M.diaLocal(s.fecha), fuente: 'BCCh vía mindicador.cl', manual: false };
    guardar(); render();
  } catch (e) {
    if (manual) { render(); const el = $('#tc-err'); if (el) el.textContent = `No se pudo obtener el dólar (${e.message}). Se mantiene el último valor; puedes ingresar uno manual.`; }
  }
}

// ---------- Categorías con IA (Gemini) ----------
function comerciosPendientes() {
  return [...new Set(Object.values(st.movs).filter(m => m.tipo !== 'abono' && m.comercio).map(m => claveComercio(m.comercio)))].filter(k => !st.cats[k]);
}
function iaEstado(msg, error = false, activo = false) { st.ia = { msg, error, activo }; if (st.subs.at(-1)?.k === 'ia' || !activo) render(); }
async function categorizar(manual = false) {
  const key = st.config.geminiKey;
  if (!key || st.ia.activo || !navigator.onLine) return;
  const pendientes = comerciosPendientes();
  if (!pendientes.length) { if (manual) iaEstado('Todo está categorizado.'); return; }
  const modelo = st.config.geminiModel || MODELOS_GEMINI[0];
  let hechos = 0;
  try {
    for (let i = 0; i < pendientes.length; i += 40) {
      const lote = pendientes.slice(i, i + 40);
      iaEstado(`Categorizando ${Math.min(i + lote.length, pendientes.length)} de ${pendientes.length} comercios…`, false, true);
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text:
            'Clasificas nombres de comercios de Chile tal como aparecen en notificaciones de compra con tarjeta del Banco de Chile. ' +
            'Pueden venir abreviados o con prefijos de procesadores de pago (MERPAGO*, MP*, PAYU*, DLO*, etc.: usa lo que sigue al prefijo). ' +
            'Ejemplos: LIDER, JUMBO, UNIMARC, TOTTUS -> Supermercado; COPEC, SHELL, ARAMCO -> Combustible; UBER EATS, RAPPI, PEDIDOSYA -> Delivery; ' +
            'UBER, CABIFY, RED MOVILIDAD, METRO -> Transporte; NETFLIX, SPOTIFY, GOOGLE, APPLE.COM -> Suscripciones; CRUZ VERDE, SALCOBRAND -> Salud; ' +
            'ENEL, AGUAS ANDINAS, ENTEL, VTR -> Servicios y cuentas. ' +
            'Si no reconoces el comercio, usa Otros. Responde una entrada por cada comercio recibido, con el texto del comercio exactamente igual.' }] },
          contents: [{ role: 'user', parts: [{ text: JSON.stringify(lote) }] }],
          generationConfig: {
            temperature: 0, responseMimeType: 'application/json',
            responseSchema: { type: 'ARRAY', items: { type: 'OBJECT', properties: { comercio: { type: 'STRING' }, categoria: { type: 'STRING', enum: CATEGORIAS } }, required: ['comercio', 'categoria'] } },
          },
        }),
      });
      if (!r.ok) {
        let msg = ''; try { msg = (await r.json()).error.message; } catch {}
        if (r.status === 429) throw new Error('Se alcanzó el límite gratuito de Gemini por ahora. Lo que falta se categoriza en la próxima actualización.');
        if (r.status === 400 && /api key/i.test(msg)) throw new Error('La API key de Gemini no es válida. Revísala.');
        if (r.status === 403) throw new Error('Gemini rechazó la API key.');
        if (r.status === 404) throw new Error(`El modelo "${modelo}" no está disponible. Elige otro.`);
        throw new Error(`Gemini respondió ${r.status}.`);
      }
      const data = await r.json();
      const texto = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '[]';
      let res = []; try { res = JSON.parse(texto); } catch {}
      const porNombre = Object.fromEntries(res.map(x => [claveComercio(x.comercio), x.categoria]));
      lote.forEach((k, j) => {
        const c = porNombre[k] || (res.length === lote.length ? res[j]?.categoria : null);
        if (c && CATEGORIAS.includes(c) && !st.cats[k]) { st.cats[k] = { c }; hechos++; }
      });
      guardar();
    }
    iaEstado(`Listo: ${hechos} comercios categorizados.`);
  } catch (e) {
    guardar(); iaEstado(e.message, true);
    if (manual) toast(e.message);
  }
}

// Solo para desarrollo y pruebas: cargarDemo() desde la consola del navegador.
function cargarDemo() {
  const f = (dias, h) => { const d = new Date(); d.setDate(d.getDate() - dias); const z = n => String(n).padStart(2, '0'); return `${z(d.getDate())}/${z(d.getMonth() + 1)}/${d.getFullYear()} ${h}`; };
  const tj = (monto, t, com, dd, h) => ['Compra con Tarjeta de Crédito', `compra por ${monto} con Tarjeta de Crédito ****${t} en ${com} el ${f(dd, h)}`];
  const cc = (monto, com, dd, h) => ['Cargo en Cuenta', `compra por ${monto} con cargo a Cuenta ****6309 en ${com} el ${f(dd, h)}`];
  [tj('$12.345', '4821', 'LIDER EXPRESS', 0, '13:10'), tj('$8.990', '7710', 'COPEC', 0, '09:05'), tj('US$ 15,99', '7710', 'NETFLIX.COM', 1, '02:00'),
   tj('$32.500', '4821', 'FALABELLA', 2, '18:40'), tj('$15.200', '4821', 'UBER EATS', 3, '21:15'), tj('US$ 29,98', '4821', 'STEAM', 4, '23:00'),
   cc('$45.000', 'TRANSFERENCIA A TERCEROS', 0, '11:00'), cc('$815', 'Red Movilidad San', 1, '07:30'), cc('$23.400', 'JUMBO', 5, '19:30')]
    .forEach(([asunto, cuerpo], i) => { const m = Parser.parsear({ id: 'demo' + i, asunto, cuerpo }); if (m) st.movs[m.id] = m; });
  st.config.tarjetas['4821'] ||= 'Visa'; st.config.tarjetas['7710'] ||= 'Mastercard';
  st.guia = null; guardar(); render();
}

// ---------- Íconos (Lucide, trazo 2) ----------
const svg = d => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONOS = {
  chev: svg('<path d="m6 9 6 6 6-6"/>'),
  chevR: svg('<path d="m9 6 6 6-6 6"/>'),
  chevL: svg('<path d="m15 6-6 6 6 6"/>'),
  refresh: svg('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>'),
  buscar: svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>'),
};

if ('serviceWorker' in navigator) {
  const habiaControlador = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (habiaControlador) location.reload(); });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
}
if (necesitaGuia()) st.guia = { paso: 1 };
render();
addEventListener('load', () => {
  actualizarTC();
  if (tokenValido() && navigator.onLine && !st.config.desconectado) sincronizar(); else categorizar();
});
