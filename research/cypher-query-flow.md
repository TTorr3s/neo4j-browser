# Investigación: editores Cypher, ejecución, resultados y exportación

## Alcance y estado de la investigación

Exploración estática del repositorio `neo4j-browser`, realizada el 6 de octubre de 2026 sobre el checkout con HEAD `c05ce06ea5d374f1d90f513945637ef80cb63444`.

Se revisaron el main editor, el frame editor, el intérprete de comandos, los epics, el transporte Bolt con workers, la reconstrucción de tipos, las vistas de resultados y la exportación CSV/JSON. No se modificó código de aplicación, no se crearon ramas y no se delegó trabajo a agentes. No se ejecutaron pruebas ni consultas contra una base: las observaciones de riesgo son hipótesis para validar, salvo los comportamientos directamente visibles en el código.

Los paths siguientes son relativos a la raíz del repositorio. Los imports `services/...` apuntan a `src/shared/services/...`; `shared/...` a `src/shared/...`; `neo4j-arc/...` a `src/neo4j-arc/...`.

## 1. Arquitectura general

Hay dos rutas de consultas distintas:

```text
Ejecución solicitada por el usuario
MainEditor / FrameEditor
  → executeCommand
  → commandsDuck: separación e interpretación de comandos
  → commandInterpreterHelper: handler cypher
  → handleCypherCommand: parámetros, requestId, pending
  → bolt: transacción routed READ / WRITE
  → WorkPool (máximo 10 workers)
  → boltWorker → handleBoltWorkerMessage
  → transactions → neo4j-driver → base de datos
  ← records + summary / error
  ← serialización y reconstrucción de tipos Neo4j
  → requestsDuck: success / error
  → CypherFrame: tabla, texto, código, grafo, plan, warnings o errores
  → exportación local CSV / JSON

Consultas auxiliares del editor
CypherEditor: parseo del contenido + EXPLAIN para hints
  → sendCypherQuery
  → bus.self(CYPHER_REQUEST)
  → cypherRequestEpic → bolt.directTransaction → worker → driver
  ← summary.notifications → markers Monaco
```

El motor que ejecuta Cypher es el servidor Neo4j. Monaco es el motor de edición; los parsers locales dan soporte de lenguaje e identificación de sentencias. Los workers alojan el driver y el trabajo de conexión/ejecución, pero no ejecutan Cypher localmente.

## 2. Main editor frente a frame editor

| Aspecto | Main editor | Frame editor |
| --- | --- | --- |
| Archivo | `src/browser/modules/Editor/MainEditor.tsx` | `src/browser/modules/Frame/FrameEditor.tsx` |
| Editor común | `CypherEditor`, id `main-editor` | `CypherEditor`, id `editor-${frame.id}` |
| Entrada | Ref de Monaco; eventos del bus para cargar/focalizar contenido | Estado local `editorValue`, inicializado con `frame.cmd`; alterna preview/editor |
| Run | Lee el valor actual de la ref y despacha `executeCommand` | `run(cmd)` llama `reRun(frame, cmd)` |
| Después de Run | Limpia contenido, favorito activo, fullscreen y altura manual | Reutiliza id de frame, marca `isRerun`, mantiene contexto `useDb` |
| Historial | Array Redux + `useHistoryProvider`, con acceso async respaldado por IndexedDB | `frame.history.slice(1)`, sin provider async |
| Cancelación | El resultado queda en un frame con control Stop | Stop despacha `cancelRequest(frame.requestId)`; rerun cancela la request anterior |
| Exportación | No exporta directamente | Recibe callbacks `exportItems`/`copyItems` del componente de resultados |

El main editor usa `createRunCommandFunction(source)` tanto para teclado como para botón. La fuente identifica editor/playButton. FrameEditor usa la fuente `rerunFrame`.

