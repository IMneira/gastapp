# Parseo de correos del Banco de Chile

`parser.js` recibe `{ asunto, cuerpo, fechaCorreo, id }` y devuelve un movimiento o `null` si el correo no es una compra o un cargo.

## Formatos conocidos

Remitente: `enviodigital@bancochile.cl`. El cuerpo es HTML (quoted-printable, que Gmail entrega ya decodificado) e incluye caracteres invisibles (U+200D, U+200E) que se eliminan antes de analizar el texto.

### Compra con tarjeta de crédito

- Asunto: `Compra con Tarjeta de Crédito`
- Texto: `Te informamos que se ha realizado una compra por $24.980 con Tarjeta de Crédito ****9196 en MERPAGO*BLACKDROP el 08/12/2026 13:57.`
- Resultado: `tipo: 'credito'`, `tarjeta: '9196'`, `monto: 24980`, `comercio: 'MERPAGO*BLACKDROP'`.

### Cargo en la cuenta corriente

- Asunto: `Cargo en Cuenta`
- Texto: `Te informamos que se ha realizado una compra por $815 con cargo a Cuenta ****6309 en Red Movilidad San el 07/12/2026 04:52.`
- Resultado: `tipo: 'cuenta'`, `cuenta: '6309'`, `monto: 815`, `comercio: 'Red Movilidad San'`.

## Reglas

| Dato | Cómo se obtiene |
|---|---|
| Monto | El primer `$`, `CLP`, `US$` o `USD` seguido de un número. El punto es separador de miles y la coma, de decimales |
| Moneda | `USD` si el prefijo es `US$` o `USD`; si no, `CLP` |
| Tipo | `credito` si dice "tarjeta de crédito" junto a compra, cargo o consumo. `cuenta` si menciona tarjeta de débito, cuenta corriente, transferencia, "cargo a cuenta", giro o PAC. `abono` si dice abono o transferencia recibida |
| Últimos 4 | Los 4 dígitos después de `****`, `XX…` o "terminada en" |
| Comercio | El texto entre " en " y " el DD/MM" (o un punto o una coma). Debe empezar con una letra |
| Fecha | `DD/MM/AAAA HH:MM` del texto. Si no aparece, se usa la fecha del correo |

Un correo sin monto o sin tipo reconocible (por ejemplo, una promoción) devuelve `null`.

## Agregar un formato nuevo

1. Guarda un correo de ejemplo y quítale los datos personales.
2. Agrega un caso en `test/parser.test.js` con el resultado esperado.
3. Ejecuta `node test/parser.test.js` y ajusta las expresiones de `parser.js` hasta que pase, sin romper los casos que ya existen.
4. Si el remitente es otro, actualiza también la búsqueda por defecto (`query` en `app.js`).

Ojo: los correos ya revisados quedan en `vistos` y no se vuelven a leer. Si un formato nuevo no se reconocía antes, para recuperar esos correos hay que borrar los datos o limpiar `vistos`.
