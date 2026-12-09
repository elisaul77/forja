---
tipo: decision
titulo: Sandbox precalentado con las mismas protecciones por trabajo
estado: aceptada
revisado: 2026-12-08
sustituye: 0013-sandbox-y-secretos.md
sustituida_por:
---
# ADR 0037: Sandbox precalentado con las mismas protecciones por trabajo

## Contexto

Cada trabajo del sandbox costaba unos 2,4 s y de ellos unos 2,1 s eran `import build123d` en un intérprete nuevo (ADR 0013: un hijo nuevo con `posix_spawn` por trabajo). Lo paga cada `ejecutar_script`, `parametros` y `fusion` del agente y de la persona, y la suite de pruebas, que está limitada por el sandbox (ADR 0036). El planificador midió que un proceso que importa la pila una vez y hace `fork` por trabajo resuelve una caja trivial en 0,05 s. El dueño eligió la opción A (D4 del plan `plans/mejoras-ola2-plan.md`): precalentar sin perder ninguna protección por trabajo de la ADR 0013.

Al medir apareció además un defecto previo: el hijo se marca no volcable antes de escribir `oom_score_adj`, y con eso `/proc/self/oom_score_adj` pasa a ser de root, la escritura fallaba en silencio y los hijos se quedaban en 0, no en 1000.

## Decisión

**La plantilla.** El ejecutor (PID 1) lanza con `posix_spawn` un proceso plantilla (`python -P -m sandbox.zigoto`, `app/sandbox/zigoto.py`) con sesión propia, el entorno mínimo de siempre (BLAS/OMP a un hilo, `HOME` en `/tmp/forja-plantilla`) y la máscara de señales vacía. La plantilla se marca no volcable, pone `oom_score_adj` en 900 (un trabajo, a 1000, muere antes; el ejecutor, a 0, el último), `umask 077`, y se confina con Landlock: solo escribe bajo `/tmp`, `staging/trabajos` y `/proc`. Así las importaciones ven los mismos rechazos que en un hijo en frío; por ejemplo joblib queda en modo serie igual. Después importa `build123d`, `perfil_fdm`, `fdm_ops`, `malla_script`, `trimesh`, `solids` y `kernel.b123d_kernel`, y comprueba dos cosas: que tiene **un solo hilo** y que no tiene **ningún mapeo de memoria compartido escribible**, por el que un trabajo podría escribir en la plantilla y en el siguiente trabajo. Si falla cualquiera de las dos, lo dice y termina. Nunca ejecuta código del usuario. Solo lee su canal de control, un `socketpair` `SOCK_SEQPACKET` en el fd 3, sin ruta ni nombre abstracto.

**El punto de fork.** Para cada trabajo el ejecutor crea las mismas tuberías de siempre y pasa a la plantilla, por `SCM_RIGHTS`, el extremo de lectura de stdin y el de escritura de stderr, junto con el `HOME` del trabajo (`/tmp/forja-trabajo-*`, validado). La plantilla vuelve a comprobar que tiene un hilo y hace `fork` de un intermedio. El intermedio hace `fork` del hijo y sale enseguida, así que el hijo pasa a ser hijo del ejecutor, que lo recoge con su segador como a un hijo en frío. El hijo:

1. hace `setsid()`, para tener sesión y grupo propios, que son los que mata el vigilante;
2. deja como fds 0, 1 y 2 la tubería de stdin, `/dev/null` y la tubería de stderr, informa su pid y cierra **todos** los demás descriptores, incluido el canal de control;
3. deja la máscara de señales vacía, el entorno en `bootstrap.entorno_minimo(home)`, la caché de `tempfile` vacía, y vuelve a sembrar el generador global de numpy (el de `random` lo vuelve a sembrar Python al hacer fork);
4. ejecuta **el mismo** `bootstrap.main` que un hijo en frío: no volcable, ruta del trabajo por stdin, `umask`, `RLIMIT_DATA`/`CPU`/`FSIZE`/`CORE`, `oom_score_adj` 1000, entorno, `chdir` al `HOME`, Landlock (una capa propia encima de la de la plantilla, así que solo quedan escribibles su `salida/` y su `HOME`; `/proc` deja de serlo) y por último el script;
5. al terminar, se comporta como `sys.exit(main())` en un intérprete: espera los hilos no demonio, ejecuta los `atexit` y vacía stdio, con la misma semántica de `SystemExit` y Ctrl-C. Después hace `os._exit`. No desmonta los ~2600 módulos heredados, que costaba 0,9 s medidos.

