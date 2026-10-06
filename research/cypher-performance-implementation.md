# Implementación y validación del motor Cypher

Fecha: 2026-10-06. Base: `c05ce06ea5d374f1d90f513945637ef80cb63444`.
Se preservaron los archivos de investigación y probes originales y los cambios existentes. No se creó rama ni commit.

## Baseline

Antes de editar, los probes originales reprodujeron seis defectos: ejecución de cancelados en cola, Promise cancelada sin asentarse/respuesta A aplicada a B, retención y eventos terminales duplicados, driver de validación routing descartado sin cierre, uso de callback incompatible con `session.close()` y requests retenidas/éxito posterior a cancelación. Estos probes afirman defectos: su éxito nunca se consideró validación de las correcciones.

La selección inicial de cinco suites pasó: 22 pruebas y dos snapshots. El benchmark original, sintético Node, tuvo medianas totales de 75,9/365,4 ms para 10k/50k filas escalares y 150,4/766,6 ms para grafos. Las comparaciones controladas posteriores usan su propio baseline y no comparan directamente estas ejecuciones aisladas.

## Cambios incrementales

1. **Ciclo de vida y conexiones.** WorkPool elimina cancelados en cola, libera referencias y termina cada trabajo una vez; retira workers con errores técnicos sin reejecutar consultas. Todos los mensajes de consulta/lote/ACK llevan requestId y generación. Las aperturas concurrentes comparten Promise; propietarios anteriores se cierran y sus resultados se descartan. El driver routing validado se reutiliza y los descartados se cierran, conservando fallback direct. La comprobación de conexión no crea sesiones desechables.
2. **Cancelación.** Stop registra intención; el estado terminal depende de la ejecución y la Promise real de cierre. Si Stop se procesa antes del terminal, vence la cancelación; después del terminal, no cambia el resultado. Los errores de cierre son errores técnicos. La prueba con navegador descubrió una espera del iterador que podía quedar pendiente al cerrar sesión: AbortSignal ahora interrumpe la espera de registro/ACK, permite salir del callback transaccional y completar el cierre. No se afirma rollback de una escritura auto-commit ni se añade retry de commit desconocido.
3. **Retención.** Un colector elimina requests terminales sin consumidores conservando stacks, fijados e hijos de scripts. Los activos siguen registrados hasta finalizar, incluso al limitar/eliminar frames; eliminar un frame no cancela escrituras. Exportaciones conservan su referencia a las filas. Los reducers no reconstruyen requests eliminadas ni alteran un terminal con respuestas tardías. Los cambios de pin/stack son inmutables.
4. **Editores y hints.** Un servicio común centraliza EXPLAIN, parámetros, DB, errores, timeout y abort. Deduplica sólo trabajo en vuelo, con consumidores contados y contexto/texto/parámetros/esquema; no guarda caché de permisos/resultados. Sólo dos hints ocupan workers simultáneamente; los usuarios tienen prioridad con protección frente a inanición. Cada editor conserva su revisión vigente; callbacks Monaco se actualizan mediante refs. Botón y atajo leen el texto actual; FrameEditor rerun evita el valor atrasado por debounce.
5. **Metadatos.** Reads confirmados por summary/counters omiten el refresco posterior. Escrituras/resultados desconocidos, polling y refresco manual se mantienen. Se agrupan solicitudes en vuelo por grupo/DB/contexto y se descarta publicación de conexiones o DB anteriores. El throttle conserva un refresco final pendiente.
6. **Resultados y exportación.** Consumo dentro del callback transaccional, lotes de hasta 256 filas o presupuesto de 8 ms y un ACK en vuelo. Los intentos reinician las filas provisionales; secuencias duplicadas no duplican registros. Redux recibe filas completas sólo al éxito final. Codecs conservan tipos Neo4j, Integer de alta precisión, escapes y Vector. Se sustituyeron búsquedas lineales repetidas por Set y recorridos tempranos. CSV/JSON comparten codecs de copia/descarga y procesan lotes; el guardado nativo escribe chunks y comunica errores reales. No se añadieron LIMIT, truncamiento, reconsultas de exportación ni cambios READ/WRITE, :auto o retry del driver.

## Pruebas y comprobaciones