Detalle importante: `MainEditor` ignora el argumento que recibe `onExecute` y lee la ref actual. En FrameEditor el teclado entrega el texto actual de Monaco, mientras el botón ejecuta `editorValue`. Este último se actualiza con debounce de 300 ms; conviene comprobar la consistencia entre ambos caminos al editar y ejecutar inmediatamente.

## 3. Editor y soporte de lenguaje

### Archivos principales

- `src/neo4j-arc/cypher-language-support/cypher-editor/CypherEditor.tsx`: montaje de Monaco, ref imperativa, cambios, historial, atajos, alturas, parseo, hints y limpieza.
- `.../cypher-editor/editorSupport.ts`: registro del lenguaje, completions, configuración de brackets/comentarios, snippets, soporte de esquema y temas.
- `.../language/CypherTokensProvider.ts`: tokenización para resaltado.
- `.../cypher-editor/editorSchemaConverter.ts`: adaptación de metadatos para el esquema del editor.
- `.../cypher-editor/CypherMonacoThemes.ts`: temas.
- `.../cypher-editor/snippets/`: definiciones y snippets personalizados.
- `src/shared/modules/editor/editorDuck.ts`: inicialización de soporte en `APP_START`, señal `CYPHER_EDITOR_READY`, actualización del esquema desde metadatos y parámetros.
- `src/shared/modules/dbMeta/dbMetaDuck.ts`: metadatos de la base; se solicita refresco al terminar consultas de usuario.
- `src/browser/hooks/useHistoryProvider.ts`: proveedor de historial para el main editor.

### Comportamiento

`CypherEditor` crea una instancia Monaco por editor y expone operaciones como leer/escribir valor, enfocar, cambiar posición y consultar altura. Registra acciones por instancia y dispone acciones, listeners y editor al desmontar; cancela también callbacks debounced.

El contenido se procesa con debounce de 300 ms: llama `onChange(text)` y `parse(text).referencesListener.queriesAndCommands`, luego `addWarnings`.

Enter ejecuta un editor de una sola línea no vacío; en varias líneas inserta salto. Existe además el atajo Ctrl/Cmd+Enter de ejecución. Las precondiciones evitan conflictos con sugerencias y búsqueda.

El autocomplete registra un provider global para `cypher`, con protección contra registros duplicados. Usa `editorSupport.update(content)` y `getCompletion`, cachea el último contenido parseado y combina soporte de esquema, funciones base y snippets. Los fallos de completions se registran en consola y degradan a sugerencias vacías.

### Hints enviados a la base

`addWarnings` advierte si hay varias sentencias con multistatement desactivado. Para sentencias elegibles envía `EXPLAIN <sentencia>`; excluye texto vacío, comandos `:`, `EXPLAIN` y `PROFILE`. Convierte `summary.notifications` en markers Warning, ajustando líneas/columnas por posición de la sentencia y prefijo EXPLAIN.

Ambos padres implementan una Promise alrededor de `bus.self(CYPHER_REQUEST)` con timeout de 30 segundos y parámetros convertidos. Ese timeout rechaza la Promise local: no implementa cancelación de la transacción.

`cypherRequestEpic` usa `bolt.directTransaction`, contesta por `$$responseChannel` y no crea el frame de resultados del Run. Los errores de hints se ignoran en `CypherEditor`.

## 4. Interpretación y ejecución de comandos

### Entrada común

`src/shared/modules/commands/commandsDuck.ts` define `executeCommand` y sus epics. `handleCommandEpic`:

1. Normaliza aliases de ayuda y limpia mensajes de error.
2. Solicita guardar historial y registra ejecución para estadísticas.
3. Evalúa si puede haber varias sentencias mediante semicolons.
4. Si multistatement está activo, usa `extractStatementsFromString`; excluye `:style` de esta separación.
5. Una sentencia pasa a `executeSingleCommand`; varias crean un frame padre `cypher-script` y frames/requests hijos.

