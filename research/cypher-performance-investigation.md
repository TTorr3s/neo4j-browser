# Mejoras de rendimiento y eficiencia al ejecutar Cypher

La primera inversión debe ser corregir el ciclo de vida de consultas, resultados y conexiones. El código permite que un trabajo cancelado en cola llegue a ejecutarse, retiene resultados de frames eliminados y pierde la propiedad de un driver temporal. Corregir estos casos reduce trabajo y recursos innecesarios sin recortar filas ni cambiar la semántica de las consultas. Después conviene controlar los EXPLAIN del editor y reducir el procesamiento de resultados en el hilo principal.

Aplica al main editor y al frame editor del checkout `c05ce06ea5d374f1d90f513945637ef80cb63444`, revisado el 6 de octubre de 2026. Complementa el [contexto del motor de queries](/Users/jesus/sources/personal/neo4j-browser/research/cypher-query-flow.md). Las reproducciones usan módulos reales con transporte simulado; el caso de cierre usa una sesión real del driver instalado 6.2.0, sin ejecutar consultas. Las ganancias de latencia, CPU y memoria requieren medición en navegador y base de datos.

## Prioridades de implementación

| Orden | Cambio | Beneficio esperado | Complejidad |
| --- | --- | --- | --- |
| 1 | Cancelación completa y mensajes identificados | Evitar consultas canceladas que se ejecutan, Promises pendientes y respuestas cruzadas | Media alta |
| 2 | Liberar requests sin frames que las referencien | Evitar crecimiento de memoria durante sesiones largas | Media |
| 3 | Reutilizar y cerrar drivers con propiedad explícita | Evitar drivers y conexiones sobrantes, y validaciones repetidas al conectar | Baja media |
| 4 | Coordinar hints y actualizar callbacks del editor | Reducir EXPLAIN obsoletos y proteger la respuesta al pulsar Run | Media |
| 5 | Refresco selectivo de metadatos | Reducir consultas auxiliares tras cada ejecución | Media |
| 6 | Optimizar recorridos del grafo y transportar resultados por lotes | Reducir CPU, copias grandes y pausas de interfaz | Baja para recorridos; alta para lotes |
| 7 | Compartir serialización y exportar por lotes | Reducir arrays intermedios y bloqueo al exportar | Media alta |

El orden combina costo, corrección y recursos evitables. Para resultados muy grandes, el transporte por lotes puede adelantarse después de estabilizar cancelación e identidad de las ejecuciones.

## Defectos reproducidos del ciclo de vida

### Cancelación de trabajos en cola

[bolt.cancelTransaction](/Users/jesus/sources/personal/neo4j-browser/src/shared/services/bolt/bolt.ts:81) busca un worker asignado. Si el trabajo sigue en cola, usa el registro de transacciones del hilo principal; ese registro no contiene el trabajo pendiente del worker. La reproducción ocupa un pool de tamaño uno, encola una segunda consulta, solicita su cancelación y libera la primera. La segunda permanece en cola y luego se envía al worker; el callback de cancelación no se llama.

Agregar una operación de cancelación al pool que distinga trabajos pendientes, en ejecución y terminados. Para un trabajo pendiente, quitarlo de la cola, asentar su Promise con un resultado de cancelación tipado y publicar el estado terminal exactamente una vez. Stop no debe esperar que exista una sesión para cancelar un trabajo que todavía no arrancó.

Para trabajos activos, manejar también el período de conexión anterior al registro de sesión. Guardar la intención de cancelación desde RUN y comprobarla después de conectar y antes de abrir la transacción. Si falla el cierre, propagar el resultado del intento; no presentar una cancelación de servidor como confirmada sólo por dejar de mostrar el frame.

### Cierre de sesiones y respuestas de workers

