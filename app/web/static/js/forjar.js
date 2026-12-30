// Forja — hacer de verdad un cambio que ya se ha visto (ADR 0047 y 0052): preparar el candidato,
// aplicarlo y recargar la pieza. Lo comparten la cinta viva, el adivino y el esbozo.
import { aplicarCandidatoDiseno, obtenerDisenoDocumento, obtenerDocumento, prepararCandidatoDiseno } from "./api.js?v=20261208";

const MAX = 16; // operaciones por candidato (`Prepare`)
const peticion = () => globalThis.crypto.randomUUID?.() ?? `forja-${Date.now()}-${Math.floor(performance.now() * 1000)}`;

/**
 * Aplica `operaciones` al documento de la pestaña y la recarga. Cada candidato es un paso del
 * historial. Lanza el error del servidor si alguno no sale; lo ya aplicado se queda y se ve.
 */
export async function forjar(tabs, entrada, { operaciones, resumen, diseno = null }) {
  const { id } = entrada.ficha;
  entrada.localRefresh = true; // el aviso del servidor llegaría a la vez que nuestra recarga
  let hechos = 0;
  try {
    for (let i = 0; i < operaciones.length; i += MAX) {
      const { revision, state_revision } = (i === 0 && diseno) || await obtenerDisenoDocumento(id);
      const candidato = await prepararCandidatoDiseno(id, {
        revision, state_revision, request_id: peticion(), operations: operaciones.slice(i, i + MAX), summary: resumen.slice(0, 500),
      });
      await aplicarCandidatoDiseno(id, candidato.id);
      hechos += 1;
    }
  } finally {
    try { if (hechos) await tabs.recargarTrasRevision(id, await obtenerDocumento(id)); } finally {
      entrada.localRefresh = false;
      entrada.scheduler.flush(true);
    }
  }
}
