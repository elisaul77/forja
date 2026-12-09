// Forja — archivos elegidos mientras otra importación sigue en curso: se guardan y se importan al terminar.

/** Texto para la persona cuando su archivo queda esperando. */
export const textoEnEspera = (nombre, esperando) =>
  `Espera: «${nombre}» se importará cuando termine la importación en curso` + (esperando > 1 ? ` (${esperando} archivos en espera).` : ".");

/** Importa ya, o, si hay otra operación en curso, deja el archivo en `cola` y lo dice. Devuelve true si importó. */
export function recibirArchivo(archivo, { ocupado, cola, importar, avisar }) {
  if (ocupado()) {
    cola.push(archivo);
    avisar(textoEnEspera(archivo.name, cola.length));
    return false;
  }
  importar(archivo);
  return true;
}

/** Al terminar una operación: lanza el siguiente archivo en espera, si lo hay. */
export function lanzarSiguiente(cola, importar) {
  if (cola.length) importar(cola.shift());
}

/** Texto de un archivo que no se pudo importar. */
export const textoFalloImportacion = ({ nombre, motivo }) => `«${nombre}» no se pudo importar: ${motivo}`;

/** Mensaje mientras se importa `nombre`: conserva los fallos previos de esta tanda para que no se pierdan. */
export function textoImportando(nombre, fallos = []) {
  const previos = fallos.map(f => `${textoFalloImportacion(f)}.`).join(" ");
  return `${previos ? previos + " " : ""}Importando «${nombre}»…`;
}

/** Mensaje final de la tanda: todos los archivos que fallaron (o null si ninguno). */
export function textoFinalFallos(fallos = []) {
  if (!fallos.length) return null;
  return fallos.map(f => `${textoFalloImportacion(f)}.`).join(" ") + " Puedes volver a intentarlo.";
}

export const MENSAJE_OCUPADO = "Espera a que termine la operación en curso.";

/** Qué hacer con una acción pedida mientras otra operación sigue en curso:
 * "seguir" (libre), "esperar" (hay que aguardar su turno), "avisar" (aviso neutro) o "ignorar" (no pisar un error visible). */
export function decidirOcupado({ ocupado, esperar = false, hayError = false }) {
  if (!ocupado) return "seguir";
  if (esperar) return "esperar";
  return hayError ? "ignorar" : "avisar";
}
