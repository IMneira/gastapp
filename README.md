# GastApp

App web personal (PWA) que lee los correos de notificación del Banco de Chile en Gmail y muestra:

- **Hoy:** crédito usado en el día, separado por tarjeta, con un botón para marcar ese monto como apartado.
- **Mes:** total del mes por tarjeta y cuánto falta por apartar.
- **Cuenta cte.:** cargos y abonos de la cuenta corriente.

Todo funciona en el navegador. Los datos se guardan solo en el dispositivo (localStorage) y Gmail se lee con permiso de solo lectura (`gmail.readonly`) usando tu propia sesión de Google.

## Configurar el acceso a Gmail

1. En [Google Cloud Console](https://console.cloud.google.com/) crea un proyecto.
2. Habilita la **Gmail API** (APIs y servicios → Biblioteca).
3. Configura la **pantalla de consentimiento OAuth**: tipo *Externo*, deja la app en modo *Prueba* y agrega tu correo como usuario de prueba.
4. Crea una credencial **ID de cliente de OAuth** de tipo *Aplicación web*, con origen de JavaScript autorizado igual a la URL donde está publicada la app (por ejemplo `https://imneira.github.io`).
5. Copia el Client ID en **Ajustes** dentro de la app y toca ↻ para sincronizar.

## Desarrollo

- Servir localmente: `python3 -m http.server 8000` y abrir `http://localhost:8000` (agrega ese origen al Client ID para probar).
- Pruebas del parseo: `node test/parser.test.js`.
