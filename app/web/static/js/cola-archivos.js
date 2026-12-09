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
