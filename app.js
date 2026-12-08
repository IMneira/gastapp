// GastApp: todo se guarda en este dispositivo (localStorage). Nada sale a otro servidor
// salvo las llamadas de lectura a la API de Gmail con tu propia sesión de Google.
const LS = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};
const st = {
  config: LS.get('cfg', {
    clientId: '',
    query: 'from:enviodigital@bancochile.cl newer_than:60d',
    tarjetas: {}, // { '4821': 'Visa Signature' }
  }),
  movs: LS.get('movs', {}),          // id -> movimiento
  vistos: LS.get('vistos', {}),      // ids de correo ya revisados
  apartados: LS.get('apartados', {}), // 'YYYY-MM-DD' -> true
  vista: 'hoy',
  dia: hoyISO(),
};
function guardar() {
  LS.set('cfg', st.config); LS.set('movs', st.movs);
  LS.set('vistos', st.vistos); LS.set('apartados', st.apartados);
}
function hoyISO(d = new Date()) {
  const z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
const clp = n => '$' + Math.round(n).toLocaleString('es-CL');
const fmt = m => m.moneda === 'USD' ? 'US$' + m.monto.toFixed(2) : clp(m.monto);
const nombreTarjeta = t => t ? (st.config.tarjetas[t] || `Tarjeta ****${t}`) : 'Tarjeta sin identificar';
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const $ = s => document.querySelector(s);

function lista() {
  return Object.values(st.movs).sort((a, b) => b.fecha.localeCompare(a.fecha));
}
function delDia(dia, tipo) { return lista().filter(m => hoyISO(new Date(m.fecha)) === dia && (!tipo || m.tipo === tipo)); }
function delMes(mes, tipo) { return lista().filter(m => hoyISO(new Date(m.fecha)).startsWith(mes) && (!tipo || m.tipo === tipo)); }

function porTarjeta(movs) {
  const g = {};
  for (const m of movs) {
    const k = m.tarjeta || '?';
    g[k] ??= { clp: 0, usd: 0, n: 0 };
    g[k][m.moneda === 'USD' ? 'usd' : 'clp'] += m.monto; g[k].n++;
  }
  // Asegura que las tarjetas configuradas siempre aparezcan.
  for (const t of Object.keys(st.config.tarjetas)) g[t] ??= { clp: 0, usd: 0, n: 0 };
  return g;
}

function filaMov(m) {
  const hora = new Date(m.fecha).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const etiqueta = m.tipo === 'credito' ? nombreTarjeta(m.tarjeta) : m.tipo === 'abono' ? 'Abono' : 'Cuenta corriente';
  return `<li class="mov ${m.tipo}"><div><b>${esc(m.comercio)}</b><small>${esc(etiqueta)} · ${hora}</small></div>
    <span>${m.tipo === 'abono' ? '+' : ''}${fmt(m)}</span></li>`;
}

function tarjetasHTML(g) {
  return Object.entries(g).map(([t, v]) => `<div class="card">
    <div class="card-name">${esc(nombreTarjeta(t === '?' ? null : t))}</div>
    <div class="card-amt">${clp(v.clp)}</div>
    ${v.usd ? `<div class="card-usd">+ US$${v.usd.toFixed(2)}</div>` : ''}
    <small>${v.n} compra${v.n === 1 ? '' : 's'}</small></div>`).join('') || '<p class="vacio">Sin compras.</p>';
}

function vistaHoy() {
  const credito = delDia(st.dia, 'credito');
  const total = credito.filter(m => m.moneda !== 'USD').reduce((s, m) => s + m.monto, 0);
  const apartado = !!st.apartados[st.dia];
  const cuenta = delDia(st.dia).filter(m => m.tipo !== 'credito');
  return `
    <div class="fecha"><button data-dia="-1">‹</button><input type="date" id="dia" value="${st.dia}"><button data-dia="1">›</button></div>
    <section class="hero ${apartado ? 'ok' : ''}">
      <small>Crédito usado ${st.dia === hoyISO() ? 'hoy' : 'este día'} · apartar</small>
      <div class="big">${clp(total)}</div>
      <button id="apartar" class="${apartado ? 'sec' : ''}">${apartado ? '✓ Apartado (deshacer)' : 'Marcar como apartado'}</button>
    </section>
    <div class="cards">${tarjetasHTML(porTarjeta(credito))}</div>
    <h3>Compras con tarjeta</h3><ul>${credito.map(filaMov).join('') || '<p class="vacio">Nada este día.</p>'}</ul>
    <h3>Cuenta corriente</h3><ul>${cuenta.map(filaMov).join('') || '<p class="vacio">Nada este día.</p>'}</ul>`;
}

function vistaMes() {
  const mes = st.dia.slice(0, 7);
  const credito = delMes(mes, 'credito');
  const dias = {};
  for (const m of credito) if (m.moneda !== 'USD') { const d = hoyISO(new Date(m.fecha)); dias[d] = (dias[d] || 0) + m.monto; }
  const pendiente = Object.entries(dias).filter(([d]) => !st.apartados[d]).reduce((s, [, v]) => s + v, 0);
  const total = Object.values(dias).reduce((s, v) => s + v, 0);
  return `
    <section class="hero"><small>Crédito usado en ${mes}</small><div class="big">${clp(total)}</div>
      <small>Pendiente de apartar: <b>${clp(pendiente)}</b></small></section>
    <div class="cards">${tarjetasHTML(porTarjeta(credito))}</div>
    <h3>Por día</h3><ul>${Object.entries(dias).sort().reverse().map(([d, v]) =>
      `<li class="mov" data-ir="${d}"><div><b>${d}</b><small>${st.apartados[d] ? '✓ apartado' : 'pendiente'}</small></div><span>${clp(v)}</span></li>`).join('') || '<p class="vacio">Sin compras este mes.</p>'}</ul>`;
}

function vistaCuenta() {
  const mes = st.dia.slice(0, 7);
  const movs = delMes(mes).filter(m => m.tipo !== 'credito');
  const gastos = movs.filter(m => m.tipo === 'cuenta').reduce((s, m) => s + m.monto, 0);
  const abonos = movs.filter(m => m.tipo === 'abono').reduce((s, m) => s + m.monto, 0);
  return `<section class="hero"><small>Gastos de cuenta corriente en ${mes}</small><div class="big">${clp(gastos)}</div>
    <small>Abonos: ${clp(abonos)}</small></section>
    <ul>${movs.map(filaMov).join('') || '<p class="vacio">Sin movimientos.</p>'}</ul>`;
}

function vistaAjustes() {
  const detectadas = [...new Set(lista().filter(m => m.tarjeta && m.tipo === 'credito').map(m => m.tarjeta).concat(Object.keys(st.config.tarjetas)))];
  return `
    <h3>Conexión con Gmail</h3>
    <label>Client ID de Google (OAuth)<input id="clientId" value="${esc(st.config.clientId)}" placeholder="xxxx.apps.googleusercontent.com"></label>
    ${st.config.clientId ? `<p class="vacio">ID en uso: termina en <b>…${esc(st.config.clientId.slice(-40))}</b> (${st.config.clientId.length} caracteres)</p>` : ''}
    <label>Búsqueda en Gmail<input id="query" value="${esc(st.config.query)}"></label>
    <h3>Nombres de tus tarjetas</h3>
    ${detectadas.map(t => `<label>****${t}<input data-tarjeta="${t}" value="${esc(st.config.tarjetas[t] || '')}" placeholder="Ej: Visa, Mastercard"></label>`).join('') || '<p class="vacio">Aparecerán aquí cuando lleguen compras.</p>'}
    <label>Agregar tarjeta (últimos 4 dígitos)<input id="nueva" inputmode="numeric" maxlength="4"></label>
    <button id="guardarCfg">Guardar</button>
    <h3>Probar con un correo</h3>
    <textarea id="pegado" rows="5" placeholder="Pega aquí el texto de un correo del banco"></textarea>
    <button id="probar" class="sec">Probar y agregar</button>
    <pre id="resPrueba"></pre>
    <h3>Datos</h3>
    <button id="demo" class="sec">Cargar datos de ejemplo</button>
    <button id="borrar" class="danger">Borrar todo</button>`;
}

function render() {
  const vistas = { hoy: vistaHoy, mes: vistaMes, cuenta: vistaCuenta, ajustes: vistaAjustes };
  $('#main').innerHTML = vistas[st.vista]();
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === st.vista));
}