[transactions.closeFn](/Users/jesus/sources/personal/neo4j-browser/src/shared/services/bolt/transactions.ts:42) llama `session.close(cb)`. El driver instalado expone `close(): Promise<void>` y no invoca ese callback. La reproducción con sesión real confirma cero llamadas al callback después del cierre. El worker depende de él para enviar POST_CANCEL, por lo que falta el acuse esperado. La [API oficial de Session](https://neo4j.com/docs/api/javascript-driver/current/class/lib6/session.js~Session.html) confirma el contrato basado en Promise.

Además, [setupBoltWorker](/Users/jesus/sources/personal/neo4j-browser/src/shared/services/bolt/setup-bolt-worker.ts:56) libera el trabajo al recibir POST_CANCEL pero deja pendiente la Promise original. Las [respuestas](/Users/jesus/sources/personal/neo4j-browser/src/shared/services/bolt/boltWorkerMessages.ts:59) no incluyen requestId. Como el [pool reemplaza worker.onmessage](/Users/jesus/sources/personal/neo4j-browser/src/shared/services/WorkPool.ts:58) al asignar el siguiente trabajo, una respuesta tardía puede entregarse al siguiente consumidor.

La reproducción inyecta la secuencia POST_CANCEL de A → RUN de B → RESPONSE de A. B recibe el resultado de A y la Promise de A sigue pendiente. Es un defecto del protocolo bajo ese orden simulado; su frecuencia en una conexión real no está medida. Corregir únicamente `session.close(cb)` dejaría este segundo hueco.

La solución debe cubrir el protocolo completo:

- Incluir `requestId` y una generación de conexión en RUN, RESPONSE, ERROR y CANCELLED. Reservar un identificador de intento para reintentos si se incorporan lotes.
- Mantener un registro de consumidores por identidad; comprobarla antes de liberar un worker o entregar datos.
- Separar el acuse de solicitud de cancelación del evento terminal que permite reutilizar el worker. La reutilización debe esperar el cierre y el final del manejador activo.
- Asentar una sola vez la Promise de ejecución, la de cancelación y el trabajo del pool. Cancelar una request ya terminada debe responder inmediatamente sin cambiar success a canceling ni borrar su resultado.
- Cubrir `worker.onerror`, `messageerror`, fallos síncronos de `postMessage` y errores de reconstrucción. Retirar el worker averiado y rechazar el trabajo de forma identificada; no repetir automáticamente escrituras con resultado de commit desconocido.

[WorkPool.finishWork](/Users/jesus/sources/personal/neo4j-browser/src/shared/services/WorkPool.ts:131) conserva `worker.work` después de terminar. La reproducción confirma que payload y callbacks siguen referenciados y que un segundo finish vuelve a llamar onFinish. Limpiar referencias al terminar, guardar el callback antes de limpiar y hacer terminales idempotentes.

Por último, el [handler de éxito](/Users/jesus/sources/personal/neo4j-browser/src/shared/services/commandInterpreterHelper.ts:444) publica success incondicionalmente y el [reducer de requests](/Users/jesus/sources/personal/neo4j-browser/src/shared/modules/requests/requestsDuck.ts:89) acepta la transición canceling → success. Definir la carrera Stop/completion en una única máquina de estados, con una regla documentada sobre cuál evento terminal gana. El estado de la interfaz no demuestra rollback de una escritura, especialmente con `:auto`.

### Retención de resultados al eliminar frames

El [reducer de frames](/Users/jesus/sources/personal/neo4j-browser/src/shared/modules/frames/framesDuck.ts:280) elimina frames al cerrar, limpiar o alcanzar maxFrames. El reducer de requests no maneja esas acciones ni dispone de una acción de eliminación. La reproducción conserva la misma referencia al resultado después de REMOVE y CLEAR_ALL. El límite de 15 frames por defecto no limita el número de resultados retenidos en requests.

Agregar un recolector de requests basado en referencias: considerar los frames conservados, todas sus entradas de stack y los hijos de scripts. Eliminar resultados terminales que ya no tengan consumidores después de REMOVE, CLEAR_ALL, ENSURE_MAX_FRAMES y reemplazos de rerun. Limpiar también descendientes de scripts que hayan quedado inaccesibles.

Conservar el seguimiento de trabajos activos hasta que terminen y descartar su resultado si nadie lo necesita. Eliminar un frame por límite de historial no debe cancelar silenciosamente una escritura. Impedir que una respuesta tardía vuelva a crear una request ya recolectada. Preservar los frames fijados, las exportaciones en curso y las referencias válidas.

Si el volumen justifica una segunda fase, separar los datos grandes de Redux en un `ResultStore`. Redux conservaría estado, summary e identificador; el store conservaría chunks de records con un ciclo de vida explícito. Este cambio requiere medir también memoria de workers, persistencia y copias al exportar: mover los datos fuera de Redux por sí solo no reduce su tamaño.

### Driver temporal sin propietario

[buildGlobalDriversObject](/Users/jesus/sources/personal/neo4j-browser/src/shared/services/bolt/globalDrivers.ts:57) crea un driver para verificar routing. No lo guarda en `driversObj` ni lo cierra. Después crea otro routed driver. La reproducción con fábrica simulada crea tres drivers —verificación, routed y direct— y deja uno sin cerrar cuando cierra su propietario.

Guardar y reutilizar el driver verificado cuando routing es válido. Cerrar el temporal si se descarta y cerrar todos los drivers al fallar o desconectar. Propagar Promises de cierre y evitar cerrar dos veces el mismo objeto en el fallback direct. Manejar el caso de una fábrica que devuelve null y el fallback de versiones antiguas.

[ensureConnection](/Users/jesus/sources/personal/neo4j-browser/src/shared/services/bolt/boltConnection.ts:151) crea y cierra una sesión direct para comprobar la existencia de drivers antes de cada query; puede crear un driver direct aunque se vaya a usar sólo routed. Sustituirlo por un gestor de conexión que compruebe el contexto y reutilice una única Promise de apertura. La disponibilidad real la debe confirmar la conexión o la ejecución, no la mera construcción de una sesión.

Mantener una generación de conexión para descartar jobs de credenciales o host anteriores tras desconectar. Primero arreglar propiedad y cierre; comparar luego menos workers con más sesiones por worker. El número óptimo de workers requiere medición de CPU, sockets y latencia, y puede variar por navegador y carga.

## Reducir consultas auxiliares sin perder hints

[CypherEditor.addWarnings](/Users/jesus/sources/personal/neo4j-browser/src/neo4j-arc/cypher-language-support/cypher-editor/CypherEditor.tsx:433) envía EXPLAIN por cada sentencia elegible después del debounce de 300 ms. Los hints y Run usan el mismo pool FIFO de 10 workers. El timeout local de 30 segundos en [MainEditor](/Users/jesus/sources/personal/neo4j-browser/src/browser/modules/Editor/MainEditor.tsx:288) y [FrameEditor](/Users/jesus/sources/personal/neo4j-browser/src/browser/modules/Frame/FrameEditor.tsx:219) sólo rechaza la Promise de interfaz; no detiene el trabajo en la base.

Implementar un `EditorDiagnosticsService` compartido:

- Mantener una revisión por modelo e invalidarla inmediatamente al editar, ejecutar, cambiar DB/parámetros o desmontar. Aplicar markers sólo a la revisión y contexto que produjeron la respuesta.
- Conservar únicamente la última revisión pendiente por editor y cancelar hints obsoletos activos mediante el ciclo de vida corregido. Un `switchMap` sobre una Promise sólo deja de escucharla; no cancela el trabajo Bolt.
- Dar prioridad a Run, con un límite de concurrencia para hints. Empezar la comparación experimental con uno o dos hints globales simultáneos dentro del pool existente y evitar colas crecientes de revisiones antiguas. Incluir equidad para que el trabajo auxiliar pendiente tenga oportunidad de completarse.
- Reutilizar solicitudes idénticas en vuelo con clave de conexión, DB, texto exacto, parámetros y revisión del esquema. No guardar un cache persistente que pueda ocultar cambios del servidor o de permisos.
- Mantener análisis y feedback local con la frecuencia actual; ajustar el debounce remoto sólo si la carga sigue siendo excesiva. Cancelar también al vencer el timeout.

Corregir antes el contexto de esos hints. Ambos padres omiten `useDb` al enviar el request; el [epic sí lo acepta](/Users/jesus/sources/personal/neo4j-browser/src/shared/modules/cypher/cypherDuck.ts:135). Ambos rechazan `response.result` en errores, pero el epic retorna `error`. Centralizar el contrato tipado, los parámetros, el timeout y el error original. Clasificar las consultas automáticas con metadata de background para poder medirlas separadamente.

El [efecto que inicializa Monaco](/Users/jesus/sources/personal/neo4j-browser/src/neo4j-arc/cypher-language-support/cypher-editor/CypherEditor.tsx:584) corre sólo al montar. El debounce y los atajos capturan las versiones iniciales de `addWarnings`, `sendCypherQuery`, `onExecute` y otras props. Actualizar estas funciones mediante refs al contexto vigente o un mecanismo equivalente, manteniendo una instancia Monaco. Esto también protege hints tras cambiar parámetros y el rerun tras cambiar la request del frame.

El [botón de rerun](/Users/jesus/sources/personal/neo4j-browser/src/browser/modules/Frame/FrameEditor.tsx:268) ejecuta `editorValue`, actualizado por debounce. Hacer que lea `editorRef.current.getValue()` cuando existe un editor activo, con fallback al preview. Botón y atajo deben ejecutar el mismo texto y contexto dentro de los últimos 300 ms. Es una mejora de corrección que evita repetir una consulta equivocada.

No cambiar todos los EXPLAIN a READ sin probar EXPLAIN de escrituras, procedimientos, permisos y routing. Tampoco clasificar consultas de usuario por palabras clave o sustituir transacciones administradas por auto-commit sólo por velocidad.

## Refrescar metadatos según su necesidad

El [finally del handler Cypher](/Users/jesus/sources/personal/neo4j-browser/src/shared/services/commandInterpreterHelper.ts:460) pide un refresco después de éxito, error o cancelación. [pollDbMeta](/Users/jesus/sources/personal/neo4j-browser/src/shared/modules/dbMeta/dbMetaEpics.ts:447) verifica conectividad y solicita tipos, funciones, procedimientos, rol y bases, según soporte. Varias de esas consultas usan el driver del hilo principal, por lo que el límite del pool de workers no restringe toda la actividad.

Ya existe throttle hasta DB_META_DONE y polling periódico de 110 segundos. No hace falta añadir otro throttle idéntico. El problema es qué se refresca: una lectura sin cambios puede iniciar de nuevo trabajo costoso tras terminar el refresco anterior. Además, labels/types se lanza sin await, así que DB_META_DONE no garantiza que esa parte haya acabado.

Separar metadatos por conexión y DB, con solicitudes únicas en vuelo para cada grupo. Usar summary/counters para refrescar inmediatamente los grupos afectados por escrituras confirmadas. Mantener polling y refresco manual para cambios externos; conservar un refresco conservador para operaciones con efectos o resultado desconocidos. Funciones/procedimientos pueden usar una caducidad independiente y refrescarse al reconectar. Antes de ampliar esa caducidad, fijar el período de desactualización aceptable de autocomplete.

Comprobar la generación de DB/conexión antes de publicar datos: una respuesta de la DB anterior no debe reemplazar el esquema actual. Las consultas a un frame ligado a otra DB deben invalidar el grupo correspondiente.

## Procesamiento de resultados grandes

El camino actual consume todo el QueryResult y realiza tres etapas de transporte: [codificación recursiva](/Users/jesus/sources/personal/neo4j-browser/src/shared/services/bolt/boltWorkerMessages.ts:59), copia de objetos y [reconstrucción de Record y tipos](/Users/jesus/sources/personal/neo4j-browser/src/shared/services/bolt/setup-bolt-worker.ts:68). La reconstrucción ocurre en el hilo principal. La tabla ya memoiza columns/data y [limita las filas mostradas](/Users/jesus/sources/personal/neo4j-browser/src/browser/modules/Stream/CypherFrame/RelatableView/relatable-view.tsx:73); ese límite no elimina el costo de obtener y transportar las demás filas.

### Referencia sintética del transporte actual

Node v24.21.0, driver 6.2.0, módulos actuales transpilados en memoria, tres iteraciones por escenario y mediana. La construcción del fixture queda fuera de los tiempos. `structuredClone` aproxima la copia de objetos; no mide postMessage, scheduling del navegador, red, servidor, render ni pico de memoria. Las medianas de etapas pueden no sumar exactamente la mediana del total.

| Fixture | Filas | Codificar ms | Copiar ms | Reconstruir ms | Total ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Mapas con Integer, texto y arrays | 10 000 | 23.1 | 16.1 | 21.0 | 60.5 |
| Mapas con Integer, texto y arrays | 50 000 | 120.3 | 83.6 | 100.4 | 305.1 |
| Nodes con Integer grande, Point y Date | 10 000 | 41.5 | 29.7 | 53.3 | 124.7 |
| Nodes con Integer grande, Point y Date | 50 000 | 214.5 | 166.4 | 259.6 | 640.9 |

Estos tiempos justifican perfilar reconstrucción y tamaño de mensajes. No cuantifican todavía el ahorro de una implementación nueva.

### Recorridos y lotes

Una mejora acotada está en [VisualizationView](/Users/jesus/sources/personal/neo4j-browser/src/browser/modules/Stream/CypherFrame/VisualizationView/VisualizationView.tsx:129): al alcanzar el límite de nodos, cada relación hace hasta dos búsquedas lineales en uniqNodes. Crear un Set de ids y comprobar los extremos reduce esa fase de O(relaciones × nodos visibles) a O(relaciones + nodos visibles), conservando los nodos elegidos, relaciones y orden. Medir aparte extracción y deduplicación, que siguen recorriendo datos.

[resultHasNodes](/Users/jesus/sources/personal/neo4j-browser/src/browser/modules/Stream/CypherFrame/helpers.ts:133) extrae, aplana y filtra entidades para responder un booleano; resultados tabulares sin nodos pueden recorrer todas las filas repetidamente. Usar búsqueda recursiva con salida temprana y memorizar capacidades por identidad del resultado, o calcularlas durante la conversión existente. Conservar detección dentro de arrays, mapas y paths.

Para el cambio de mayor alcance, consumir `tx.run()` mediante iteración asíncrona dentro del callback de la transacción y emitir mensajes por lotes. El [manual de consumo asíncrono](https://neo4j.com/docs/javascript-manual/current/query-async/) documenta el control de ritmo mediante el iterador y exige consumir dentro de la función de transacción. La aceptación del lote por el consumidor debe frenar la lectura del siguiente para limitar los mensajes en vuelo.

Probar lotes por filas y presupuesto de bytes o tiempo; una sola fila puede ser enorme. Compartir keys por lote en un formato de transporte versionado y reconstruir sólo sus campos. Mantener compatibilidad con Integer, temporales, Point, Node, Relationship, Path, mapas y propiedades que colisionan con el marcador `transport-class`.

Incluir `requestId`, intento y secuencia en cada lote. Las transacciones administradas pueden reintentar: descartar datos del intento anterior y no duplicar filas. Los datos antes del éxito final son provisionales; no publicar success ni permitir exportación definitiva antes de confirmar la transacción. Preservar errores y notifications finales. Evitar concatenar todos los records en Redux en cada lote, porque eso copia repetidamente el acumulado.

Los lotes reducen picos de mensajes y pausas de procesamiento, pero conservar todas las filas en memoria sigue teniendo costo O(n). Para acotarlo de verdad, hace falta almacenamiento por chunks y recuperación de páginas, posiblemente con IndexedDB tras probar cuotas, tipos y limpieza. Mantener acceso completo para tabla, grafo y exportación sin volver a ejecutar la consulta. Ajustar sólo fetchSize no corrige la materialización completa actual.

## Exportación y refactorizaciones que facilitan futuros cambios

[exportCSV y copyCSV](/Users/jesus/sources/personal/neo4j-browser/src/browser/modules/Stream/CypherFrame/CypherFrame.tsx:201) duplican conversión y crean arrays completos. JSON también crea un array intermedio completo. Ser funciones async no evita que el trabajo anterior al primer await bloquee la interfaz.

Extraer codecs CSV/JSON compartidos por copia y descarga, con entrada por fila o chunk. Usar procesamiento por lotes con cesión del hilo o un worker según el perfil medido. Enviar de nuevo el resultado entero a un worker agrega otra copia y puede aumentar el pico de memoria; aprovechar el ResultStore o un protocolo con confirmación de lotes. Para descarga, escribir chunks cuando el mecanismo de guardado lo admita y conservar un fallback Blob compatible. Para clipboard sigue siendo necesario producir el texto final y respetar su límite actual.

Mantener exactamente encabezados, orden, filas exportadas, precisión numérica y formatos actuales durante la refactorización. La validez JSON de Point y no finitos merece una mejora funcional separada con contrato explícito. Inspeccionar SaveResult y mostrar errores reales de guardado. No reejecutar consultas para exportar ni usar el subconjunto visible como si fuese todo el resultado.

La estructura propuesta tiene responsabilidades pequeñas:

- `QueryExecutionService`: contexto de ejecución, identidad, cancelación y política de resultados terminales.
- `QueryScheduler`: cola, prioridad de usuario/background, estado de workers y limpieza idempotente.
- `ConnectionManager`: propiedad de drivers, apertura única en vuelo y generación de conexión.
- `EditorDiagnosticsService`: revisiones, EXPLAIN y contexto actual de Monaco.
- `ResultStore` y codecs: transporte, tipos, retención y serialización para exportación.

Migrar una frontera por cambio, conservando adapters para consumidores existentes. Unificar los wrappers Bolt que repiten armado del payload y reemplazar `any` en los mensajes y estados críticos. Mantener READ/WRITE, direct/routed, `:auto` y reintentos como opciones explícitas.

Antes de depender de memoización más agresiva, corregir [mutaciones de frames existentes](/Users/jesus/sources/personal/neo4j-browser/src/shared/modules/frames/framesDuck.ts:80): se cambia stack y se mutan flags de objetos de state. Las referencias inmutables son necesarias para que selectores y React detecten correctamente los cambios. No introducir caches de resultados de consultas, parsers alternos o paralelización de scripts como parte de estas correcciones.

## Plan de medición y criterios de aceptación

Medir por separado Run de usuario, EXPLAIN y metadatos. Registrar desde clic/atajo hasta enqueue, asignación de worker, conexión, ejecución y consumo, codificación, recepción, reconstrucción, publicación y primer render útil. Registrar las duraciones locales en cada contexto; no restar directamente relojes de worker y main sin normalizarlos. Los tiempos de summary del servidor no equivalen a la latencia percibida.

Comparar main/frame, conexión fría/caliente, una/múltiples sentencias y cargas de 1, 1 000, 10 000 y 100 000 filas. Incluir filas anchas, grafos y mapas anidados; probar escritura con RETURN, `:auto`, errores y reintentos. Saturar el pool con hints y ejecutar Run; cancelar mientras está en cola, conectando, consumiendo o a punto de terminar; cerrar y volver a ejecutar frames repetidamente.

| Cambio | Criterio de aceptación |
| --- | --- |
| Cancelación | Cero trabajos cancelados en cola enviados al servidor; cada Promise termina una vez; ningún mensaje de A actualiza B |
| Retención | Requests terminales sin consumidores eliminadas; heap retenido después de GC vuelve a una banda estable en ciclos de crear/cerrar/limpiar |
| Drivers | Cada driver creado tiene propietario y cierre; ninguna conexión del driver de verificación queda sin propietario |
| Hints | Una revisión pendiente por editor; concurrencia global acotada; markers corresponden a texto, DB y parámetros actuales |
| Prioridad de Run | Menor p95 de espera en cola bajo carga de hints, sin regresión material del feedback del editor |
| Metadatos | Menos consultas auxiliares por lectura; esquema vigente tras escrituras y cambio de DB; sin respuestas de contexto anterior |
| Resultados | Menor pausa máxima de reconstrucción y menor pico de memoria; mismas filas, tipos, summary y errores |
| Exportación | Mismos bytes o equivalencia previamente definida por formato; todas las filas presentes; interfaz responde y errores son visibles |

Registrar CPU, tareas largas de interfaz, tamaño de cola, número de EXPLAIN, consultas auxiliares por Run, sockets y memoria de main y workers. Comparar p50/p95 con al menos 30 ejecuciones por escenario estable, separando calentamiento y arranque frío. Fijar los presupuestos de latencia y memoria sobre ese baseline; no prometer porcentajes de mejora basados en lectura estática.

Preservar los límites visuales actuales sin añadir LIMIT automático, truncar resultados o convertir Integer a Number. Mantener el orden y la semántica transaccional de scripts. La [guía oficial de rendimiento](https://neo4j.com/docs/javascript-manual/current/performance/) explica que agrupar consultas o usar auto-commit cambia las garantías de ejecución; esas decisiones requieren una funcionalidad explícita, no una optimización transparente.

## Reproducciones y cobertura existente

[cypher-performance-probes.cjs](/Users/jesus/sources/personal/neo4j-browser/research/cypher-performance-probes.cjs) ejecuta seis probes: cancelación en cola, orden de mensajes de cancelación, referencias del pool al terminar, propiedad del driver de routing, contrato real de cierre de sesión y ciclo de vida de requests. Son diagnósticos que afirman el comportamiento defectuoso actual; al implementar los cambios deben reemplazarse por pruebas de regresión que afirmen el contrato corregido.

```sh
node research/cypher-performance-probes.cjs
node --expose-gc research/cypher-performance-probes.cjs --benchmark
```

Las cinco suites seleccionadas pasaron: WorkPool, cypherRequestEpic, boltConnection, framesDuck y CypherEditor. Resultado: 22 tests y dos snapshots. Esa cobertura no incluye todos los huecos anteriores; boltConnection.test sólo comprueba el rechazo de un driver null.

```sh
node node_modules/jest/bin/jest.js --runInBand --silent --runTestsByPath \
  src/shared/services/WorkPool.test.ts \
  src/shared/modules/cypher/cypherRequestEpic.test.ts \
  src/shared/services/bolt/boltConnection.test.ts \
  src/shared/modules/frames/framesDuck.test.ts \
  src/neo4j-arc/cypher-language-support/cypher-editor/CypherEditor.test.tsx
```

El primer cambio debe probar cola, sesión basada en Promise, cancelación durante conexión, mensajes tardíos, finish duplicado, error de worker y la carrera Stop/success en ambos editores. La recuperación de memoria y las garantías de commit requieren validación posterior con navegador y servidor reales.
