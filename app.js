// GastApp: todo se guarda en este dispositivo (localStorage). Nada sale a otro servidor
// salvo las llamadas de lectura a la API de Gmail con tu propia sesión de Google.
const APP_VERSION = '2.3.0';
const LS = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};

// Colores de identidad para tarjetas. Los valores reales (claro/oscuro) viven en index.html como tokens.
// Verde y rojo quedan fuera: están reservados para "apartado" y para errores.
const COLORES = [
  ['indigo', 'Índigo'], ['naranjo', 'Naranjo'], ['azul', 'Azul'], ['rosa', 'Rosa'],
  ['violeta', 'Violeta'], ['ambar', 'Ámbar'], ['pizarra', 'Pizarra'],
];

const st = {
  config: Object.assign({
    clientId: '',
    query: 'from:enviodigital@bancochile.cl newer_than:60d',
    tarjetas: {},      // { '9196': 'Visa' }  (nombre por últimos 4 dígitos)
    colores: {},       // { '9196': 'indigo' }
    email: '',         // cuenta de Gmail conectada
    lastSync: null,    // timestamp de la última sincronización correcta
    desconectado: false,
    geminiKey: '',     // API key de Google AI Studio (solo en este teléfono)
    geminiModel: 'gemini-3.5-flash-lite',
  }, LS.get('cfg', {})),
  cats: LS.get('cats', {}),           // comercio normalizado -> { c: categoría, m: true si la corregiste a mano }
  movs: LS.get('movs', {}),           // id -> movimiento (sin cambios)
  vistos: LS.get('vistos', {}),       // ids de correo ya revisados
  // 'YYYY-MM-DD' -> { '9196': montoApartado, ... }. Valor antiguo `true` = todo lo del día apartado.
  apartados: LS.get('apartados', {}),
  vista: 'hoy',
  dia: hoyISO(),
  mes: hoyISO().slice(0, 7),
  abiertas: new Set(),
  sync: { activo: false, paso: '', error: '' },
  ia: { activo: false, msg: '' },
  grafico: 'todo',
  ajuste: null,                       // subpantalla abierta en Ajustes                    // credito | cuenta | todo
};
function guardar() {
  LS.set('cfg', st.config); LS.set('movs', st.movs);
  LS.set('vistos', st.vistos); LS.set('apartados', st.apartados); LS.set('cats', st.cats);
}