function estado(t, error) { const e = $('#estado'); e.textContent = t; e.className = error ? 'error' : ''; e.hidden = false; }
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('show'); setTimeout(() => e.classList.remove('show'), 2800); }

document.addEventListener('click', e => {
  const b = e.target.closest('button, [data-ir]');
  if (!b) return;
  if (b.dataset.v) { st.vista = b.dataset.v; return render(); }
  if (b.dataset.ir) { st.dia = b.dataset.ir; st.vista = 'hoy'; return render(); }
  if (b.dataset.dia) { const d = new Date(st.dia + 'T12:00'); d.setDate(d.getDate() + +b.dataset.dia); st.dia = hoyISO(d); return render(); }
  switch (b.id) {
    case 'apartar': st.apartados[st.dia] ? delete st.apartados[st.dia] : (st.apartados[st.dia] = true); guardar(); return render();
    case 'sync': return sincronizar();
    case 'guardarCfg': {
      const id = limpiarClientId($('#clientId').value);
      if (id && !CLIENT_ID_OK.test(id)) { toast('Ese Client ID no tiene el formato esperado (números-letras.apps.googleusercontent.com)'); return; }
      st.config.clientId = id;
      st.config.query = $('#query').value.trim();
      document.querySelectorAll('[data-tarjeta]').forEach(i => { st.config.tarjetas[i.dataset.tarjeta] = i.value.trim(); });
      const n = $('#nueva').value.trim(); if (/^\d{4}$/.test(n)) st.config.tarjetas[n] ??= '';
      guardar(); render(); return toast('Guardado');
    }
    case 'probar': {
      const r = Parser.parsear({ asunto: '', cuerpo: $('#pegado').value });
      $('#resPrueba').textContent = r ? JSON.stringify(r, null, 2) : 'No reconocí un movimiento en este texto.';
      if (r) { st.movs[r.id] = r; guardar(); }
      return;
    }
    case 'demo': cargarDemo(); return;
    case 'borrar': if (confirm('¿Borrar todos los datos de este dispositivo?')) { localStorage.clear(); location.reload(); } return;
  }
});
document.addEventListener('change', e => { if (e.target.id === 'dia') { st.dia = e.target.value || hoyISO(); render(); } });