`src/shared/services/commandUtils.ts` contiene extracción/limpieza y construcción del objeto interpretado; `src/shared/services/commandInterpreterHelper.ts` contiene handlers de comandos Browser y de Cypher. Por tanto, no todo texto del editor se envía como Cypher: comandos `:help`, `:param`, etc. siguen sus propios handlers.

### Handler Cypher

En `commandInterpreterHelper.ts`, el handler `name: 'cypher'`:

- Identifica `:auto`, ignorando comentarios para detectar el prefijo, y lo elimina del texto enviado.
- Consulta `shouldUseReadTransactions(state)`.
- Llama `handleCypherCommand` con parámetros del store, metadata de usuario/background y modo auto-commit.
- Crea/actualiza el frame con `requestId`, query, id y base seleccionada.
- En éxito guarda el `QueryResult` mediante `updateQueryResult(..., 'success')` y emite `successfulCypher`.
- En error actualiza sólo si la request continúa `pending`, emite `unsuccessfulCypher` y propaga el rechazo.
- En `finally` solicita `fetchMetaData()`.

`src/shared/modules/commands/helpers/cypher.ts` convierte parámetros con `applyParamGraphTypes`, asigna un UUID si no viene `requestId`, marca `cancelable: true`, transmite metadata/useDb/autoCommit y emite `send(id)` para crear estado `pending`.

La selección READ/WRITE es una configuración del Browser, no una clasificación automática del texto. El wrapper Bolt obtiene la base de `useDb` explícito o de su `_useDb` actual. El prefijo `:auto` llega al camino WRITE; el wrapper READ no incluye autoCommit en el payload. Conviene validar la combinación de read-transactions y `:auto` antes de cambiarla.

### Scripts de varias sentencias

`serialExecution` en `src/shared/services/utils.ts` encadena jobs de manera secuencial. Ante un rechazo, los siguientes jobs reciben `onSkip` y se mantienen rechazados; sus requests cambian a `skipped`. Antes de arrancar están en `waiting`.

No es una única transacción atómica para todo el script: cada sentencia Cypher invoca el handler y su transacción. Una sentencia ya completada no se revierte por el fallo de la siguiente. Los comandos Browser no permitidos en scripts se marcan para ignorar.

`src/browser/modules/Stream/CypherScriptFrame/CypherScriptFrame.tsx` y `Summary.tsx` muestran estados y resúmenes de los hijos. No hay en ese componente una exportación consolidada CSV/JSON del script.

## 5. Transporte Bolt, workers y driver

| Archivo | Responsabilidad |
| --- | --- |
| `src/shared/services/bolt/bolt.ts` | Fachada de conexión, base actual, consultas directas/routed y cancelación; crea pool de 10 workers |
| `src/shared/services/WorkPool.ts` | Cola FIFO, asignación/reutilización de workers, registro de trabajo y callbacks de finalización |
| `src/shared/services/bolt/boltWorker.ts` | Entrada del worker |
| `src/shared/services/bolt/boltWorkerMessages.ts` | Contrato RUN/RESPONSE/ERROR/CANCEL, payloads y serialización |
| `src/shared/services/bolt/handleBoltWorkerMessage.ts` | Asegura conexión, selecciona transacción, responde y clasifica errores |
| `src/shared/services/bolt/setup-bolt-worker.ts` | Promise en el hilo principal, finaliza trabajo y reconstruye resultados |
| `src/shared/services/bolt/transactions.ts` | Sesiones, transacciones, registro de consultas cancelables y cierre |
| `src/shared/services/bolt/boltHelpers.ts` | Selecciona `executeRead`/`executeWrite` según modo de sesión |
| `src/shared/services/bolt/boltConnection.ts` | Apertura y mantenimiento de conexiones |
| `src/shared/services/bolt/driverFactory.ts` | Construcción de `neo4j.driver(...)` |
| `src/shared/services/bolt/globalDrivers.ts` | Drivers direct/routed por contexto de ejecución |
| `src/shared/services/bolt/txMetadata.ts` | Metadata que distingue consultas de usuario y background |