// ---------- Utilidades ----------
function hoyISO(d = new Date()) {
  const z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
const diaDe = m => hoyISO(new Date(m.fecha));
const fechaLocal = iso => new Date(iso + 'T12:00');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const $ = s => document.querySelector(s);
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const sinPunto = s => s.replace(/\./g, '').replace(/,/g, '');
const fmtCLP = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });
const fmtUSD = new Intl.NumberFormat('es-CL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

function etiquetaDiaLarga(iso) { // "Martes 8 dic"
  const d = fechaLocal(iso);
  return cap(d.toLocaleDateString('es-CL', { weekday: 'long' })) + ' ' + d.getDate() + ' ' + sinPunto(d.toLocaleDateString('es-CL', { month: 'short' }));
}
function etiquetaDia(iso) { // "Hoy", "Ayer", "Lun 7 dic"
  const ayer = new Date(); ayer.setDate(ayer.getDate() - 1);
  if (iso === hoyISO()) return 'Hoy';
  if (iso === hoyISO(ayer)) return 'Ayer';
  const d = fechaLocal(iso);
  return cap(sinPunto(d.toLocaleDateString('es-CL', { weekday: 'short' }))) + ' ' + d.getDate() + ' ' + sinPunto(d.toLocaleDateString('es-CL', { month: 'short' }));
}
const etiquetaMes = mes => cap(fechaLocal(mes + '-01').toLocaleDateString('es-CL', { month: 'long', year: 'numeric' }).replace(' de ', ' '));
const hora = m => new Date(m.fecha).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function haceCuanto(ts) {
  const min = Math.round((Date.now() - ts) / 60000);
  if (min < 1) return 'recién';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  return h < 24 ? `hace ${h} h` : `el ${new Date(ts).toLocaleDateString('es-CL')}`;
}

// ---------- Componentes ----------
function Amount(valor, variante = 'normal', moneda = 'CLP') {
  const txt = moneda === 'USD' ? 'US$' + fmtUSD.format(valor) : fmtCLP.format(Math.round(valor));
  return `<span class="amt amt-${variante}">${txt}</span>`;
}
function colorDe(t) { return st.config.colores[t] || (t === '?' ? 'pizarra' : 'indigo'); }
function estiloTarjeta(t) { const c = colorDe(t); return `--c:var(--c-${c});--c-soft:var(--c-${c}-soft)`; }
function nombreTarjeta(t) {
  if (t === '?') return 'Sin identificar';
  const i = tarjetas().indexOf(t);
  return st.config.tarjetas[t] || `Tarjeta ${i >= 0 ? i + 1 : ''}`.trim();
}
function CardChip(t) {
  return `<span class="chip" style="${estiloTarjeta(t)}"><i class="dot"></i>${esc(nombreTarjeta(t))}${t !== '?' ? `<span class="digits">•••• ${t}</span>` : ''}</span>`;
}
function TransactionRow(m) {
  const cuenta = m.tipo !== 'credito';
  const estilo = cuenta ? '--c:var(--account);--c-soft:var(--account-soft)' : estiloTarjeta(m.tarjeta || '?');
  const signo = m.tipo === 'abono' ? '+' : '';
  const cat = m.tipo === 'abono' ? null : categoriaDe(m);
  const sub = m.tipo === 'abono' ? 'Abono' : cat ? `${CAT_ICONO[cat] || ''} ${cat}` : '<span class="sin-cat">Sin categoría</span>';
  return `<li class="tx" style="${estilo}" ${m.tipo === 'abono' ? '' : `data-a="cat" data-id="${esc(m.id)}" role="button" tabindex="0"`}><i class="tx-bar"></i>
    <div class="tx-main"><span class="tx-name">${esc(m.comercio)}</span><span class="tx-sub">${hora(m)} · ${sub}</span></div>
    <span class="tx-amt">${signo}${Amount(m.monto, 'normal', m.moneda)}</span></li>`;
}
function ProgressBar(valor, total) {
  const p = total > 0 ? Math.min(100, Math.round(valor / total * 100)) : 0;
  return `<div class="progress" role="progressbar" aria-valuenow="${p}" aria-valuemin="0" aria-valuemax="100"><div style="width:${p}%"></div></div>`;
}
function EmptyState(texto, icono = 'vacio') {
  return `<div class="empty">${ICONOS[icono]}<p>${texto}</p></div>`;
}
function DayHeader(iso, extra = '') {
  return `<h3 class="day-header"><span>${etiquetaDia(iso)}</span>${extra}</h3>`;
}
function Skeleton(n = 2) {
  return `<div class="skel skel-hero"></div>` + Array.from({ length: n }, () => '<div class="skel skel-card"></div>').join('');
}
function SyncStatus() {
  const s = st.sync, c = st.config;
  if (s.activo) return `<div class="sync"><span class="spinner"></span>${esc(s.paso || 'Sincronizando…')}</div>`;
  if (!navigator.onLine) return `<div class="banner">Sin conexión${c.lastSync ? ' · datos de las ' + new Date(c.lastSync).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : ''}</div>`;
  if (s.error) return `<div class="banner error"><span>${esc(s.error)}</span><button class="btn-sm" data-a="sync">Reintentar</button></div>`;
  if (!c.clientId || c.desconectado || !c.lastSync)
    return `<div class="banner"><span>Google desconectado. Conecta tu Gmail para leer tus compras.</span><button class="btn-sm" data-a="${c.clientId ? 'sync' : 'ir-ajustes'}">Conectar</button></div>`;
  return `<div class="sync">Actualizado ${haceCuanto(c.lastSync)}${tokenValido() ? '' : ' · desliza para actualizar'}</div>`;
}

// ---------- Datos derivados (solo lectura) ----------
function tarjetas() { return Object.keys(st.config.tarjetas); }
function registrarTarjetas() {
  // Toda tarjeta de crédito detectada en los correos pasa a la configuración con un color libre.
  let cambio = false;
  for (const m of Object.values(st.movs)) {
    if (m.tipo === 'credito' && m.tarjeta && !(m.tarjeta in st.config.tarjetas)) { st.config.tarjetas[m.tarjeta] = ''; cambio = true; }
  }
  for (const t of tarjetas()) {
    if (!st.config.colores[t]) {
      const usados = Object.values(st.config.colores);
      st.config.colores[t] = (COLORES.find(([k]) => !usados.includes(k)) || COLORES[0])[0];
      cambio = true;
    }
  }
  if (cambio) guardar();
}
const lista = () => Object.values(st.movs).sort((a, b) => b.fecha.localeCompare(a.fecha));
const credito = filtro => lista().filter(m => m.tipo === 'credito' && filtro(m));
function tarjetasCon(movs) { // tarjetas configuradas + "Sin identificar" si hay compras sin dígitos
  const ts = tarjetas();
  if (movs.some(m => !m.tarjeta)) ts.push('?');
  return ts;
}
function usado(dia, t) {
  return credito(m => diaDe(m) === dia && (m.tarjeta || '?') === t && m.moneda !== 'USD').reduce((s, m) => s + m.monto, 0);
}
function apartadoDe(dia, t) {
  const a = st.apartados[dia];
  if (a === true) return usado(dia, t); // formato antiguo: el día completo estaba apartado
  return (a && a[t]) || 0;
}
function estadoTarjeta(dia, t) {
  const u = usado(dia, t), a = apartadoDe(dia, t), pend = Math.max(0, u - a);
  const estado = u === 0 ? 'vacio' : a === 0 ? 'pendiente' : pend > 0 ? 'nuevo' : 'apartado';
  return { usado: u, apartado: Math.min(a, u), pendiente: pend, estado };
}
function diasConCompras(filtro) { return [...new Set(credito(filtro).map(diaDe))].sort().reverse(); }

// ---------- Acciones de apartar ----------
function normalizarDia(dia) {
  if (st.apartados[dia] === true) {
    const o = {}; for (const t of tarjetasCon(credito(m => diaDe(m) === dia))) o[t] = usado(dia, t);
    st.apartados[dia] = o;
  }
  st.apartados[dia] ??= {};
  return st.apartados[dia];
}
function apartar(dia, ts) {
  const antes = JSON.parse(JSON.stringify(st.apartados[dia] ?? null));
  const o = normalizarDia(dia);
  let monto = 0;
  for (const t of ts) { const e = estadoTarjeta(dia, t); monto += e.pendiente; o[t] = e.usado; }
  guardar();
  navigator.vibrate?.(10);
  render();
  toast(`Apartado ${fmtCLP.format(monto)}`, 'Deshacer', () => {
    if (antes === null) delete st.apartados[dia]; else st.apartados[dia] = antes;
    guardar(); render();
  });
}

// ---------- Pantallas ----------
function titulo(texto, extra = '') {
  return `<header class="screen-head"><div class="row"><h1>${texto}</h1>${extra}</div>${SyncStatus()}</header>`;
}

function vistaHoy() {
  const dia = st.dia, esHoy = dia === hoyISO();
  const movsDia = credito(m => diaDe(m) === dia);
  const ts = tarjetasCon(movsDia);
  const estados = Object.fromEntries(ts.map(t => [t, estadoTarjeta(dia, t)]));
  const pendiente = Object.values(estados).reduce((s, e) => s + e.pendiente, 0);
  const apartado = Object.values(estados).reduce((s, e) => s + e.apartado, 0);
  const totalUsado = Object.values(estados).reduce((s, e) => s + e.usado, 0);
  const usd = movsDia.filter(m => m.moneda === 'USD');
  const volver = esHoy ? '' : `<button class="btn-sm ghost" data-a="hoy">Volver a hoy</button>`;
  let html = titulo(etiquetaDiaLarga(dia), volver);

  if (st.sync.activo && !Object.keys(st.movs).length) return html + Skeleton(2);

  const listo = totalUsado > 0 && pendiente === 0;
  html += `<section class="hero ${listo ? 'hero-ok' : ''}">
    ${listo
      ? `<div class="hero-check">${ICONOS.check}</div><div class="hero-title">Todo apartado ✓</div><div class="hero-sub">${Amount(apartado, 'grande')} apartado ${esHoy ? 'hoy' : 'este día'}</div>`
      : `<div class="label">Por apartar ${esHoy ? 'hoy' : 'este día'}</div>${Amount(pendiente, 'hero')}
         ${apartado > 0 ? `<div class="hero-sub">Ya apartaste ${Amount(apartado, 'small')}</div>` : ''}`}
  </section>`;

  if (!movsDia.length) {
    html += EmptyState(`Sin compras con crédito ${esHoy ? 'hoy' : 'este día'}`);
  } else {
    html += '<div class="stack">' + ts.map(t => CardSummary(dia, t, estados[t], movsDia.filter(m => (m.tarjeta || '?') === t))).join('') + '</div>';
  }
  if (usd.length) {
    html += `<section class="usd"><h2 class="section-title">Compras en dólares <small>(no se suman al total en pesos)</small></h2>
      <ul class="list">${usd.map(TransactionRow).join('')}</ul></section>`;
  }
  // Botón principal fijo sobre la barra de pestañas.
  if (totalUsado > 0) {
    html += `<div class="fab-wrap"><button class="btn-primary" data-a="apartar-todo" ${pendiente ? '' : 'disabled'}>
      ${pendiente ? `Apartar todo (${fmtCLP.format(pendiente)})` : 'Todo apartado ✓'}</button></div>`;
  }
  return html;
}

function CardSummary(dia, t, e, movs) {
  const abierta = st.abiertas.has(t);
  const clp = movs.filter(m => m.moneda !== 'USD');
  let pie = '';
  if (e.estado === 'pendiente') pie = `<button class="btn-card" data-a="apartar" data-t="${t}">Apartar ${fmtCLP.format(e.pendiente)}</button>`;
  else if (e.estado === 'nuevo') pie = `<div class="nuevo">+${fmtCLP.format(e.pendiente)} nuevo por apartar</div><button class="btn-card" data-a="apartar" data-t="${t}">Apartar ${fmtCLP.format(e.pendiente)}</button>`;
  else if (e.estado === 'apartado') pie = `<div class="ok">${ICONOS.check} Apartado</div>`;
  return `<article class="card-sum estado-${e.estado}" style="${estiloTarjeta(t)}">
    <button class="card-head" data-a="toggle" data-t="${t}" aria-expanded="${abierta}">
      ${CardChip(t)}
      <span class="card-amt">${Amount(e.usado, 'grande')}</span>
      <span class="card-meta">${clp.length ? `${clp.length} compra${clp.length === 1 ? '' : 's'}` : 'Sin compras'} ${clp.length ? `<span class="chev">${ICONOS.chev}</span>` : ''}</span>
    </button>
    ${abierta && clp.length ? `<ul class="list inner">${clp.map(TransactionRow).join('')}</ul>` : ''}
    ${pie ? `<div class="card-foot">${pie}</div>` : ''}
  </article>`;
}

function selectorMes() {
  return `<div class="month-nav"><button class="icon-btn" data-a="mes" data-d="-1" aria-label="Mes anterior">‹</button>
    <span>${etiquetaMes(st.mes)}</span><button class="icon-btn" data-a="mes" data-d="1" aria-label="Mes siguiente" ${st.mes >= hoyISO().slice(0, 7) ? 'disabled' : ''}>›</button></div>`;
}

function vistaMes() {
  let html = titulo('Mes') + selectorMes();
  if (st.sync.activo && !Object.keys(st.movs).length) return html + Skeleton(2);
  const enMes = m => diaDe(m).startsWith(st.mes);
  const movs = credito(enMes);
  const dias = diasConCompras(enMes);
  const ts = tarjetasCon(movs);
  if (!movs.length) return html + EmptyState('Sin compras con crédito este mes') + GraficoCategorias();
  html += '<div class="stack">' + ts.map(t => {
    let u = 0, a = 0;
    for (const d of dias) { const e = estadoTarjeta(d, t); u += e.usado; a += e.apartado; }
    const usd = movs.filter(m => (m.tarjeta || '?') === t && m.moneda === 'USD').reduce((s, m) => s + m.monto, 0);
    const falta = u - a;
    return `<article class="card-sum mes" style="${estiloTarjeta(t)}">
      <div class="card-head static">${CardChip(t)}<span class="card-amt">${Amount(u, 'grande')}</span>
        <span class="card-meta">usado en el mes${usd ? ` · + ${Amount(usd, 'small', 'USD')}` : ''}</span></div>
      ${ProgressBar(a, u)}
      <div class="falta">${u === 0 ? '<span class="muted">Sin compras</span>' : falta > 0 ? `Te falta apartar <b>${fmtCLP.format(falta)}</b>` : '<span class="ok">Al día ✓</span>'}</div>
    </article>`;
  }).join('') + '</div>';

  html += GraficoCategorias();
  html += '<h2 class="section-title">Por día</h2><ul class="list days">' + dias.map(d => {
    const es = ts.map(t => [t, estadoTarjeta(d, t)]).filter(([, e]) => e.usado > 0);
    const pend = es.reduce((s, [, e]) => s + e.pendiente, 0);
    return `<li><button class="day-row ${pend ? 'pend' : 'done'}" data-a="ir-dia" data-dia="${d}">
      <span class="day-name">${etiquetaDia(d)}</span>
      <span class="day-cards">${es.map(([t, e]) => `<span class="mini" style="${estiloTarjeta(t)}"><i class="dot"></i>${fmtCLP.format(e.usado)}</span>`).join('')}</span>
      <span class="day-state">${pend ? `<span class="badge-pend">Pendiente ${fmtCLP.format(pend)}</span>` : `<span class="ok">${ICONOS.check}</span>`}</span>
    </button></li>`;
  }).join('') + '</ul>';
  return html;
}

function vistaCuenta() {
  let html = titulo('Cuenta corriente') + selectorMes();
  if (st.sync.activo && !Object.keys(st.movs).length) return html + Skeleton(1);
  const movs = lista().filter(m => m.tipo !== 'credito' && diaDe(m).startsWith(st.mes));
  const gastos = movs.filter(m => m.tipo === 'cuenta').reduce((s, m) => s + m.monto, 0);
  const abonos = movs.filter(m => m.tipo === 'abono').reduce((s, m) => s + m.monto, 0);
  html += `<section class="hero account"><div class="label">Gastos del mes</div>${Amount(gastos, 'hero')}
    ${abonos ? `<div class="hero-sub">Abonos ${Amount(abonos, 'small')}</div>` : ''}</section>`;
  if (!movs.length) return html + EmptyState('Sin movimientos de la cuenta este mes');
  const grupos = {};
  for (const m of movs) (grupos[diaDe(m)] ??= []).push(m);
  html += Object.entries(grupos).map(([d, ms]) => {
    const total = ms.filter(m => m.tipo === 'cuenta').reduce((s, m) => s + m.monto, 0);
    return DayHeader(d, `<span class="muted">${fmtCLP.format(total)}</span>`) + `<ul class="list">${ms.map(TransactionRow).join('')}</ul>`;
  }).join('');
  return html;
}

const SUBAJUSTES = { tarjetas: 'Tarjetas', google: 'Cuenta Google', ia: 'Categorías con IA', datos: 'Datos y privacidad' };
function vistaAjustes() {
  if (st.ajuste && SUBAJUSTES[st.ajuste]) return subAjuste(st.ajuste);
  const c = st.config, ts = tarjetas(), r = resumenCategorias();
  const conectado = c.clientId && !c.desconectado && c.lastSync;
  const nombres = ts.map(t => nombreTarjeta(t)).join(', ');
  const fila = (k, icono, sub, extra = '') => `<button class="menu-item" data-a="sub" data-s="${k}">
    <span class="menu-icon ${k}">${ICONOS[icono]}</span>
    <span class="menu-text"><span>${SUBAJUSTES[k]}</span><small>${sub}</small></span>${extra}<span class="menu-chev">${ICONOS.chevR}</span></button>`;
  return titulo('Ajustes') + `
  <div class="group menu">
    ${fila('tarjetas', 'tarjeta', ts.length ? `${ts.length} tarjeta${ts.length === 1 ? '' : 's'} · ${esc(nombres)}` : 'Aún no hay tarjetas')}
    ${fila('google', 'google', conectado ? esc(c.email || 'Conectada') : 'No conectada', `<i class="estado-dot ${conectado ? 'on' : ''}" aria-label="${conectado ? 'Conectada' : 'No conectada'}"></i>`)}
    ${fila('ia', 'chispa', c.geminiKey ? `Activa · ${r.hechos} comercios categorizados` : 'Sin configurar')}
  </div>
  <div class="group menu">${fila('datos', 'escudo', 'Qué se guarda y borrar datos')}</div>
  <p class="version">GastApp v${APP_VERSION}</p>`;
}

function subAjuste(k) {
  const c = st.config;
  const head = `<header class="screen-head sub"><button class="back" data-a="atras" aria-label="Volver a Ajustes">${ICONOS.chevL}<span>Ajustes</span></button>
    <h1>${SUBAJUSTES[k]}</h1></header>`;
  if (k === 'tarjetas') {
    const ts = tarjetas();
    return head + `<p class="help">Las tarjetas se detectan solas por sus últimos 4 dígitos. Ponles un nombre y un color para reconocerlas en toda la app.</p>
    ${ts.map(t => `<div class="group"><div class="group-item tarjeta" style="${estiloTarjeta(t)}">
      <div class="row">${CardChip(t)}</div>
      <label class="field"><span>Nombre</span><input data-a="nombre" data-t="${t}" value="${esc(c.tarjetas[t])}" placeholder="Ej: Visa, Mastercard" autocomplete="off"></label>
      <div class="field"><span>Color</span></div>
      <div class="swatches" role="radiogroup" aria-label="Color de identidad">
        ${COLORES.map(([ck, n]) => `<button class="swatch ${colorDe(t) === ck ? 'on' : ''}" style="--s:var(--c-${ck})" data-a="color" data-t="${t}" data-c="${ck}" role="radio" aria-checked="${colorDe(t) === ck}" aria-label="${n}"></button>`).join('')}
      </div></div></div>`).join('<div class="sep"></div>') || '<div class="group"><div class="group-item muted">Tus tarjetas aparecerán aquí cuando lleguen compras.</div></div>'}
    <h2 class="group-title">Agregar a mano</h2>
    <div class="group"><div class="group-item"><label class="field"><span>Últimos 4 dígitos</span><input id="nueva" data-a="nueva" inputmode="numeric" maxlength="4" placeholder="1234"></label></div></div>`;
  }
  if (k === 'google') {
    const conectado = c.clientId && !c.desconectado && c.lastSync;
    return head + SyncStatus() + `
    <div class="group">
      <div class="group-item row between"><span>Estado</span><span class="${conectado ? 'ok' : 'muted'}">${conectado ? 'Conectada' : 'No conectada'}</span></div>
      ${c.email ? `<div class="group-item row between"><span>Correo</span><span class="muted trunc">${esc(c.email)}</span></div>` : ''}
      ${c.lastSync ? `<div class="group-item row between"><span>Última sincronización</span><span class="muted">${haceCuanto(c.lastSync)}</span></div>` : ''}
    </div>
    <div class="group actions">
      <button class="group-item link" data-a="reconectar">${conectado ? 'Reconectar' : 'Conectar'}</button>
      ${conectado ? '<button class="group-item link danger" data-a="desconectar">Desconectar</button>' : ''}
    </div>
    <h2 class="group-title">Avanzado</h2>
    <div class="group">
      <div class="group-item"><label class="field"><span>Client ID de Google (OAuth)</span><input id="clientId" data-a="clientId" value="${esc(c.clientId)}" placeholder="xxxx.apps.googleusercontent.com" autocomplete="off"></label></div>
      <div class="group-item"><label class="field"><span>Búsqueda en Gmail</span><input data-a="query" value="${esc(c.query)}"></label></div>
    </div>
    <p class="help">GastApp solo tiene permiso de lectura y solo busca los correos del banco. Desconectar no borra tus datos del teléfono.</p>`;
  }
  if (k === 'ia') {
    const r = resumenCategorias();
    return head + `<p class="help">Gemini clasifica cada comercio en una categoría para que veas en qué gastas. Si una queda mal, toca la compra y corrígela: la app lo recuerda.</p>
    <div class="group">
      <div class="group-item row between"><span>Categorizados</span><span class="muted">${r.hechos} comercios</span></div>
      <div class="group-item row between"><span>Pendientes</span><span class="muted">${r.pendientes}</span></div>
      ${st.ia.activo || st.ia.msg ? `<div class="group-item ${st.ia.error ? 'err-text' : 'muted'}">${st.ia.activo ? '<span class="spinner"></span> ' : ''}${esc(st.ia.msg)}</div>` : ''}
    </div>
    <div class="group actions"><button class="group-item link" data-a="categorizar" ${c.geminiKey && !st.ia.activo && r.pendientes ? '' : 'disabled'}>Categorizar ahora</button></div>
    <h2 class="group-title">Conexión con Gemini</h2>
    <div class="group">
      <div class="group-item"><label class="field"><span>API key</span><input type="password" data-a="geminiKey" value="${esc(c.geminiKey)}" placeholder="Pega aquí tu API key" autocomplete="off"></label></div>
      <div class="group-item"><label class="field"><span>Modelo</span><input data-a="geminiModel" value="${esc(c.geminiModel)}" autocomplete="off"></label></div>
      <details class="group-item guia"><summary>Cómo obtener tu API key gratis</summary>
        <ol>
          <li>Entra a <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> con tu cuenta de Google.</li>
          <li>Toca <b>Create API key</b> (Crear clave). Si te pide un proyecto, elige el mismo de GastApp o crea uno nuevo.</li>
          <li>Copia la clave y pégala arriba. Se guarda solo en este teléfono.</li>
        </ol>
      </details>
    </div>
    <p class="help">A Gemini solo se envía el nombre del comercio, nunca montos, tarjetas ni tu correo. En el plan gratuito Google puede usar esos textos para mejorar sus productos.</p>`;
  }
  // datos
  const n = Object.keys(st.movs).length;
  return head + `<div class="group">
      <div class="group-item row between"><span>Movimientos guardados</span><span class="muted">${n}</span></div>
      <div class="group-item row between"><span>Días marcados como apartados</span><span class="muted">${Object.keys(st.apartados).length}</span></div>
    </div>
    <p class="help">Todo se guarda solo en este teléfono. GastApp no tiene servidor: lee Gmail directamente con tu sesión de Google y, si activas la IA, envía a Gemini solo nombres de comercio.</p>
    <div class="group actions"><button class="group-item link danger" data-a="borrar">Borrar todos los datos</button></div>`;
}

// ---------- Render ----------
const VISTAS = { hoy: vistaHoy, mes: vistaMes, cuenta: vistaCuenta, ajustes: vistaAjustes };
function render() {
  registrarTarjetas();
  $('#main').innerHTML = VISTAS[st.vista]();
  document.body.dataset.vista = st.vista;
  document.querySelectorAll('.tabbar button').forEach(b => {
    const on = b.dataset.v === st.vista; b.classList.toggle('on', on); b.setAttribute('aria-current', on ? 'page' : 'false');
  });
}

// ---------- Toast y hoja inferior ----------
let toastTimer;
function toast(texto, accion, fn) {
  const e = $('#toast');
  e.innerHTML = `<span>${esc(texto)}</span>${accion ? `<button class="toast-btn">${esc(accion)}</button>` : ''}`;
  if (accion) e.querySelector('button').onclick = () => { fn(); e.classList.remove('show'); };
  e.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => e.classList.remove('show'), accion ? 5000 : 2800);
}
function sheet({ titulo, texto, confirmar, peligro, onOk }) {
  const s = $('#sheet');
  s.innerHTML = `<div class="sheet-bg" data-a="sheet-cerrar"></div><div class="sheet-panel" role="dialog" aria-modal="true">
    <div class="grip"></div><h2>${titulo}</h2><p>${texto}</p>
    <button class="btn-primary ${peligro ? 'danger' : ''}" id="sheetOk">${confirmar}</button>
    <button class="btn-sec full" data-a="sheet-cerrar">Cancelar</button></div>`;
  s.hidden = false; requestAnimationFrame(() => s.classList.add('open'));
  $('#sheetOk').onclick = () => { cerrarSheet(); onOk(); };
}
function cerrarSheet() { const s = $('#sheet'); s.classList.remove('open'); setTimeout(() => { s.hidden = true; }, 200); }