La ruta del trabajo solo llega al hijo después de que el ejecutor registró su pid entre los trabajos vivos, como en frío. Si el registro falla, el hijo lee EOF y sale, y el barrido lo mata.

**Ciclo de vida.** Un hilo del ejecutor construye la plantilla al arrancar y otra nueva cada vez que hace falta. Antes de cada fork el ejecutor comprueba que la plantilla está viva (pidfd), que no está parada, que tiene un hilo según `/proc/<pid>/status` y que no creció más de 64 MB. A los 1000 trabajos se construye otra en segundo plano y la sustituye. El barrido de escapados respeta el grupo de la plantilla. El directorio de la plantilla en `/tmp` sobrevive a la limpieza por trabajo y se vacía antes de cada plantilla nueva.

**Caída al camino frío (fail closed).** Un trabajo corre en frío (`posix_spawn` de `bootstrap.py`, como en la ADR 0013) en estos casos: si `FORJA_SANDBOX_PRECALENTADO` no es `1`, porque `0` o cualquier valor desconocido desactiva la plantilla; si la plantilla no arrancó o no pasó sus comprobaciones (reintenta con espera de hasta 5 min); si está muerta, parada, con más de un hilo o crecida, en cuyo caso se descarta y se construye otra; si el fork falla o no responde en 15 s; o si al llegar el trabajo no hay plantilla lista tras esperar como mucho 30 s mientras se construye. Un trabajo nunca corre en una plantilla que no pasó las comprobaciones.

**Protocolo.** Se añaden dos claves opcionales. La petición `ejecutar` admite `"frio": true` (booleano; otro tipo da «pedido invalido»), que fuerza el camino frío para ese trabajo y sirve a las pruebas y para diagnosticar. La respuesta de un trabajo lanzado lleva `"modo": "caliente" | "frio"`, y la línea del registro del ejecutor termina en `modo=...`. `scripts_runner` no cambia, porque ignora las claves que no conoce. El modelo de concurrencia no cambia: un trabajo a la vez bajo el cerrojo y la espera en cola de la ADR 0034.

**`oom_score_adj`.** El hijo, en frío y en caliente, vuelve a ser volcable solo para esa escritura y la hace antes de ejecutar código del usuario. Otros procesos del uid 65534 no pueden aprovechar esa ventana: no hay otro trabajo vivo, y un escapado de un trabajo anterior está en su propio dominio Landlock, que no le deja hacer `ptrace` fuera. Si aun así falla, el hijo lo escribe en su stderr en vez de callarlo.

Sustituye en parte a la ADR 0013, que no se edita: «por trabajo lanza un hijo nuevo con `posix_spawn`» pasa a decir que el hijo sale de la plantilla con fork y que `posix_spawn` queda como camino frío; y «`oom_score_adj 1000`», que antes no se aplicaba, ahora sí se aplica. El resto sigue vigente.

## Alternativas consideradas

- Mantener un intérprete nuevo por trabajo (D4-B): cada llamada sigue pagando unos 2,1 s y la suite sigue limitada por el sandbox.
- Precalentar solo en el perfil de pruebas (D4-C): las pruebas dejarían de ejercitar el mecanismo de producción.
- Que el propio ejecutor importe la pila y haga fork: el ejecutor tiene varios hilos (segador, señales, barrido, conexiones) y hacer fork con hilos no es seguro. Además el ejecutor tendría la pila cargada para siempre.
- `clone(CLONE_PARENT)` para no necesitar el intermedio: Python no lo ofrece, y un `clone` crudo se salta la reinicialización de glibc y de CPython tras el fork (el tid en caché, los manejadores `at_fork`).
- Que la plantilla sea la madre del hijo y le pase su estado de salida al ejecutor: complica el bucle de la plantilla (tendría que atender `SIGCHLD`) y saca al hijo del segador y del barrido que ya existen.
- Terminar el hijo con la finalización completa del intérprete: 0,9 s por trabajo (medido) solo para desmontar módulos que el script no puede observar.