`bolt.ts` tipa recursivamente los parámetros antes de `postMessage`. En el worker, `applyGraphTypes` restaura tipos antes de ejecutar.

`transactions.ts` crea sesión con database y modo READ/WRITE. Lo normal son transacciones administradas (`executeRead`/`executeWrite` con `tx.run`). Auto-commit usa `session.run`. Los caminos de éxito y rechazo cierran sesión.

El resultado se entrega como un resultado completo vía Promise. No se aprecia en este flujo una entrega incremental de filas hacia Redux/UI. Los límites de workers restringen concurrencia, no filas ni tamaño total de resultados.

Al retornar, `cypherResponseMessage` aplica `recursivelyTypeGraphItems`; `setupBoltWorker` ejecuta `addTypesAsField`, construye de nuevo `types.Record` y aplica `applyGraphTypes` a campos y summary. Esto conserva comportamiento de tipos Neo4j que se perdería al transportar objetos sin reconstruirlos.

## 6. Estado y procesamiento de resultados

`src/shared/modules/requests/requestsDuck.ts` mantiene requests indexadas por `requestId`, con `result`, `status`, `type` y timestamp `updated`. Estados relevantes: `pending`, `success`, `error`, `canceling`, `canceled`, `waiting`, `skipped` e `ignored`.

`src/shared/modules/frames/framesDuck.ts` mantiene el contexto del frame, historial de reruns y relaciones padre/hijos. Frame y request son entidades diferentes: el frame referencia la request.

`src/browser/modules/Stream/CypherFrame/CypherFrame.tsx` obtiene request y settings desde Redux. Memoiza `records`, decide vista inicial y arma callbacks de exportación/copia. Usa `helpers.ts` para detectar filas, nodos, planes, errores y warnings.

Vistas relevantes bajo `src/browser/modules/Stream/CypherFrame/`:

- `RelatableView/relatable-view.tsx`: tabla; limita filas visibles con `records.slice(0, maxRows)` y campos array con `maxFieldItems`. Su subárbol `relatable/` usa react-table para paginación, filtros, selección, agrupación y ordenamiento.
- `VisualizationView/`: representación de nodos/relaciones; helpers Bolt extraen elementos del grafo y aplican límites de visualización.
- `CodeView.tsx`, vistas de texto y plan: formatos alternos del mismo resultado y su summary.
- `WarningsView.tsx`: notifications del resultado.
- `ErrorsView/ErrorsView.tsx`: representación de errores.

`src/shared/services/bolt/boltMappings.ts` concentra conversión de tipos, extracción de nodos/relaciones, tablas, planes y estadísticas; `cypherTypesFormatting.ts` concentra reglas de texto para números, enteros, fechas, duraciones y puntos.

**Los límites visuales no equivalen a LIMIT en Cypher.** La exportación toma `request.result.records`, no el subconjunto paginado, filtrado, ordenado o truncado de la tabla. Si se necesita limitar datos obtenidos de la base, debe hacerse en la query o en otro nivel del transporte.

## 7. Manejo de errores y cancelación

### Errores de ejecución

En el worker, se conservan `code`, `message`, `gqlStatus`, `gqlStatusDescription` y `cause`. `boltWorkerMessages.ts` aplana recursivamente causas de errores Cypher. `boltConnectionErrors.ts` identifica códigos de conexión para distinguir `BOLT_CONNECTION_ERROR_MESSAGE` de `CYPHER_ERROR_MESSAGE`.

`setupBoltWorker` libera el trabajo y rechaza la Promise. En errores de conexión invoca el callback `onLostConnection` recibido; por defecto ese callback es vacío. No conviene asumir que toda query dispara automáticamente el mismo manejo global de desconexión.

El handler Cypher publica errores de requests todavía pendientes. `CypherFrame` selecciona `ErrorsView`; `errorUtils.ts` formatea error tradicional o GQL según settings, versión y campos presentes. `ErrorsView` presenta causas anidadas con profundidad máxima 10 y ayuda contextual para parámetros faltantes, procedimientos desconocidos, acceso a DB y transacciones implícitas. Otros helpers: `src/shared/services/cypherErrorsHelper.ts` y `src/shared/services/exceptions.ts`.

