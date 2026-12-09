# Registro de decisiones

Decisiones de diseño y técnicas, con su motivo. Agrega una entrada nueva al final en vez de editar las anteriores.

### 1. PWA estática sin servidor (2026-12-08)
Es una app para una sola persona. Leer Gmail desde el navegador evita mantener un backend y que los correos pasen por un tercero. Los datos viven en el localStorage del teléfono.
*Consecuencia:* no hay sincronización entre dispositivos y borrar los datos del navegador los elimina.

### 2. Hosting en GitHub Pages con repositorio público (2026-12-08)
Es gratis y da una URL https fija, que Google exige como origen del Client ID. El código no contiene datos ni claves.

### 3. Gmail con OAuth del lado del cliente y permiso de solo lectura (2026-12-08)
Se usa Google Identity Services con el scope `gmail.readonly` y un Client ID propio en modo *Prueba*, así no hace falta la verificación de Google.
*Consecuencia:* Google muestra el aviso "app no verificada" y el access token dura 1 hora.

### 4. Distinguir tarjetas por sus últimos 4 dígitos (2026-12-08)
Es el único identificador que trae el correo. El nombre y el color se configuran en la app.

### 5. Guardar la sesión de Gmail 1 hora en el teléfono (2026-12-08)
Permite sincronizar al abrir la app sin abrir la ventana de Google (que el navegador bloquea si no la abre un toque del usuario). El token es de solo lectura y expira en 1 hora.

### 6. Apartado por tarjeta y por monto, no como sí o no por día (2026-12-08)
Necesario para mostrar "+$X nuevo por apartar" cuando llegan compras después de apartar. El formato antiguo (`true`) se sigue leyendo.

### 7. Service worker que pide primero a la red y sin caché HTTP (2026-12-08)
Después del rediseño, la caché del navegador mezcló HTML viejo con JS nuevo y la app se veía sin estilos. Ahora siempre se piden archivos frescos, los scripts llevan `?v=` y la app se recarga una vez al instalarse una versión nueva.

### 8. Categorización con Gemini Flash-Lite en el plan gratuito (2026-12-08)
`gemini-3.5-flash-lite` es gratis y tiene el límite diario más alto. Se envía solo el nombre del comercio, en lotes, con la respuesta forzada a 15 categorías fijas y `temperature: 0`. Cada comercio se consulta una vez y las correcciones manuales tienen prioridad.
*Consecuencia:* en el plan gratuito Google puede usar esos nombres para mejorar sus productos.

### 9. Ajustes como menú con subpantallas (2026-12-08)
Una sola página larga era difícil de recorrer con el pulgar. Se quitaron las herramientas de prueba (pegar un correo y los datos de ejemplo); `cargarDemo()` sigue disponible desde la consola.

### 10. Enfoque en gastos en vez de "apartar" (2026-12-09)
La v3 deja de pedir que apartes dinero cada día y se centra en cuánto gastas, en qué y con qué medio de pago. Se eliminan las pantallas Hoy, Mes y Cuenta y los datos de `apartados`.
*Consecuencia:* el historial de lo apartado se pierde al actualizar.

### 11. Período de facturación por tarjeta con día de cierre (2026-12-09)
El total que importa de una tarjeta es el de su período (cierre a cierre), no el del mes calendario. Si el mes no tiene el día de cierre, se usa el último día. Sin configurar, se usa el mes calendario. La cuenta corriente sigue en meses calendario.

### 12. Dólares aparte, con un equivalente aproximado (2026-12-09)
Los totales se guardan como `{ clp, usd }`, igual que factura el banco. Para el total general y el gráfico se muestra un `≈` en pesos con el dólar observado del Banco Central (vía mindicador.cl, una vez al día), con la fuente visible y un valor manual como respaldo.

### 13. Cuotas marcadas a mano (2026-12-09)
Los correos no dicen si una compra fue en cuotas. Se marcan en la compra (número, valor cuota y en qué período empieza) y el período de la tarjeta suma la cuota en vez del total. `primerPeriodo` se guarda como un desplazamiento (0, 1, …) y no como una fecha, para que siga siendo válido si cambias el día de cierre.

### 14. Búsqueda en Gmail de 100 días (2026-12-09)
Con 60 días, el período anterior de una tarjeta podía quedar incompleto. Solo se actualiza la búsqueda guardada si era exactamente la anterior por defecto.

### 15. Estilo sobrio (2026-12-09)
Sin emojis ni íconos en cuadrados de color, sin barras laterales de color ni degradados. El color se reserva para identificar cada tarjeta y la cuenta. Las categorías puestas por IA se marcan con ✦.
