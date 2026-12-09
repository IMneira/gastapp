# GastApp

App web personal (PWA) que lee los correos de notificación del Banco de Chile en Gmail y te muestra cuánto gastas, en qué y con qué medio de pago: cada tarjeta de crédito por separado (con su período de facturación) y la cuenta corriente.

**App publicada:** https://imneira.github.io/gastapp/

## Qué hace

- **Resumen:** total gastado de Hoy, la Semana o el Mes, desglose por origen (cada tarjeta y la cuenta corriente), cada tarjeta en su período de facturación actual y el gráfico "En qué gastaste" por categoría, con filtro por origen.
- **Movimientos:** todos los movimientos agrupados por día, con búsqueda y filtros por origen, US$ y categoría. Al tocar uno se ven sus datos, se cambia la categoría o se marca en cuotas.
- **Detalle de tarjeta:** lo gastado en el período (entre cierre y cierre), las cuotas que caen en él, lo que queda en cuotas por pagar y los períodos anteriores ("Facturado").
- **Ajustes:** tarjetas y cuentas (nombre, color, día de cierre y de pago), cuenta Google, categorías con IA, moneda y datos.
- La primera vez, una configuración guiada de 3 pasos.

Las compras en dólares se suman aparte (US$) y se muestra un equivalente aproximado en pesos (≈) con el dólar observado del Banco Central, obtenido de [mindicador.cl](https://mindicador.cl). Si no se puede obtener, se usa el último valor guardado o uno manual.

## Cómo funciona

```
Gmail (correos de enviodigital@bancochile.cl)
   │  lectura con tu sesión de Google (gmail.readonly)
   ▼
parser.js ── extrae tipo, monto, tarjeta/cuenta, comercio y fecha
   │
   ▼
localStorage del teléfono ──► Resumen / Movimientos / detalle de tarjeta
   │
   ├─► (opcional) Gemini: solo nombres de comercio → categoría
   └─► mindicador.cl: dólar observado del día (≈ en pesos)
```

No hay servidor. Todo corre en el navegador y los datos quedan solo en el teléfono.

| Clave en localStorage | Contenido |
|---|---|
| `movs` | Movimientos leídos de los correos |
| `vistos` | Ids de correos ya revisados (para no leerlos dos veces) |
| `cuotas` | Compras que marcaste en cuotas: número, valor cuota y primer período |
| `cats` | Categoría por comercio (`m: true` si la corregiste a mano) |
| `cfg` | Configuración: Client ID, búsqueda, tarjetas, colores, días de cierre y pago, tipo de cambio, API key de Gemini, etc. |
| `tok` | Sesión de Gmail (1 hora, solo lectura) para sincronizar al abrir la app |

## 1. Conectar Gmail

1. En [Google Cloud Console](https://console.cloud.google.com/) crea un proyecto.
2. Habilita la **Gmail API** (APIs y servicios → Biblioteca).
3. En [Google Auth Platform](https://console.cloud.google.com/auth/overview) crea la pantalla de consentimiento: público *Externo*, estado *Prueba* y agrégate como usuario de prueba en [Público](https://console.cloud.google.com/auth/audience).
4. En [Clientes](https://console.cloud.google.com/auth/clients) crea un **ID de cliente de OAuth** de tipo *Aplicación web*, con origen de JavaScript autorizado `https://imneira.github.io`.
5. En la app (configuración guiada o **Ajustes → Cuenta Google**), pega el Client ID (el que termina en `.apps.googleusercontent.com`) y toca **Conectar**.

Al entrar, Google muestra "Google no verificó esta app". Es normal: la app es tuya y está en modo prueba.

## 2. Categorías con IA (Gemini)

GastApp usa la API de Gemini de Google para clasificar cada comercio en una categoría (Supermercado, Transporte, Suscripciones, etc.).

### Crear la API key (gratis)

1. Entra a [aistudio.google.com/apikey](https://aistudio.google.com/apikey) con tu cuenta de Google.
2. Toca **Create API key**. Si pide un proyecto, usa el de GastApp o uno nuevo.
3. En la app: **Ajustes → Categorías con IA**, pega la key. Se guarda solo en el teléfono.

### Qué se envía y qué se recibe

- **Se envía:** solo los nombres de los comercios que aún no tienen categoría, en lotes de hasta 40, por ejemplo `["MERPAGO*BLACKDROP","RED MOVILIDAD SAN"]`. **Nunca** se envían montos, tarjetas, fechas ni tu correo.
- **Instrucción:** un texto que explica que son comercios de Chile, que pueden traer prefijos de procesadores de pago (`MERPAGO*`, `MP*`…) y ejemplos de categorías chilenas.
- **Respuesta:** JSON forzado con `responseSchema`, en el que la categoría solo puede ser una de las 15 fijas:
  ```json
  [{"comercio":"RED MOVILIDAD SAN","categoria":"Transporte"}]
  ```
- `temperature: 0`, para que el mismo comercio reciba siempre la misma categoría.
- Endpoint: `POST https://generativelanguage.googleapis.com/v1beta/models/{modelo}:generateContent`.

Cada comercio se consulta **una sola vez** y se guarda en `cats`. Si corriges una categoría tocando la compra, se guarda como manual y la IA no la vuelve a cambiar.

### Cuándo se ejecuta

Después de cada sincronización, al abrir la app si quedan comercios pendientes, o con **Categorizar ahora** en Ajustes. Las categorías puestas por la IA llevan ✦; si cambias una, el aviso ofrece Deshacer, y con **Dejar que la IA decida** vuelve a quedar en manos de la IA.

### Modelo y límites

- Modelo por defecto: `gemini-3.5-flash-lite`, el modelo gratuito con el límite diario más alto (aprox. 15 consultas por minuto y 500 al día, según lo reportado a fines de 2026). Se puede cambiar en Ajustes si Google lo retira.
- Google no publica límites garantizados para el plan gratuito. Revisa los tuyos en AI Studio.

### Privacidad

En el plan gratuito, Google puede usar el contenido enviado para mejorar sus productos, y puede haber revisión humana. Por eso solo se mandan nombres de comercio.

### Errores

| Error | Qué hace la app |
|---|---|
| 429 (límite gratuito) | Se detiene; lo pendiente se categoriza en la próxima sincronización |
| 400 / 403 (key inválida o rechazada) | Muestra el aviso en Ajustes |
| 404 (modelo no existe) | Pide cambiar el modelo en Ajustes |
| Sin conexión o sin key | No hace nada |

Lo ya categorizado antes de un error queda guardado.

## Documentación

- [Arquitectura y modelo de datos](docs/arquitectura.md)
- [Parseo de correos del banco](docs/parseo.md)
- [Registro de decisiones](docs/decisiones.md)
- [Cambios por versión](CHANGELOG.md)

## Desarrollo

- Archivos: `index.html` (estructura y estilos con tokens CSS claro/oscuro), `app.js` (pantallas, sincronización e IA), `modelo.js` (períodos, totales y cuotas, sin dependencias), `parser.js` (lectura de correos), `sw.js` (funcionamiento sin conexión).
- Servir localmente: `python3 -m http.server 8000` y abrir `http://localhost:8000`. Para conectar Gmail en local, agrega ese origen al Client ID.
- Pruebas: `node test/parser.test.js` (parseo) y `node test/modelo.test.js` (períodos de facturación, totales y cuotas).
- Para probar sin Gmail: en la consola del navegador, `cargarDemo()`.
- Publicación: cada push a `main` se publica en GitHub Pages. Al cambiar archivos, sube `APP_VERSION` en `app.js`, el `?v=` de los scripts en `index.html` y la versión de caché en `sw.js`, y anota el cambio en `CHANGELOG.md`.