// ---------- Eventos ----------
document.addEventListener('click', e => {
  const b = e.target.closest('[data-a], [data-v]');
  if (!b || b.disabled) return;
  if (b.dataset.v) { if (st.ajuste) { st.ajuste = null; if (history.state?.ajuste) history.back(); } st.vista = b.dataset.v; if (st.vista === 'hoy') st.dia = hoyISO(); window.scrollTo(0, 0); return render(); }
  const t = b.dataset.t;
  switch (b.dataset.a) {
    case 'sync': case 'reconectar': return sincronizar(b.dataset.a === 'reconectar');
    case 'ir-ajustes': return abrirAjuste(b.dataset.s || 'google');
    case 'sub': return abrirAjuste(b.dataset.s);
    case 'atras': return history.state?.ajuste ? history.back() : (st.ajuste = null, render());
    case 'hoy': st.dia = hoyISO(); return render();
    case 'toggle': st.abiertas.has(t) ? st.abiertas.delete(t) : st.abiertas.add(t); return render();
    case 'apartar': return apartar(st.dia, [t]);
    case 'apartar-todo': return apartar(st.dia, tarjetasCon(credito(m => diaDe(m) === st.dia)));
    case 'ir-dia': st.dia = b.dataset.dia; st.vista = 'hoy'; window.scrollTo(0, 0); return render();
    case 'mes': {
      const d = fechaLocal(st.mes + '-01'); d.setMonth(d.getMonth() + +b.dataset.d);
      st.mes = hoyISO(d).slice(0, 7); return render();
    }
    case 'color': st.config.colores[t] = b.dataset.c; guardar(); return render();
    case 'desconectar': return desconectar();
    case 'borrar': return sheet({
      titulo: '¿Borrar todos los datos?',
      texto: 'Se borran de este teléfono las compras y cargos leídos, los días marcados como apartados, los nombres y colores de tus tarjetas y la conexión con Google. Tus correos en Gmail no se tocan y puedes volver a sincronizarlos.',
      confirmar: 'Borrar todo', peligro: true,
      onOk: () => { if (token) google.accounts?.oauth2?.revoke?.(token); localStorage.clear(); location.reload(); },
    });
    case 'sheet-cerrar': return cerrarSheet();
    case 'cat': return sheetCategoria(st.movs[b.dataset.id]);
    case 'set-cat': {
      st.cats[claveComercio(b.dataset.k)] = { c: b.dataset.c, m: true }; guardar(); cerrarSheet(); render();
      return toast(`Guardado: ${b.dataset.k} → ${b.dataset.c}`);
    }
    case 'ver-cat': return sheetDetalleCategoria(b.dataset.c);
    case 'grafico': st.grafico = b.dataset.g; return render();
    case 'categorizar': return categorizar(true);
  }
});
document.addEventListener('change', e => {
  const i = e.target, a = i.dataset.a;
  if (a === 'nombre') { st.config.tarjetas[i.dataset.t] = i.value.trim(); guardar(); toast('Nombre guardado'); }
  if (a === 'geminiKey') { st.config.geminiKey = i.value.trim(); guardar(); render(); if (st.config.geminiKey) categorizar(true); }
  if (a === 'geminiModel') { st.config.geminiModel = i.value.trim() || 'gemini-3.5-flash-lite'; guardar(); toast('Modelo guardado'); }
  if (a === 'query') { st.config.query = i.value.trim(); guardar(); toast('Búsqueda guardada'); }
  if (a === 'nueva' && /^\d{4}$/.test(i.value.trim())) { st.config.tarjetas[i.value.trim()] ??= ''; guardar(); render(); }
  if (a === 'clientId') {
    const id = limpiarClientId(i.value);
    if (id && !CLIENT_ID_OK.test(id)) return toast('Ese Client ID no tiene el formato esperado (números-letras.apps.googleusercontent.com)');
    st.config.clientId = id; st.config.desconectado = false; guardar(); render(); toast('Client ID guardado');
  }
});
document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.tx[data-a]')) { e.preventDefault(); e.target.click(); } });
function abrirAjuste(k) {
  st.vista = 'ajustes'; st.ajuste = k; history.pushState({ ajuste: k }, ''); window.scrollTo(0, 0); render();
}
// El botón Atrás del teléfono cierra la subpantalla de Ajustes.
window.addEventListener('popstate', () => { if (st.ajuste) { st.ajuste = null; render(); } });
window.addEventListener('online', render);
window.addEventListener('offline', render);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (st.vista === 'hoy' && st.dia !== hoyISO()) st.dia = hoyISO(); render(); } });

