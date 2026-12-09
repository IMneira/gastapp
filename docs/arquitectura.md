# Arquitectura

GastApp es una PWA estática, sin servidor ni framework. Se publica en GitHub Pages y todo corre en el navegador del teléfono.

## Archivos

| Archivo | Responsabilidad |
|---|---|
| `index.html` | Estructura, barra de pestañas y todos los estilos (tokens CSS para claro y oscuro) |
| `app.js` | Estado, pantallas (Resumen, Movimientos, detalle de tarjeta, Ajustes, configuración guiada), sincronización con Gmail, tipo de cambio y categorización con Gemini |
| `modelo.js` | Funciones puras: origen de un movimiento, totales `{clp, usd}`, rangos Hoy/Semana/Mes, períodos de facturación y cuotas. Se prueba con Node |
| `parser.js` | Convierte el texto de un correo del banco en un movimiento. Es puro y se puede probar con Node |
| `sw.js` | Service worker: pide primero a la red, sin caché HTTP, y usa la copia guardada sin conexión |
| `manifest.json`, `icon.svg` | Datos para instalar la PWA |
| `test/parser.test.js` | Pruebas del parseo con el formato real de los correos |
| `test/modelo.test.js` | Pruebas de períodos (cierre 20, cierre 31 en febrero, sin cierre), totales y cuotas |

## Flujo de datos

```
[Usuario toca Conectar / desliza / abre la app con sesión vigente]
        │
        ▼
Google Identity Services ──► access token (gmail.readonly, 1 h) ──► localStorage `tok`
        │
        ▼
Gmail API: messages?q=from:enviodigital@bancochile.cl newer_than:100d
        │  solo ids que no están en `vistos`
        ▼
messages/{id}?format=full ──► cuerpo HTML ──► Parser.parsear() ──► `movs`
        │
        ├─► render(): Resumen / Movimientos / Tarjeta leen `movs` + `cuotas` + `cfg` (vía modelo.js)
        │
        ├─► categorizar(): comercios sin categoría ──► Gemini ──► `cats`
        │
        └─► actualizarTC(): mindicador.cl/api/dolar (1 vez al día) ──► `cfg.tipoCambio`
```

## Modelo de datos (localStorage)

**Movimiento** (`movs[id]`, donde `id` es el id del correo en Gmail):

```js
{
  id: '18c…',            // id del correo
  tipo: 'credito',       // credito | cuenta | abono
  tarjeta: '9196',       // últimos 4 de la tarjeta (solo crédito)
  cuenta: null,          // últimos 4 de la cuenta (cuenta/abono)
  monto: 24980,
  moneda: 'CLP',         // CLP | USD
  comercio: 'MERPAGO*BLACKDROP',
  fecha: '2026-12-08T16:57:00.000Z',
  asunto: 'Compra con Tarjeta de Crédito'
}
```

**Origen** de un movimiento: `tc:NNNN` (tarjeta), `tc:?` (tarjeta quitada o sin identificar) o `cc` (cuenta corriente). Los totales se calculan siempre como `{ clp, usd }`: los dólares nunca se mezclan con los pesos. El equivalente `≈` en pesos es `clp + usd × tipo de cambio` y solo se muestra como referencia.

**Cuotas** (`cuotas[id]`): `{ n: 6, valorCuota: 10000, primerPeriodo: 0 }`. Solo para compras con tarjeta en pesos. `primerPeriodo` es cuántos períodos después del de la compra cae la primera cuota (0 = el mismo, 1 = el siguiente). En los cargos de un período se cuenta la cuota que corresponde en vez del monto total de la compra.

**Período de facturación** de una tarjeta: va del día siguiente al cierre anterior hasta el día de cierre (por ejemplo, con cierre 20: 21 nov – 20 dic). Se identifica por el mes en que cierra (`'2026-12'`). Si el mes no tiene ese día (cierre 31 en febrero), cierra el último día del mes. Sin día de cierre se usa el mes calendario. La cuenta corriente usa siempre meses calendario.

En v3 se eliminó "apartar": la clave `apartados` se borra al abrir la app.

**Categorías** (`cats['RED MOVILIDAD SAN']`): `{ c: 'Transporte' }` o `{ c: 'Hogar', m: true }` si se corrigió a mano. La clave es el comercio en mayúsculas y con los espacios normalizados.

**Configuración** (`cfg`): `clientId`, `query`, `tarjetas` (nombre por últimos 4), `colores` (color por últimos 4), `cierres` y `pagos` (día 1–31 por últimos 4), `ocultas` (tarjetas quitadas), `nombreCuenta`, `email`, `lastSync`, `desconectado`, `geminiKey`, `geminiModel`, `tipoCambio` (`{ valor, fecha, fuente, manual }`) y `guia` (`'hecha'` al terminar la configuración guiada).

## Pantallas y componentes

Cada pantalla es una función que devuelve HTML (`vistaResumen`, `vistaMovimientos`, `vistaTarjeta`, `vistaAjustes`, `subAjuste` y `vistaGuia`). `render()` redibuja la pantalla actual y los eventos se manejan con delegación a través de atributos `data-a`. Las subpantallas (detalle de tarjeta y secciones de Ajustes) se apilan en `st.subs` y usan el historial del navegador, así el botón Atrás del teléfono funciona.

Componentes reutilizables: `Amount`, `Totales`, `OrigenNombre`, `TransactionRow`, `SyncStatus`, `ErrorBanner`, `SelectorPeriodo`, `EmptyState`, `Skeleton`, `GraficoCategorias`, `toast()` con acción y `abrirHoja()` (hoja inferior). Los cambios en Ajustes se guardan al escribir y muestran "Guardado ✓" junto al campo.

Los colores nunca se escriben directo en los componentes. Cada tarjeta recibe `--c` y `--c-soft` desde su color configurado, y la cuenta corriente usa `--account`.
