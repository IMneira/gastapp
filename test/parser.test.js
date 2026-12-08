// Ejecutar: node test/parser.test.js
// Casos basados en el formato real de enviodigital@bancochile.cl (datos personales quitados).
const assert = require('assert');
const { parsear } = require('../parser.js');
const pie = 'Revisa Saldos y Movimientos en App Mi Banco o Banco en L&iacute;nea. M&aacute;s informaci&oacute;n 60‍0 63‍7 37‍37.';
const correo = t => `<html><body><p>Banco de Chile</p><p>Cliente:</p><p>Te informamos que se ha realizado una compra por ${t}.</p><p>${pie}</p></body></html>`;

let r = parsear({ asunto: 'Compra con Tarjeta de Crédito', cuerpo: correo('$24.980 con Tarjeta de Cr&eacute;dito ****9196 en MERPAGO*BLACKDROP      el 08/12/2026 13:57') });
assert.deepStrictEqual([r.tipo, r.tarjeta, r.monto, r.comercio], ['credito', '9196', 24980, 'MERPAGO*BLACKDROP']);
assert.ok(r.fecha.startsWith('2026-12-08'));

r = parsear({ asunto: 'Compra con Tarjeta de Crédito', cuerpo: correo('$12.839 con Tarjeta de Crédito ****9459 en SB 608 el 06/12/2026 14:17') });
assert.deepStrictEqual([r.tipo, r.tarjeta, r.monto, r.comercio], ['credito', '9459', 12839, 'SB 608']);

r = parsear({ asunto: 'Cargo en Cuenta', cuerpo: correo('$815 con cargo a Cuenta ****6309 en Red Movilidad San el 07/12/2026 04:52') });
assert.deepStrictEqual([r.tipo, r.tarjeta, r.cuenta, r.monto, r.comercio], ['cuenta', null, '6309', 815, 'Red Movilidad San']);

assert.strictEqual(parsear({ asunto: 'Promoción', cuerpo: 'Aprovecha descuentos con tu Tarjeta de Crédito' }), null);
console.log('OK: 4 casos');
