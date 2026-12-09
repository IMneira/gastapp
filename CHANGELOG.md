# Cambios

Formato: versión, fecha y qué cambió. La versión está en `APP_VERSION` (`app.js`).

## 3.0.0 · 2026-12-09
- Nuevo enfoque en gastos: se elimina "apartar" por completo (también sus datos guardados).
- Pestañas Resumen (Hoy / Semana / Mes, total, por origen, tarjetas en su período y "En qué gastaste" con filtro por origen), Movimientos (búsqueda, filtros por origen, US$ y categoría, agrupado por día) y Ajustes.
- Detalle de tarjeta con período de facturación (día de cierre y de pago), "Gastado en este período" y "Facturado" para períodos anteriores.
- Compras en cuotas: se marcan en la compra y cada período suma su cuota.
- US$ sumados aparte con equivalente ≈ en pesos según el dólar observado (mindicador.cl) o un valor manual. Nueva sección Ajustes → Moneda.
- Configuración guiada de 3 pasos la primera vez.
- Sincronización: estado tocable, botón ↻, aviso de datos viejos y "N movimientos nuevos · Ver".
- Errores más claros, con el detalle técnico plegado.
- Categorías: ✦ en las puestas por IA, Deshacer al cambiar una y "Dejar que la IA decida".
- Ajustes guarda al escribir y muestra "Guardado ✓"; agregar y quitar tarjetas; nombre de la cuenta corriente.
- Búsqueda en Gmail por defecto: 100 días.
- Estilo más sobrio: sin emojis ni íconos en cuadros de color.
- Pruebas de períodos, totales y cuotas (`test/modelo.test.js`).

## 2.3.0 · 2026-12-08
- Ajustes pasa a ser un menú (Tarjetas, Cuenta Google, Categorías con IA, Datos y privacidad) con una subpantalla por sección y botón Volver.
- Se quitan "Probar con un correo" y "Cargar datos de ejemplo" de la interfaz.

## 2.2.0 · 2026-12-08
- Gráfico "En qué gastaste" con filtro Todo / Crédito / Cuenta cte.; la cuenta corriente es una serie propia en teal.

## 2.1.0 · 2026-12-08
- Categorización de comercios con IA (Gemini), con caché por comercio y corrección manual tocando la compra.
- Gráfico de gasto por categoría y por tarjeta en Mes.

## 2.0.1 · 2026-12-08
- Arreglo: la app se veía sin estilos por mezclar archivos viejos y nuevos en la caché.

## 2.0.0 · 2026-12-08
- Rediseño visual: tokens claro/oscuro, color e identidad por tarjeta, barra de pestañas con íconos.
- Hoy: "Por apartar hoy", apartar por tarjeta, "nuevo por apartar", compras en USD aparte, botón fijo "Apartar todo" con Deshacer.
- Mes: progreso de apartado por tarjeta y días pendientes. Cuenta: agrupado por día con encabezados fijos.
- Deslizar para actualizar, skeletons, avisos de sin conexión, Google desconectado y error con Reintentar.

## 1.x · 2026-12-08
- Primera versión: lectura de Gmail, parseo del formato real del Banco de Chile, vistas Hoy, Mes y Cuenta.
- Validación del Client ID y estado visible de la sincronización.
