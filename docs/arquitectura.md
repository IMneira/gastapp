# Arquitectura

GastApp es una PWA estática, sin servidor ni framework. Se publica en GitHub Pages y todo corre en el navegador del teléfono.

## Archivos

| Archivo | Responsabilidad |
|---|---|
| `index.html` | Estructura, barra de pestañas y todos los estilos (tokens CSS para claro y oscuro) |
| `app.js` | Estado, pantallas (Hoy, Mes, Cuenta, Ajustes), sincronización con Gmail y categorización con Gemini |
| `parser.js` | Convierte el texto de un correo del banco en un movimiento. Es puro y se puede probar con Node |
| `sw.js` | Service worker: pide primero a la red, sin caché HTTP, y usa la copia guardada sin conexión |
| `manifest.json`, `icon.svg` | Datos para instalar la PWA |
| `test/parser.test.js` | Pruebas del parseo con el formato real de los correos |

## Flujo de datos

```
[Usuario toca Conectar / desliza / abre la app con sesión vigente]
        │
        ▼
Google Identity Services ──► access token (gmail.readonly, 1 h) ──► localStorage `tok`
        │
        ▼
Gmail API: messages?q=from:enviodigital@bancochile.cl newer_than:60d
        │  solo ids que no están en `vistos`
        ▼
messages/{id}?format=full ──► cuerpo HTML ──► Parser.parsear() ──► `movs`
        │
        ├─► render(): Hoy / Mes / Cuenta leen `movs` + `apartados` + `cfg`
        │
        └─► categorizar(): comercios sin categoría ──► Gemini ──► `cats`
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

**Apartados** (`apartados['2026-12-08']`): `{ '9196': 24980, '9459': 0 }`, el monto apartado por tarjeta ese día. El formato antiguo `true` significa "todo el día apartado" y se sigue leyendo.

- Pendiente de una tarjeta en un día = usado (CLP) − apartado.
- Si llegan compras después de apartar, la diferencia aparece como "nuevo por apartar".
- Las compras en USD nunca se suman a los montos en CLP.

**Categorías** (`cats['RED MOVILIDAD SAN']`): `{ c: 'Transporte' }` o `{ c: 'Hogar', m: true }` si se corrigió a mano. La clave es el comercio en mayúsculas y con los espacios normalizados.

**Configuración** (`cfg`): `clientId`, `query`, `tarjetas` (nombre por últimos 4), `colores` (color por últimos 4), `email`, `lastSync`, `desconectado`, `geminiKey`, `geminiModel`.

## Pantallas y componentes

Cada pantalla es una función que devuelve HTML (`vistaHoy`, `vistaMes`, `vistaCuenta`, `vistaAjustes` y `subAjuste`). `render()` redibuja la pantalla actual y los eventos se manejan con delegación a través de atributos `data-a`.

Componentes reutilizables: `Amount`, `CardChip`, `CardSummary`, `TransactionRow`, `ProgressBar`, `DayHeader`, `SyncStatus`, `EmptyState`, `Skeleton`, `GraficoCategorias`, `toast()` con deshacer y `sheet()` (hoja inferior).

Los colores nunca se escriben directo en los componentes. Cada tarjeta recibe `--c` y `--c-soft` desde su color configurado, y la cuenta corriente usa `--account`.