// Deslizar hacia abajo para actualizar.
(function pullToRefresh() {
  let y0 = null, dy = 0;
  const ind = $('#ptr');
  addEventListener('touchstart', e => { y0 = scrollY <= 0 && !$('#sheet').classList.contains('open') ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
  addEventListener('touchmove', e => {
    if (y0 === null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    ind.style.transform = `translate(-50%, ${Math.min(dy, 90) - 50}px) rotate(${dy * 3}deg)`;
    ind.classList.toggle('ready', dy > 70);
  }, { passive: true });
  addEventListener('touchend', () => {
    if (y0 !== null && dy > 70 && !st.sync.activo) sincronizar();
    ind.style.transform = ''; ind.classList.remove('ready'); y0 = null;
  });
})();

// ---------- Gmail ----------
const CLIENT_ID_OK = /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/;
// Quita espacios, saltos de línea y caracteres invisibles que a veces se cuelan al copiar desde el teléfono.
function limpiarClientId(v) { return String(v || '').replace(/[\s​-‏⁠﻿]/g, ''); }
// El token de acceso (1 hora, solo lectura) se guarda para poder sincronizar al abrir la app sin ventana de Google.
let tokenClient, token = null;
(function () { const t = LS.get('tok', null); if (t && t.exp > Date.now() + 60000) token = t.v; })();
function tokenValido() { const t = LS.get('tok', null); return !!(token && t && t.exp > Date.now() + 60000); }
function pedirToken(forzar) {
  return new Promise((ok, err) => {
    st.config.clientId = limpiarClientId(st.config.clientId);
    if (!st.config.clientId) return err(new Error('Falta el Client ID de Google en Ajustes.'));
    if (!CLIENT_ID_OK.test(st.config.clientId)) return err(new Error('El Client ID guardado no tiene el formato correcto. Revísalo en Ajustes.'));
    if (!window.google?.accounts?.oauth2) return err(new Error('No cargó el inicio de sesión de Google. Revisa tu conexión.'));
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: st.config.clientId,
      scope: 'https://www.googleapis.com/auth/gmail.readonly',
      callback: r => {
        if (r.error) return err(new Error('Google: ' + r.error));
        if (!google.accounts.oauth2.hasGrantedAllScopes(r, 'https://www.googleapis.com/auth/gmail.readonly'))
          return err(new Error('No diste permiso para leer Gmail. Reintenta y marca la casilla "Ver tus mensajes de correo".'));
        token = r.access_token;
        LS.set('tok', { v: token, exp: Date.now() + (+r.expires_in || 3600) * 1000 });
        ok(token);
      },
      error_callback: e => err(new Error('Inicio de sesión cancelado o bloqueado: ' + (e.type || e.message || 'error'))),
    });
    tokenClient.requestAccessToken({ prompt: forzar ? 'select_account' : (st.config.email ? '' : undefined), login_hint: st.config.email || undefined });
  });
}
async function gmail(path) {
  const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/' + path, { headers: { Authorization: 'Bearer ' + token } });
  if (r.status === 401) { token = null; localStorage.removeItem('tok'); throw new Error('La sesión de Google expiró. Toca Reintentar.'); }
  if (!r.ok) {
    let msg = ''; try { msg = (await r.json()).error.message; } catch {}
    if (r.status === 403 && /has not been used|disabled/i.test(msg)) throw new Error('La Gmail API no está habilitada en tu proyecto de Google Cloud.');
    if (r.status === 403) { token = null; localStorage.removeItem('tok'); throw new Error('Gmail negó el acceso (403): ' + msg); }
    throw new Error('Gmail respondió ' + r.status + (msg ? ': ' + msg : ''));
  }
  return r.json();
}
function b64(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}
function cuerpoDe(payload) {
  let html = '', txt = '';
  (function rec(p) {
    if (p.body?.data) { if (p.mimeType === 'text/html') html += b64(p.body.data); else if (p.mimeType === 'text/plain') txt += b64(p.body.data); }
    (p.parts || []).forEach(rec);
  })(payload);
  return html || txt;
}
function paso(t) { st.sync.paso = t; const s = $('.sync'); if (s) s.lastChild.textContent = t; }
async function sincronizar(forzarCuenta = false) {
  if (st.sync.activo) return;
  if (!navigator.onLine) { render(); return toast('Sin conexión'); }
  st.sync = { activo: true, paso: 'Conectando con Google…', error: '' }; render();
  try {
    if (forzarCuenta || !tokenValido()) await pedirToken(forzarCuenta);
    if (!st.config.email || forzarCuenta) { try { st.config.email = (await gmail('profile')).emailAddress || ''; } catch {} }
    paso('Buscando correos del banco…');
    let ids = [], page = '';
    do {
      const r = await gmail(`messages?maxResults=100&q=${encodeURIComponent(st.config.query)}${page ? '&pageToken=' + page : ''}`);
      ids.push(...(r.messages || []).map(m => m.id)); page = r.nextPageToken;
    } while (page && ids.length < 500);
    const nuevos = ids.filter(id => !st.vistos[id]);
    let agregados = 0, i = 0;
    for (const id of nuevos) {
      paso(`Leyendo correo ${++i} de ${nuevos.length}…`);
      const m = await gmail(`messages/${id}?format=full`);
      const asunto = (m.payload.headers.find(h => h.name.toLowerCase() === 'subject') || {}).value || '';
      const mov = Parser.parsear({ id, asunto, cuerpo: cuerpoDe(m.payload), fechaCorreo: +m.internalDate });
      if (mov) { st.movs[id] = mov; agregados++; }
      st.vistos[id] = true;
    }
    st.config.lastSync = Date.now(); st.config.desconectado = false;
    guardar();
    st.sync = { activo: false, paso: '', error: '' }; render();
    if (agregados) toast(`${agregados} movimiento${agregados === 1 ? '' : 's'} nuevo${agregados === 1 ? '' : 's'}`);
    categorizar();
  } catch (e) {
    guardar();
    st.sync = { activo: false, paso: '', error: e.message }; render();
  }
}
function desconectar() {
  if (token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(token, () => {});
  token = null; localStorage.removeItem('tok');
  st.config.desconectado = true; st.config.email = ''; guardar(); render();
  toast('Google desconectado. Tus datos siguen en el teléfono.');
}

// Solo para desarrollo y pruebas (ya no aparece en la app): cargarDemo() desde la consola.
function cargarDemo() {
  const hoy = new Date(), z = n => String(n).padStart(2, '0');
  const f = (dias, h) => { const d = new Date(hoy); d.setDate(d.getDate() - dias); return `${z(d.getDate())}/${z(d.getMonth() + 1)}/${d.getFullYear()} ${h}`; };
  const ejemplos = [
    ['Compra con Tarjeta de Crédito', `compra por $12.345 con Tarjeta de Crédito ****4821 en LIDER EXPRESS el ${f(0, '13:10')}`],
    ['Compra con Tarjeta de Crédito', `compra por $8.990 con Tarjeta de Crédito ****7710 en COPEC el ${f(0, '09:05')}`],
    ['Compra con Tarjeta de Crédito', `compra por US$ 15,99 con Tarjeta de Crédito ****7710 en NETFLIX.COM el ${f(1, '02:00')}`],
    ['Compra con Tarjeta de Crédito', `compra por $32.500 con Tarjeta de Crédito ****4821 en FALABELLA el ${f(2, '18:40')}`],
    ['Cargo en Cuenta', `compra por $45.000 con cargo a Cuenta ****6309 en TRANSFERENCIA A TERCEROS el ${f(0, '11:00')}`],
    ['Cargo en Cuenta', `compra por $815 con cargo a Cuenta ****6309 en Red Movilidad San el ${f(1, '07:30')}`],
  ];
  ejemplos.forEach(([asunto, cuerpo], i) => { const m = Parser.parsear({ id: 'demo' + i, asunto, cuerpo }); if (m) st.movs[m.id] = m; });
  st.config.tarjetas['4821'] ||= 'Tarjeta A (ejemplo)'; st.config.tarjetas['7710'] ||= 'Tarjeta B (ejemplo)';
  guardar(); st.vista = 'hoy'; st.dia = hoyISO(); render(); toast('Datos de ejemplo cargados');
}

// ---------- Categorías con IA (Gemini) ----------
const CATEGORIAS = ['Supermercado', 'Comida y restaurantes', 'Delivery', 'Transporte', 'Combustible', 'Suscripciones',
  'Compras', 'Salud', 'Servicios y cuentas', 'Entretención', 'Viajes', 'Educación', 'Hogar', 'Transferencias', 'Otros'];
const CAT_ICONO = { 'Supermercado': '🛒', 'Comida y restaurantes': '🍽️', 'Delivery': '🛵', 'Transporte': '🚌', 'Combustible': '⛽',
  'Suscripciones': '🔁', 'Compras': '🛍️', 'Salud': '💊', 'Servicios y cuentas': '🧾', 'Entretención': '🎬', 'Viajes': '✈️',
  'Educación': '🎓', 'Hogar': '🏠', 'Transferencias': '↔️', 'Otros': '📦' };
const claveComercio = s => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();
function categoriaDe(m) { const x = st.cats[claveComercio(m.comercio)]; return x ? x.c : null; }
function comerciosPendientes() {
  return [...new Set(Object.values(st.movs).filter(m => m.tipo !== 'abono' && m.comercio).map(m => claveComercio(m.comercio)))].filter(k => !st.cats[k]);
}
function resumenCategorias() {
  const todos = new Set(Object.values(st.movs).filter(m => m.tipo !== 'abono' && m.comercio).map(m => claveComercio(m.comercio)));
  const pendientes = comerciosPendientes().length;
  return { hechos: todos.size - pendientes, pendientes };
}
function iaEstado(msg, error = false, activo = false) { st.ia = { msg, error, activo }; if (st.vista === 'ajustes' || !activo) render(); }

// Envía a Gemini solo nombres de comercio (en lotes) y guarda la categoría por comercio, una sola vez.
async function categorizar(manual = false) {
  const key = st.config.geminiKey;
  if (!key || st.ia.activo || !navigator.onLine) return;
  const pendientes = comerciosPendientes();
  if (!pendientes.length) { if (manual) iaEstado('Todo está categorizado.'); return; }
  const modelo = st.config.geminiModel || 'gemini-3.5-flash-lite';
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
            temperature: 0,
            responseMimeType: 'application/json',
            responseSchema: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
              comercio: { type: 'STRING' }, categoria: { type: 'STRING', enum: CATEGORIAS } }, required: ['comercio', 'categoria'] } },
          },
        }),
      });
      if (!r.ok) {
        let msg = ''; try { msg = (await r.json()).error.message; } catch {}
        if (r.status === 429) throw new Error('Se alcanzó el límite gratuito de Gemini por ahora. Lo que falta se categoriza en la próxima sincronización.');
        if (r.status === 400 && /api key/i.test(msg)) throw new Error('La API key de Gemini no es válida. Revísala.');
        if (r.status === 403) throw new Error('Gemini rechazó la API key (403). ' + msg);
        if (r.status === 404) throw new Error(`El modelo "${modelo}" no existe o ya no está disponible. Cambia el modelo.`);
        throw new Error(`Gemini respondió ${r.status}${msg ? ': ' + msg : ''}`);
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
    guardar();
    iaEstado(e.message, true);
    if (manual || st.vista !== 'ajustes') toast(e.message);
  }
}