// ---------- Gmail ----------
const CLIENT_ID_OK = /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/;
// Quita espacios, saltos de línea y caracteres invisibles que a veces se cuelan al copiar desde el teléfono.
function limpiarClientId(v) { return String(v || '').replace(/[\s\u200B-\u200F\u2060\uFEFF]/g, ''); }
let tokenClient, token;
function pedirToken() {
  return new Promise((ok, err) => {
    st.config.clientId = limpiarClientId(st.config.clientId);
    if (!st.config.clientId) return err(new Error('Falta el Client ID en Ajustes (toca Guardar después de pegarlo).'));
    if (!CLIENT_ID_OK.test(st.config.clientId)) return err(new Error('El Client ID guardado no tiene el formato correcto. Revísalo en Ajustes.'));
    if (!window.google?.accounts?.oauth2) return err(new Error('No cargó el inicio de sesión de Google. Revisa tu conexión.'));
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: st.config.clientId,
      scope: 'https://www.googleapis.com/auth/gmail.readonly',
      callback: r => {
        if (r.error) return err(new Error('Google: ' + r.error));
        if (!google.accounts.oauth2.hasGrantedAllScopes(r, 'https://www.googleapis.com/auth/gmail.readonly'))
          return err(new Error('No diste permiso para leer Gmail. Sincroniza de nuevo y marca la casilla "Ver tus mensajes de correo".'));
        ok(token = r.access_token);
      },
      error_callback: e => err(new Error('Inicio de sesión cancelado o bloqueado: ' + (e.type || e.message || 'error'))),
    });
    tokenClient.requestAccessToken({ prompt: token ? '' : undefined });
  });
}
async function gmail(path) {
  const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/' + path, { headers: { Authorization: 'Bearer ' + token } });
  if (r.status === 401) { token = null; throw new Error('La sesión de Google expiró. Sincroniza de nuevo.'); }
  if (!r.ok) {
    let msg = ''; try { msg = (await r.json()).error.message; } catch {}
    if (r.status === 403 && /has not been used|disabled/i.test(msg)) throw new Error('La Gmail API no está habilitada en tu proyecto de Google Cloud. Habilítala en APIs y servicios → Biblioteca → Gmail API.');
    if (r.status === 403) { token = null; throw new Error('Gmail negó el acceso (403): ' + msg); }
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
async function sincronizar() {
  const btn = $('#sync'); btn.disabled = true; btn.textContent = '…';
  try {
    estado('Iniciando sesión con Google…');
    if (!token) await pedirToken();
    estado('Buscando correos del banco…');
    let ids = [], page = '';
    do {
      const r = await gmail(`messages?maxResults=100&q=${encodeURIComponent(st.config.query)}${page ? '&pageToken=' + page : ''}`);
      ids.push(...(r.messages || []).map(m => m.id)); page = r.nextPageToken;
    } while (page && ids.length < 500);
    const nuevos = ids.filter(id => !st.vistos[id]);
    let agregados = 0;
    let i = 0;
    for (const id of nuevos) {
      estado(`Leyendo correo ${++i} de ${nuevos.length}…`);
      const m = await gmail(`messages/${id}?format=full`);
      const asunto = (m.payload.headers.find(h => h.name.toLowerCase() === 'subject') || {}).value || '';
      const mov = Parser.parsear({ id, asunto, cuerpo: cuerpoDe(m.payload), fechaCorreo: +m.internalDate });
      if (mov) { st.movs[id] = mov; agregados++; }
      st.vistos[id] = true;
    }
    guardar(); render();
    estado(`Listo: ${ids.length} correos encontrados, ${nuevos.length} nuevos, ${agregados} movimientos agregados. ${new Date().toLocaleTimeString('es-CL')}`);
  } catch (e) { estado('⚠ ' + e.message, true); }
  finally { btn.disabled = false; btn.textContent = '↻'; }
}

function cargarDemo() {
  const hoy = new Date(), z = n => String(n).padStart(2, '0');
  const f = (dias, h) => { const d = new Date(hoy); d.setDate(d.getDate() - dias); return `${z(d.getDate())}/${z(d.getMonth() + 1)}/${d.getFullYear()} ${h}`; };
  const ejemplos = [
    ['Compra con Tarjeta de Crédito', `compra por $12.345 con Tarjeta de Crédito ****4821 en LIDER EXPRESS el ${f(0, '13:10')}`],
    ['Compra con Tarjeta de Crédito', `compra por $8.990 con Tarjeta de Crédito ****7710 en COPEC el ${f(0, '09:05')}`],
    ['Compra con Tarjeta de Crédito', `compra por US$ 15,99 con Tarjeta de Crédito ****7710 en NETFLIX.COM el ${f(1, '02:00')}`],
    ['Compra con Tarjeta de Crédito', `compra por $32.500 con Tarjeta de Crédito ****4821 en FALABELLA el ${f(2, '18:40')}`],
    ['Cargo en Cuenta', `cargo en tu Cuenta Corriente por $45.000 Transferencia a Terceros el ${f(0, '11:00')}`],
    ['Compra con Tarjeta de Débito', `compra por $3.200 con Tarjeta de Débito en JUMBO el ${f(1, '19:30')}`],
  ];
  ejemplos.forEach(([asunto, cuerpo], i) => { const m = Parser.parsear({ id: 'demo' + i, asunto, cuerpo }); if (m) st.movs[m.id] = m; });
  st.config.tarjetas['4821'] ||= 'Tarjeta A (ejemplo)'; st.config.tarjetas['7710'] ||= 'Tarjeta B (ejemplo)';
  guardar(); st.vista = 'hoy'; render(); toast('Datos de ejemplo cargados');
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
render();