Los fallos generales de preparación de comandos se muestran mediante `showErrorMessage`; las Promises de ejecución individual se consumen en el epic para evitar propagar rechazo fuera del flujo. Esto es distinto de los errores de query, que ya quedaron almacenados en la request.

### Cancelación

1. Stop/rerun despacha `cancel(requestId)`, estado `canceling` y resultado undefined.
2. `cancelRequestEpic` llama `bolt.cancelTransaction`.
3. Si hay worker asignado, se envía CANCEL y se registra `onFinish`.
4. En `transactions.ts`, el registro de queries permite cerrar la sesión.
5. El worker emite POST_CANCEL; el pool finaliza trabajo y el callback permite publicar `canceled`.

No se trata de una cancelación transaccional de todo un script. Tampoco debe asumirse que cerrar la sesión garantiza un estado de servidor determinado sin verificar el comportamiento del driver.

## 8. Exportación CSV

Responsable: callback `exportCSV` de `CypherFrame.tsx`.

```text
request.result.records
  → encabezados: keys del primer record
  → recordToStringArray(record, true)
  → stringifyResultArray(csvFormat, [encabezados, ...filas])
  → CSVSerializer(encabezados).appendRows(filas)
  → csv.output()
  → Blob UTF-8
  → saveAs(blob, 'export.csv')
```

`recordToStringArray` en `helpers.ts` recorre valores y representa arrays, propiedades, mapas, nodos, relaciones y paths. No es el mismo mapeo que JSON: CSV contiene representaciones textuales, incluyendo notación de entidades Cypher.

`csvFormat` mantiene strings, convierte Neo4j Integer con `toString`, representa números JS enteros con `.0`, puntos como `point({...})` y temporales como texto.

`src/shared/services/serializer.ts` implementa CSVSerializer: delimitador coma, newline LF, duplicación de comillas y quoting cuando hay comillas/comas/saltos LF. String vacío se emite como `""`. Verifica que cada fila tenga el mismo número de columnas y puede lanzar `Column number mismatch`.

La exportación se habilita cuando existen records y la vista actual es texto, tabla, código o visualización. No solicita otra query a la base.

## 9. Exportación JSON

Responsable: callback `exportJSON` de `CypherFrame.tsx`.

```text
request.result.records
  → records.map(recordToJSONMapper)
  → stringifyMod(exportData, stringModifier, true)
  → Blob application/json UTF-8
  → saveAs(blob, 'records.json')
```

`recordToJSONMapper` usa `record.keys` y `record.get(key)` para crear un objeto por fila. `mapNeo4jValuesToPlainValues` recorre arrays y objetos, convierte temporales a string y añade `elementType` a nodos/relaciones. Mantiene Neo4j Integer para que el serializador conserve el valor decimal sin convertirlo prematuramente a Number.

`stringifyMod`, en `src/shared/services/utils.ts`, es un serializador personalizado: permite que `stringModifier` entregue representaciones sin imponer quoting de JSON.stringify. Emite enteros Neo4j como tokens numéricos y formatos especiales de puntos/números.

**El archivo no debe suponerse un round-trip universal de tipos Neo4j ni JSON estricto para todos los valores.** El formatter de Point puede emitir `point({...})` y los no finitos `Infinity`/`NaN`, que no son tokens JSON válidos. Además, aunque el texto conserva dígitos de Integer, un consumidor que use JSON.parse con Number puede perder precisión en enteros grandes. Validar estos casos con las pruebas existentes antes de sustituir el serializador.

No se exporta el QueryResult completo: `records.json` contiene filas, sin summary, estadísticas ni notifications. En vista PLAN, la opción JSON es otro flujo: `bolt.extractPlan` + `planToJsonString` de `src/shared/services/bolt/planSerializer.ts`, archivo `query-plan.json`.