function sheetCategoria(m) {
  if (!m) return;
  const actual = categoriaDe(m);
  const s = $('#sheet');
  s.innerHTML = `<div class="sheet-bg" data-a="sheet-cerrar"></div><div class="sheet-panel" role="dialog" aria-modal="true">
    <div class="grip"></div><h2>${esc(m.comercio)}</h2>
    <p>Elige la categoría. Se aplicará a todas las compras de este comercio.</p>
    <div class="cat-grid">${CATEGORIAS.map(c => `<button class="cat-opt ${c === actual ? 'on' : ''}" data-a="set-cat" data-k="${esc(m.comercio)}" data-c="${c}" aria-pressed="${c === actual}">
      <span aria-hidden="true">${CAT_ICONO[c]}</span>${c}</button>`).join('')}</div>
    <button class="btn-sec full" data-a="sheet-cerrar">Cancelar</button></div>`;
  s.hidden = false; requestAnimationFrame(() => s.classList.add('open'));
}

// Movimientos que entran al gráfico según el filtro: crédito, cuenta corriente o todo (solo CLP, sin abonos).
function movsGrafico(filtro = st.grafico) {
  return lista().filter(m => diaDe(m).startsWith(st.mes) && m.moneda !== 'USD' &&
    (filtro === 'credito' ? m.tipo === 'credito' : filtro === 'cuenta' ? m.tipo === 'cuenta' : m.tipo !== 'abono'));
}
const serieDe = m => m.tipo === 'credito' ? (m.tarjeta || '?') : 'cuenta';
const estiloSerie = k => k === 'cuenta' ? '--c:var(--account);--c-soft:var(--account-soft)' : estiloTarjeta(k);
const nombreSerie = k => k === 'cuenta' ? 'Cuenta corriente' : nombreTarjeta(k);
const chipSerie = k => k === 'cuenta' ? `<span class="chip" style="${estiloSerie(k)}"><i class="dot"></i>Cuenta corriente</span>` : CardChip(k);

