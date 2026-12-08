// Parseo de correos de notificación del Banco de Chile.
// SUPUESTO: los formatos de abajo son una primera aproximación. Se ajustarán
// con correos reales del usuario (montos tipo "$12.345", tarjeta "****1234").
(function (root) {
  function limpiar(texto) {
    return String(texto || '')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&#36;/g, '$')
      .replace(/&aacute;/gi, 'á').replace(/&eacute;/gi, 'é').replace(/&iacute;/gi, 'í')
      .replace(/&oacute;/gi, 'ó').replace(/&uacute;/gi, 'ú').replace(/&ntilde;/gi, 'ñ')
      .replace(/[\u200B-\u200F\u2060\uFEFF]/g, '')
      .replace(/[ \t\r]+/g, ' ')
      .replace(/\n\s*/g, '\n')
      .trim();
  }

  // "$12.345" / "$ 12.345" / "CLP 12.345" / "US$ 12,50"
  function monto(texto) {
    const m = texto.match(/(US\$|USD|\$|CLP)\s?([\d.]+(?:,\d{1,2})?)/i);
    if (!m) return null;
    const moneda = /US/i.test(m[1]) ? 'USD' : 'CLP';
    const valor = parseFloat(m[2].replace(/\./g, '').replace(',', '.'));
    return isNaN(valor) ? null : { valor, moneda };
  }

  function ultimos4(texto) {
    const m = texto.match(/(?:\*{2,}|X{2,}|terminad[ao] en|n[uú]mero)\s*(\d{4})\b/i);
    return m ? m[1] : null;
  }

  function comercio(texto) {
    const m = texto.match(/\ben\s+([A-Z][^\n]{1,60}?)\s+(?:el\s+\d|con fecha|a las|\.|,|\n)/);
    return m ? m[1].trim() : null;
  }

  function fecha(texto, respaldo) {
    const m = texto.match(/(\d{2})[\/-](\d{2})[\/-](\d{4})(?:\s*(?:a las)?\s*(\d{1,2}):(\d{2}))?/);
    if (m) {
      const d = new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 12), +(m[5] || 0));
      if (!isNaN(d)) return d;
    }
    return respaldo ? new Date(respaldo) : new Date();
  }

  // Devuelve null si el correo no parece un movimiento.
  function parsear({ asunto = '', cuerpo = '', fechaCorreo = null, id = null }) {
    const texto = limpiar(cuerpo);
    const todo = (asunto + '\n' + texto);
    const bajo = todo.toLowerCase();
    const m = monto(todo);
    if (!m) return null;

    let tipo = null;
    if (/tarjeta de cr[eé]dito/.test(bajo) && /(compra|cargo|transacci[oó]n|consumo)/.test(bajo)) tipo = 'credito';
    else if (/(tarjeta de d[eé]bito|cuenta corriente|cuenta vista|transferencia|cargo (en|a) (su |tu )?cuenta|giro|pago de cuenta|pac\b)/.test(bajo)) tipo = 'cuenta';
    if (!tipo) return null;
    if (/(abono|transferencia recibida|has recibido|te transfiri)/.test(bajo)) tipo = 'abono';

    return {
      id: id || ('m' + Math.random().toString(36).slice(2)),
      tipo,                       // credito | cuenta | abono
      tarjeta: tipo === 'credito' ? ultimos4(todo) : null, // últimos 4 dígitos de la tarjeta
      cuenta: tipo !== 'credito' ? ultimos4(todo) : null,  // últimos 4 de la cuenta
      monto: m.valor,
      moneda: m.moneda,
      comercio: comercio(texto) || asunto.slice(0, 60),
      fecha: fecha(texto, fechaCorreo).toISOString(),
      asunto,
    };
  }

  const api = { parsear, limpiar };
  if (typeof module !== 'undefined') module.exports = api; else root.Parser = api;
})(this);