- Suite completa: **148 suites, 937 pruebas y 83 snapshots**, todos aprobados.
- TypeScript `tsc --noEmit`, ESLint de archivos modificados/nuevos y `git diff --check`: aprobados.
- Build production: aprobado; mantiene dos advertencias de tamaño de assets/entrypoint.
- Regresiones: cola saturada/prioridad, cancelación en conexión y ejecución, cierre fallido, Stop/completion, mensajes tardíos/generación, terminales duplicados, fallos técnicos sin retry, apertura concurrente/reconexión, intentos y batches duplicados, limpieza con scripts/fijados/activos, ambos editores, abort/timeout/dedup de hints, contextos de metadatos, tipos anidados y Vector, equivalencia exacta CSV/JSON y errores de guardado.
- Servidor real **Neo4j 4.4.48 Community**, driver **6.2.0**, `bolt://` y `neo4j://`: 1/1.000/10.000/100.000 filas, conteos y orden/tipos de última fila, summary/counters, escrituras managed y auto-commit, códigos de error y cancelación activa. ACK/clone se simulan en Node para esas mediciones.
- Browser y workers reales del build final: MainEditor con 1.000 filas y Integer `9007199254740993`, Point/Date; copia CSV de 1.001 líneas con encabezado y extremos; FrameEditor ejecutó texto editado; Stop mostró `Query terminated` en lectura de diez millones de filas y la consulta siguiente devolvió su resultado preciso. No se capturaron errores de consola. La pantalla de inicio mostró `Unknown command :play start`, comportamiento de guía ajeno a estos cambios.

## Mediciones

Datos completos y alcance: `cypher-performance-results.json`. Cada escenario de 30 repeticiones excluye un warmup. Los escenarios de 1 y 100k filas usan **una sola muestra**: sus campos p50/p95 son sólo esa observación, no percentiles fiables.

| Comparación | Antes | Después | Alcance |
|---|---:|---:|---|
| Cola usuario p95, 100 hints | 24,11 ms | 0,02 ms | Timers sintéticos, pool 10 |
| Mayor pausa decode p95, 50k escalares | 107,8 ms | 3,8 ms | Transporte sintético Node |
| Mayor pausa decode p95, 50k grafos | 274,0 ms | 3,7 ms | Transporte sintético Node |
| Heap incremental muestreado p95, 50k grafos | 157,7 MiB | 87,6 MiB | Fixture + codecs + clone + acumulado Node |
| Total p95, 10k filas direct | 317,5 ms | 280,0 ms | Servidor real, consumidor Node |
| Mayor pausa decode p95, 10k direct | 96,2 ms | 4,2 ms | Servidor real, consumidor Node |
| Total p95, 10k routed | 275,7 ms | 285,5 ms | Servidor real, consumidor Node |
| Mayor pausa decode p95, 10k routed | 87,4 ms | 4,3 ms | Servidor real, consumidor Node |

La latencia total es mixta: routed 10k empeoró en esta ejecución. Los lotes reducen las pausas indivisibles y copias transitorias; no eliminan la retención O(n) de las filas. En 1k filas el heap real puede aumentar. El heap sintético es incremento sobre el fixture; el heap real es heap absoluto muestreado del proceso Node. Ninguno es pico exacto, RSS ni memoria agregada de navegador y workers. Mover filas fuera de Redux no se presenta como prueba de reducción total de memoria.

## Reproducción y límites

- `node --expose-gc research/cypher-performance-comparison.cjs`
- `node research/cypher-scheduler-comparison.cjs` (baseline Git c05ce06 fijado)
- `node --expose-gc research/cypher-real-server-validation.cjs` contra el servidor local desechable configurado en puerto 17687; las credenciales del script son exclusivamente de prueba.

No quedaron puntos de implementación deliberadamente bloqueados. Queda validación pendiente de CPU/RSS agregados y latencia de interacción p95 del navegador antes/después, conexiones bajo fallos de red reales, retries transitorios forzados en servidor, saturación prolongada del navegador, servidores 5/6 y Enterprise multi-DB/permisos. El entorno disponible fue Community 4.4; Vector y las carreras/reintentos/contextos se cubrieron con regresiones controladas, no con esos servidores. El smoke test real de FrameEditor no establece por sí solo que el intervalo fue menor de 300 ms; la regresión automatizada sí controla esa carrera.

El presupuesto temporal se verifica entre registros: una fila extraordinariamente grande todavía puede provocar una pausa larga. La cancelación depende del cierre del driver/servidor; no hay garantía de duración máxima ni de deshacer un commit ya efectuado. El fallback Blob de descarga y clipboard requieren mantener la salida completa según sus APIs. No se midió equivalencia de notifications emitidas por versiones distintas del servidor; el contrato de summary y notifications se preserva y se prueba con fixtures.

El contenedor de validación y el servidor HTTP temporal se detuvieron al terminar. La evidencia visual está en `cypher-browser-validation.jpg`.