// Barras horizontales por categoría, segmentadas por tarjeta (su color) y cuenta corriente (teal).
function GraficoCategorias() {
  const filtros = [['todo', 'Todo'], ['credito', 'Crédito'], ['cuenta', 'Cuenta cte.']];
  const control = `<div class="seg" role="tablist" aria-label="Qué gastos mostrar">${filtros.map(([k, n]) =>
    `<button role="tab" aria-selected="${st.grafico === k}" class="${st.grafico === k ? 'on' : ''}" data-a="grafico" data-g="${k}">${n}</button>`).join('')}</div>`;
  const movs = movsGrafico();
  const titulo = `<h2 class="section-title">En qué gastaste</h2>`;
  if (!movs.length) return titulo + `<section class="chart">${control}<p class="muted chart-empty">Sin gastos para mostrar este mes.</p></section>`;
  const grupos = {};
  for (const m of movs) {
    const c = categoriaDe(m) || 'Sin categoría', k = serieDe(m);
    grupos[c] ??= { total: 0, por: {} };
    grupos[c].total += m.monto; grupos[c].por[k] = (grupos[c].por[k] || 0) + m.monto;
  }
  const filas = Object.entries(grupos).sort((a, b) => (a[0] === 'Sin categoría') - (b[0] === 'Sin categoría') || b[1].total - a[1].total);
  const max = Math.max(...filas.map(([, g]) => g.total));
  const total = movs.reduce((s, m) => s + m.monto, 0);
  // Orden fijo de series: tarjetas en su orden de configuración, luego sin identificar, luego cuenta.
  const series = [...tarjetas(), '?', 'cuenta'].filter(k => movs.some(m => serieDe(m) === k));
  const leyenda = series.length > 1 ? `<div class="legend">${series.map(chipSerie).join('')}</div>` : '';
  const aviso = !st.config.geminiKey && grupos['Sin categoría']
    ? `<button class="hint" data-a="ir-ajustes" data-s="ia">Agrega tu API key de Gemini en Ajustes para categorizar automáticamente ›</button>` : '';
  return titulo + `<section class="chart">${control}
    <div class="chart-total"><span class="muted">Total ${{ todo: 'del mes', credito: 'con crédito', cuenta: 'cuenta corriente' }[st.grafico]}</span> ${Amount(total, 'normal')}</div>
    ${leyenda}
    <ul class="bars">${filas.map(([c, g]) => `<li><button class="bar-row" data-a="ver-cat" data-c="${esc(c)}"
        aria-label="${esc(c)}: ${fmtCLP.format(g.total)}, ${Math.round(g.total / total * 100)}%. ${series.filter(k => g.por[k]).map(k => `${nombreSerie(k)} ${fmtCLP.format(g.por[k])}`).join(', ')}">
      <span class="bar-label"><span aria-hidden="true">${CAT_ICONO[c] || '❔'}</span> ${esc(c)}</span>
      <span class="bar-val">${fmtCLP.format(g.total)} <span class="muted">· ${Math.round(g.total / total * 100)}%</span></span>
      <span class="bar-track" style="width:${Math.max(2, g.total / max * 100)}%">${series.filter(k => g.por[k]).map(k =>
        `<i style="${estiloSerie(k)};flex:${g.por[k]}"></i>`).join('')}</span>
    </button></li>`).join('')}</ul>${aviso}
  </section>`;
}