## 10. Descarga y copia

`src/browser/modules/Frame/ExportButton.tsx` sólo presenta el menú e invoca callbacks. El procesamiento pertenece al componente de resultados. `FrameEditor` recibe los items y los pasa al botón.

`src/shared/services/exporting/fileSaver.ts` reexporta la implementación modular de `fileSaver/`:

- `saveAs.ts`: valida Blob/nombre; usa File System Access si está disponible y fallback de Object URL ante error, sin fallback ante cancelación del usuario.
- `saveStrategies.ts`: mecanismos concretos de guardado.
- `validation.ts`, `types.ts`, `helpers.ts`, `mimeRegistry.ts`: contratos, validación y soporte.

`saveAs` devuelve `SaveResult` con estado; los callbacks CSV/JSON lo esperan pero no inspeccionan el resultado. `ExportButton` no envuelve las descargas async en un manejo explícito de error.

Copy CSV/JSON reutiliza una lógica equivalente de serialización y usa clipboard. Está limitado a **50,000 records**; exportación a archivo no tiene ese límite en estos callbacks. El menú de copia muestra confirmación temporal en éxito y silencia errores en `handleCopy`.

## 11. Dependencias y motores involucrados

Versiones declaradas en `package.json` (rangos, no necesariamente versiones instaladas):

| Dependencia | Versión declarada | Papel |
| --- | --- | --- |
| `monaco-editor` | `^0.56.0` | Editor, modelos, markers, acciones y completions |
| `@neo4j-cypher/editor-support` | `^1.0.2` | Parser y soporte de lenguaje/completions |
| `@neo4j-cypher/antlr4` | `^1.0.0` | Infraestructura de parsing/tokenización |
| `@neo4j-cypher/extract-statements` | `^1.0.2` | Separación de sentencias |
| `neo4j-driver`, `neo4j-driver-core` | `^6.2.0` | Bolt, sesiones, transacciones, records y tipos |
| `react`, `react-dom` | `^19.2.8` | Componentes y ciclo de vida |
| `redux` / `react-redux` | `^4.2.1` / `8.1.3` | Estado y conexiones de componentes |
| `redux-observable` / `rxjs` | `^2.0.0` / `^7.8.2` | Epics y coordinación async |
| `suber` / `react-suber` | `^5.0.1` / `1.0.4` | Bus y canales de respuesta de consultas auxiliares |
| `react-table` | `^7.8.0` | Procesamiento/presentación tabular |
| `uuid` | `13.0.0` | Identificadores de frames, requests y jobs |
| `@juggle/resize-observer`, `styled-components` | `3.4.0`, `^5.3.11` | Tamaño y presentación del editor |

Web Workers, Blob, Object URL, File System Access y Clipboard son APIs del navegador. CSVSerializer y stringifyMod son implementaciones locales, no librerías externas de exportación. La visualización del grafo tiene dependencias D3; no intervienen en el envío de la query ni en CSV/JSON.

## 12. Puntos para investigar antes de delegar optimizaciones

Estos puntos no son tareas implementadas ni defectos reproducidos. Son entradas concretas para una siguiente investigación:

1. **Contrato de errores de hints:** `cypherRequestEpic` devuelve `{ success: false, error }`, pero ambos padres rechazan `response.result`. Hay una discrepancia observable que pierde el error original. También omiten `useDb` en el payload de hints aunque CypherEditor reciba ese prop; revisar especialmente frames ligados a otra DB.
2. **Respuestas EXPLAIN antiguas:** se comprueba que el componente siga montado, pero en el callback no se compara versión/contenido del modelo que originó la query. Validar si una respuesta tardía coloca warnings sobre texto nuevo.
3. **Amplificación de consultas auxiliares:** cada actualización debounced puede enviar EXPLAIN por sentencia. No se observa cancelación/coalescing de EXPLAIN anteriores; comparten pool con las ejecuciones de usuario.
4. **Cancelación de trabajos en cola:** `bolt.cancelTransaction` busca worker asignado y, si no lo encuentra, recurre al registro de transacciones del contexto principal. No elimina explícitamente un job aún en cola; si no hay registro tampoco se invoca callback. Validar posible request en `canceling` que luego se ejecuta.
5. **Carrera éxito/cancelación:** el catch del handler comprueba estado pending, pero el then de éxito lo actualiza incondicionalmente. Validar respuestas que llegan después de Stop.
6. **Promise al cancelar:** POST_CANCEL finaliza trabajo pero no resuelve/rechaza directamente la Promise de `setupBoltWorker`. Revisar asentamiento, respuestas tardías y reutilización del worker conjuntamente.
7. **Errores técnicos del worker:** revisar falta de rutas explícitas de `worker.onerror`/`messageerror`, timeouts de ejecución y recuperación de pool antes de prometer resiliencia.
8. **Costo de resultados grandes:** driver entrega resultado completo, transporte copia/tipa recursivamente, reconstrucción ocurre en hilo principal y Redux retiene records. Los límites visuales no eliminan esos costos.
9. **Exportación en memoria:** callbacks async realizan maps/serialización síncronos antes de esperar saveAs; crean arrays, strings y Blob completos. Medir bloqueo del hilo principal y pico de memoria antes de proponer streaming/workers.
10. **Contrato de serialización:** validar JSON estricto, precisión de enteros, Point, temporales, NaN/Infinity, strings con controles, mapas y paths. CSV y JSON tienen semánticas diferentes que no deben unificarse sin casos de compatibilidad.
11. **Errores de exportación:** falta feedback para SaveResult error/cancelled y rechazos de callbacks. Copia silencia errores. Revisar UX y contratos antes de cambiar el menú.
12. **Rerun inmediato:** probar botón frente a atajo con texto modificado dentro de los últimos 300 ms, y cambio de DB entre ejecución inicial y rerun.

## 13. Pruebas y lectura recomendada para el siguiente agente

No fueron ejecutadas en esta exploración. Cobertura existente relevante:

- `src/neo4j-arc/cypher-language-support/cypher-editor/CypherEditor.test.tsx`
- `.../editorSupport.test.ts`, `editorSchemaConverter.test.ts`, `editorHeight.test.ts`
- `src/shared/modules/editor/editorDuck.test.ts`
- `src/shared/modules/commands/cypher.test.ts`, `commandsDuck.test.ts`, `multiCommands.test.ts`, `use-db-ww.test.ts`
- `src/shared/services/utils.test.ts`, `commandUtils.test.ts`
- `src/shared/services/bolt/boltMappings.test.ts`, `applyGraphTypes.test.ts`, `boltConnection.test.ts`, `boltHelpers.test.ts`, `cypherTypesFormatting.test.ts`, `planSerializer.test.ts`
- `src/browser/modules/Stream/CypherFrame/CypherFrame.test.tsx`, `helpers.test.ts`
- `src/browser/modules/Stream/CypherFrame/ErrorsView/ErrorsView.test.tsx`
- `src/browser/modules/Stream/CypherFrame/RelatableView/relatable-view.test.tsx`
- `src/shared/services/serializer.test.ts`
- `e2e_tests/integration/data-export.spec.ts`
- Documentación funcional: `docs/modules/ROOT/pages/operations/export-results.adoc`

Orden recomendado de lectura: MainEditor/FrameEditor → CypherEditor/editorSupport → commandsDuck/commandInterpreterHelper → helpers/cypher → bolt/WorkPool/worker/transactions → requestsDuck/framesDuck → CypherFrame/helpers → serializer/utils/fileSaver.

Para delegar una mejora, definir primero un objetivo medible y casos de compatibilidad. Separar edición/hints, ejecución/cancelación, procesamiento visual y serialización/descarga permite mantener cambios acotados, aunque compartan el mismo flujo.
