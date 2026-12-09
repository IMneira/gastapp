// Cálculos puros de GastApp (sin DOM ni localStorage), probados en test/modelo.test.js.
// Fechas de día como texto local 'YYYY-MM-DD'; períodos de facturación por clave 'YYYY-MM' (mes en que cierran).
(function (root) {
  const z = n => String(n).padStart(2, '0');
  const iso = (y, m, d) => `${y}-${z(m)}-${z(d)}`; // m de 1 a 12
  const partes = s => s.split('-').map(Number);
  const diasDelMes = (y, m) => new Date(y, m, 0).getDate();
  function diaLocal(fecha) { const d = new Date(fecha); return iso(d.getFullYear(), d.getMonth() + 1, d.getDate()); }
  function sumarDias(dia, n) { const [y, m, d] = partes(dia); const x = new Date(y, m - 1, d + n); return iso(x.getFullYear(), x.getMonth() + 1, x.getDate()); }
  function sumarMeses(clave, n) { const [y, m] = partes(clave); const x = new Date(y, m - 1 + n, 1); return `${x.getFullYear()}-${z(x.getMonth() + 1)}`; }
  function difMeses(a, b) { const [ya, ma] = partes(a), [yb, mb] = partes(b); return (ya - yb) * 12 + (ma - mb); }

  // ---------- Origen ----------
  // tc:4821 (tarjeta), tc:? (tarjeta sin identificar u oculta), cc (cuenta corriente). Los abonos son de la cuenta pero no son gasto.
  function origenDe(m, ocultas = []) {
    if (m.tipo === 'credito') return 'tc:' + (m.tarjeta && !ocultas.includes(m.tarjeta) ? m.tarjeta : '?');
    return 'cc';
  }
  const esGasto = m => m.tipo === 'credito' || m.tipo === 'cuenta';

  // ---------- Totales por moneda ----------
  function sumar(movs) {
    const t = { clp: 0, usd: 0 };
    for (const m of movs) t[m.moneda === 'USD' ? 'usd' : 'clp'] += m.monto;
    t.usd = Math.round(t.usd * 100) / 100;
    return t;
  }
  const equivalente = (t, tc) => (t.usd && !tc ? null : t.clp + t.usd * (tc || 0));

  // ---------- Período de facturación ----------
  const cierreEn = (y, m, cierre) => Math.min(cierre, diasDelMes(y, m));
  // Clave 'YYYY-MM' del período al que pertenece un día. Sin cierre: mes calendario.
  function periodoDe(cierre, dia) {
    const [y, m, d] = partes(dia);
    if (!cierre || d <= cierreEn(y, m, cierre)) return `${y}-${z(m)}`;
    return sumarMeses(`${y}-${z(m)}`, 1);
  }
  // Rango de un período: desde el día siguiente al cierre anterior hasta el cierre, inclusive.
  function rangoPeriodo(cierre, clave) {
    const [y, m] = partes(clave);
    if (!cierre) return { inicio: iso(y, m, 1), fin: iso(y, m, diasDelMes(y, m)) };
    const [ya, ma] = partes(sumarMeses(clave, -1));
    return { inicio: sumarDias(iso(ya, ma, cierreEn(ya, ma, cierre)), 1), fin: iso(y, m, cierreEn(y, m, cierre)) };
  }
  const enRango = (dia, r) => dia >= r.inicio && dia <= r.fin;
  function diasHasta(desde, hasta) { const [a, b] = [desde, hasta].map(s => { const [y, m, d] = partes(s); return Date.UTC(y, m - 1, d); }); return Math.round((b - a) / 864e5); }

  // ---------- Rangos de Resumen: hoy, semana (lunes a domingo) y mes calendario ----------
  function rangoResumen(tipo, offset, hoy) {
    if (tipo === 'hoy') { const d = sumarDias(hoy, offset); return { inicio: d, fin: d }; }
    if (tipo === 'semana') {
      const [y, m, d] = partes(hoy); const dow = (new Date(y, m - 1, d).getDay() + 6) % 7;
      const inicio = sumarDias(hoy, -dow + offset * 7); return { inicio, fin: sumarDias(inicio, 6) };
    }
    const clave = sumarMeses(hoy.slice(0, 7), offset); const [y, m] = partes(clave);
    return { inicio: iso(y, m, 1), fin: iso(y, m, diasDelMes(y, m)) };
  }

  // ---------- Cuotas ----------
  // cuotas[id] = { n, valorCuota, primerPeriodo } con primerPeriodo = cuántos períodos después del de la compra cae la 1.ª cuota (0 = el mismo).
  function cuotaEnPeriodo(m, c, cierre, clave) {
    const inicio = sumarMeses(periodoDe(cierre, diaLocal(m.fecha)), c.primerPeriodo || 0);
    const i = difMeses(clave, inicio);
    return i >= 0 && i < c.n ? i + 1 : 0;
  }
  // Cargos de una tarjeta en un período: compras al contado del período + cuotas que caen en él.
  function cargosPeriodo(movsTarjeta, cuotas, cierre, clave) {
    const r = rangoPeriodo(cierre, clave);
    const contado = movsTarjeta.filter(m => !(cuotas[m.id] && m.moneda !== 'USD') && enRango(diaLocal(m.fecha), r));
    const detalleCuotas = [];
    let porPagar = 0;
    for (const m of movsTarjeta) {
      const c = cuotas[m.id]; if (!c || m.moneda === 'USD') continue;
      const k = cuotaEnPeriodo(m, c, cierre, clave);
      if (k) detalleCuotas.push({ mov: m, numero: k, n: c.n, valor: c.valorCuota });
      // Cuotas que quedan después de este período.
      const inicio = sumarMeses(periodoDe(cierre, diaLocal(m.fecha)), c.primerPeriodo || 0);
      const ultima = difMeses(clave, inicio) + 1; // cuotas ya cobradas hasta este período inclusive
      porPagar += Math.max(0, c.n - Math.max(0, ultima)) * c.valorCuota;
    }
    const t = sumar(contado);
    const enCuotas = detalleCuotas.reduce((s, x) => s + x.valor, 0);
    return { rango: r, contado, cuotas: detalleCuotas, clp: t.clp + enCuotas, usd: t.usd, enCuotas, porPagar };
  }

  const api = { diaLocal, sumarDias, sumarMeses, difMeses, diasHasta, origenDe, esGasto, sumar, equivalente, periodoDe, rangoPeriodo, enRango, rangoResumen, cuotaEnPeriodo, cargosPeriodo };
  if (typeof module !== 'undefined') module.exports = api; else root.Modelo = api;
})(this);
