// Forja — textos de la biblioteca de documentos.

/** Insignia de un borrador: horas que faltan para que caduque (fase 2). */
export function textoCaducidad(expira, ahora = Date.now()) {
  const horas = (Date.parse(expira) - ahora) / 3600000;
  if (Number.isNaN(horas)) return 'Borrador';
  if (horas < 1) return 'Borrador · caduca en menos de 1 h';
  return `Borrador · expira en ${Math.round(horas)} h`;
}
