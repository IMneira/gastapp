// Ejecutar: node test/modelo.test.js
const assert = require('assert');
const M = require('../modelo.js');
const mov = (id, dia, monto, extra = {}) => ({ id, tipo: 'credito', tarjeta: '4821', monto, moneda: 'CLP', comercio: 'X', fecha: new Date(dia + 'T12:00').toISOString(), ...extra });
let n = 0; const t = (nombre, fn) => { fn(); n++; };

t('período con cierre 20', () => {
  assert.strictEqual(M.periodoDe(20, '2026-12-08'), '2026-12');
  assert.deepStrictEqual(M.rangoPeriodo(20, '2026-12'), { inicio: '2026-11-21', fin: '2026-12-20' });
  assert.strictEqual(M.periodoDe(20, '2026-12-20'), '2026-12');
  assert.strictEqual(M.periodoDe(20, '2026-12-21'), '2027-01'); // la compra del 21 dic cae en el período siguiente
  assert.deepStrictEqual(M.rangoPeriodo(20, '2027-01'), { inicio: '2026-12-21', fin: '2027-01-20' });
});
t('cierre 31 usa el último día del mes', () => {
  assert.deepStrictEqual(M.rangoPeriodo(31, '2027-02'), { inicio: '2027-02-01', fin: '2027-02-28' });
  assert.deepStrictEqual(M.rangoPeriodo(31, '2026-11'), { inicio: '2026-11-01', fin: '2026-11-30' });
  assert.deepStrictEqual(M.rangoPeriodo(31, '2026-12'), { inicio: '2026-12-01', fin: '2026-12-31' });
  assert.deepStrictEqual(M.rangoPeriodo(30, '2027-03'), { inicio: '2027-03-01', fin: '2027-03-30' });
  assert.strictEqual(M.periodoDe(30, '2027-03-31'), '2027-04');
});
t('sin cierre es mes calendario', () => {
  assert.deepStrictEqual(M.rangoPeriodo(null, '2026-12'), { inicio: '2026-12-01', fin: '2026-12-31' });
  assert.strictEqual(M.periodoDe(null, '2026-12-31'), '2026-12');
});
t('totales separan CLP y US$', () => {
  const tot = M.sumar([mov('a', '2026-12-01', 1000), mov('b', '2026-12-01', 15.99, { moneda: 'USD' }), mov('c', '2026-12-01', 29.98, { moneda: 'USD' })]);
  assert.deepStrictEqual(tot, { clp: 1000, usd: 45.97 });
  assert.strictEqual(Math.round(M.equivalente(tot, 950)), 1000 + Math.round(45.97 * 950));
  assert.strictEqual(M.equivalente(tot, null), null); // sin tipo de cambio no hay equivalente
  assert.strictEqual(M.equivalente({ clp: 500, usd: 0 }, null), 500);
});
t('origen', () => {
  assert.strictEqual(M.origenDe(mov('a', '2026-12-01', 1)), 'tc:4821');
  assert.strictEqual(M.origenDe(mov('a', '2026-12-01', 1), ['4821']), 'tc:?');
  assert.strictEqual(M.origenDe({ tipo: 'cuenta' }), 'cc');
  assert.ok(!M.esGasto({ tipo: 'abono' }));
});
t('semana lunes a domingo y mes', () => {
  assert.deepStrictEqual(M.rangoResumen('semana', 0, '2026-12-09'), { inicio: '2026-12-07', fin: '2026-12-13' });
  assert.deepStrictEqual(M.rangoResumen('semana', -1, '2026-12-09'), { inicio: '2026-11-30', fin: '2026-12-06' });
  assert.deepStrictEqual(M.rangoResumen('mes', -1, '2026-12-09'), { inicio: '2026-11-01', fin: '2026-11-30' });
  assert.deepStrictEqual(M.rangoResumen('hoy', -1, '2026-12-01'), { inicio: '2026-11-30', fin: '2026-11-30' });
});
t('cuotas: $60.000 del 15 dic en 6 cuotas con cierre 20', () => {
  const m = mov('q', '2026-12-15', 60000);
  const movs = [m, mov('c', '2026-12-10', 5000)];
  const cuotas = { q: { n: 6, valorCuota: 10000, primerPeriodo: 0 } };
  // Gasto: la compra cuenta completa en su fecha.
  assert.strictEqual(M.sumar(movs.filter(x => x.fecha.startsWith('2026-12'))).clp, 65000);
  const p1 = M.cargosPeriodo(movs, cuotas, 20, '2026-12');
  assert.strictEqual(p1.clp, 15000); // contado 5.000 + cuota 1/6
  assert.deepStrictEqual(p1.cuotas.map(x => [x.numero, x.valor]), [[1, 10000]]);
  assert.strictEqual(p1.porPagar, 50000);
  assert.strictEqual(M.cargosPeriodo(movs, cuotas, 20, '2027-05').cuotas[0].numero, 6);
  assert.strictEqual(M.cargosPeriodo(movs, cuotas, 20, '2027-06').cuotas.length, 0);
  // Primera cuota "siguiente": la serie empieza en 21 dic – 20 ene.
  const sig = { q: { n: 6, valorCuota: 10000, primerPeriodo: 1 } };
  assert.strictEqual(M.cargosPeriodo(movs, sig, 20, '2026-12').cuotas.length, 0);
  assert.strictEqual(M.cargosPeriodo(movs, sig, 20, '2027-01').cuotas[0].numero, 1);
  assert.strictEqual(M.cargosPeriodo(movs, sig, 20, '2026-12').porPagar, 60000);
});
console.log(`OK: ${n} grupos de casos`);