## Consecuencias

- (+) Latencia medida por trabajo (mediana de 3, en el sandbox de pruebas, de cliente a respuesta): caja trivial 2,90 s → 0,08 s; ejemplos `engranaje_recto` 3,31 → 0,23 s, `caja_tapa_encaje` 3,15 → 0,11 s, `union_clip` 2,94 → 0,11 s.
- (+) La suite completa (`scripts/test.sh`, 4 sandboxes) baja de 8,5–9,5 min (ADR 0036) a 2 min 35 s medidos (1717 + 57 pasadas, 1 omitida).
- (+) Se pueden comprobar por `tests/test_sandbox_caliente.py`. Las protecciones de cada hijo (descriptores, cwd, entorno, `umask`, límites, `oom_score_adj`, no volcable, `NoNewPrivs`, máscara de señales, sesión propia, uid y Landlock) son iguales en frío y en caliente. Un trabajo no ve ni hereda nada de lo que dejó el anterior, ni siquiera si parchea una clase de `build123d` u OCP. El bucle infinito, la fork bomb y el agotamiento de memoria quedan contenidos. Un trabajo no puede matar ni leer la plantilla. Los resultados son iguales en frío y en caliente. Las pruebas de penetración de `tests/test_sandbox.py` pasan sin cambios, y ahora corren en caliente.
- (−) Los trabajos comparten la disposición de memoria (ASLR) y el secreto de hash de Python de la plantilla. No hay un hermano vivo al que atacar, porque corren de uno en uno.
- (−) Diferencias que un script puede observar: los avisos que una biblioteca imprime **al importarse** (joblib) van al registro de la plantilla y no al stderr del trabajo; tras `import build123d` no aparecen en `os.environ` las variables `KMP_DUPLICATE_LIB_OK` ni `KMP_INIT_AT_FORK`; `sys.path` y `sys.modules` ya contienen lo que añadió la importación (`site-packages/lib3mf`), aunque el script no importe nada; el `cmdline` del hijo es el de la plantilla; los `__del__` de objetos vivos al salir no se ejecutan; un Ctrl-C sin capturar da la misma salida (−2) y la misma última línea, pero los marcos exteriores de la traza nombran a la plantilla.
- (−) `RLIMIT_DATA` cuenta los ~0,4 GB heredados aunque el script no importe nada. Con build123d ya era así en frío.
- (−) La plantilla ocupa unos 0,45 GB residentes de forma permanente en `forja-sandbox`. En el peor caso, un trabajo que copie todas las páginas heredadas, el contenedor llega a ~2,6 GB (plantilla 0,45 + hijo con `RLIMIT_DATA` 1,5, que incluye ~0,39 heredados, + tmpfs 0,5 + ejecutor 0,09), y durante ~3 s de reciclaje hay una segunda plantilla. Por eso el `mem_limit` es de 3 GB (también en los sandboxes de pruebas). El núcleo elige víctima por `rss + oom_score_adj·límite/1000`: un proceso del trabajo (1000) muere antes que la plantilla (900) solo si tiene más de ~200 MB residentes. Un trabajo con poca RSS que guarde memoria fuera de ella (p. ej. memfds) puede lograr que el OOM mate a la plantilla; el ejecutor lo resuelve ejecutando el trabajo siguiente en frío y reconstruyendo la plantilla.
- (−) Hay más código que auditar en el ejecutor: el hilo cuidador, el canal de control y el fork doble.
- Para desactivarlo, `FORJA_SANDBOX_PRECALENTADO=0` en el servicio `forja-sandbox` y recrearlo. Como el sandbox usa el `/app` de la imagen, el cambio solo llega al sandbox vivo al reconstruirla.