function sheetDetalleCategoria(c) {
  const movs = movsGrafico().filter(m => (categoriaDe(m) || 'Sin categoría') === c);
  const s = $('#sheet');
  s.innerHTML = `<div class="sheet-bg" data-a="sheet-cerrar"></div><div class="sheet-panel tall" role="dialog" aria-modal="true">
    <div class="grip"></div><h2>${CAT_ICONO[c] || ''} ${esc(c)} · ${fmtCLP.format(movs.reduce((x, m) => x + m.monto, 0))}</h2>
    <p>${etiquetaMes(st.mes)} · toca un movimiento para cambiar su categoría.</p>
    <ul class="list">${movs.map(m => TransactionRow(m).replace('<span class="tx-sub">', `<span class="tx-sub">${etiquetaDia(diaDe(m))} · ${m.tipo === 'cuenta' ? 'Cuenta cte. · ' : ''}`)).join('')}</ul>
    <button class="btn-sec full" data-a="sheet-cerrar">Cerrar</button></div>`;
  s.hidden = false; requestAnimationFrame(() => s.classList.add('open'));
}

// ---------- Íconos ----------
const svg = d => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONOS = {
  check: svg('<path d="M20 6 9 17l-5-5"/>'),
  chev: svg('<path d="m6 9 6 6 6-6"/>'),
  chevR: svg('<path d="m9 6 6 6-6 6"/>'),
  chevL: svg('<path d="m15 6-6 6 6 6"/>'),
  tarjeta: svg('<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>'),
  google: svg('<path d="M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/><path d="m22 6-10 7L2 6"/>'),
  chispa: svg('<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>'),
  escudo: svg('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>'),
  vacio: svg('<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M2 10h20"/><path d="M6 15h4"/>'),
};

if ('serviceWorker' in navigator) {
  // Cuando se instala una versión nueva, recarga una vez para no mezclar archivos viejos y nuevos.
  const habiaControlador = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (habiaControlador) location.reload(); });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
}
render();
// Al abrir la app: sincroniza sola si la sesión de Google sigue vigente.
addEventListener('load', () => {
  if (tokenValido() && navigator.onLine && !st.config.desconectado) sincronizar(); else categorizar();
});
