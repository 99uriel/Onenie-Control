# Estado actual de Onenie Control

Fecha: 22 de noviembre de 2026. Este documento complementa los informes de Etapa 0 fechados el 20 de noviembre; sus resultados describen el estado de aquel momento. Para el estado operativo más reciente, usar esta página.

Actualización de interfaz: 23 de noviembre de 2026.

## Entra ID y OneDrive

- El usuario confirma que configuró los permisos delegados de Microsoft Graph en el registro Entra de Onenie.
- Tenant ID y Client ID están configurados en el archivo local `.env.local`. El archivo está excluido de Git y sus valores no se guardan en documentación.
- La pantalla Configuración solicita `User.Read` y `Files.ReadWrite` con Authorization Code + PKCE. Presenta la URI de redirección que genera la instalación actual.
- El token se mantiene en memoria y no se guarda en SQLite ni en el APK como valor permanente. No se usa client secret.
- **Onenie aún no ha completado una sesión con Entra ni una operación propia de Graph.** Los resultados anteriores de Graph Explorer corresponden a otra aplicación y no prueban la conexión de Onenie.
- Para cerrar la prueba de Etapa 0 falta completar el inicio de sesión interactivo, validar `/me` y `/me/drive`, y ejecutar la subida, descarga y verificación SHA-256 del TXT sintético bajo `ONENIE CONTROL/_connectivity-test/`. La carpeta y los archivos no se eliminan automáticamente.

## Versión 0.2.0 — Etapa 1 en curso

- Se agregó `expo-sqlite@~57.0.5`, compatible con Expo SDK 57.
- `SQLiteProvider` abre `onenie-control.db` y aplica migraciones versionadas. La base activa WAL y claves foráneas.
- La migración inicial prepara entidades de proveedores, proyectos, periodos, facturas, seguimiento, conceptos, archivos/documentos, eventos, checks, clasificación, pagos, asignaciones, evidencias, importaciones, cierres, manifiestos y `sync_queue`.
- Los pagos confirmados se resumen desde las asignaciones; los cambios de negocio no dependen de una red.
- El checklist mensual de Cierre ya se persiste localmente. Los cuatro checks aprobados se repiten por periodo; se pueden agregar checks, marcar pendientes y cerrar solo cuando los obligatorios están completos.
- Cada cambio del checklist, su evento y la fila de `sync_queue` se escriben en una sola transacción. Los elementos permanecen `PENDIENTE` hasta que la sincronización se implemente.
- La cola es durable y la importación Excel funciona en local. El respaldo automático a OneDrive sigue pendiente. La implementación actual de la interfaz se describe en «Pagos locales desde la ficha».
- La importación local admite CFDI 4.0 de ingreso y libros de control mensual `.xls` (Excel binario) o `.xlsx`. Valida XML y campos mínimos, conserva la fecha fiscal textual, registra proveedor/factura/seguimiento/conceptos/documento/evento y operaciones de `sync_queue` dentro de una transacción SQLite por lote, evita UUID y contenido duplicados, calcula SHA-256 y verifica la copia local. Para Excel usa A (UUID), B (RFC), C (nombre), G (emisión), H (certificación opcional), I (total), J (tipo), K (estatus) y L (cancelación opcional); omite P y E, detecta duplicados y cruza por UUID con facturas ya importadas desde XML. Procesa la primera hoja visible. La aceptación de `.xls` corresponde a la revisión del importador mensual descrita al final.
- El Excel se lee en memoria y no se conserva como documento. Como el mapeo no incluye moneda, las facturas que nacen del Excel se registran provisionalmente en MXN hasta que el XML asociado aporte la moneda fiscal. Un UUID ya existente no crea una obligación duplicada; si sus datos contables no coinciden, se conserva el dato fiscal existente y se registra una incidencia revisable.
- El Excel aporta el estatus `0` como señal de cancelación y fecha opcional, no como verificación del SAT. Los CFDI con `FormaPago="01"` (efectivo) se clasifican en `caja_chica`, fuera de la responsabilidad de Cuentas por Pagar; esa clasificación no equivale a registrar un pago confirmado.
- Los XML importados se guardan dentro del directorio privado de documentos de Onenie en el almacenamiento interno de Android (no en Descargas, la galería ni MediaStore). El archivo elegido por el usuario no se modifica ni se elimina. Los documentos quedan con `backup_status = PENDIENTE`; esta funcionalidad no los sube a OneDrive.
- Para respetar la retención acordada, la importación local de XML solo admite archivos cuyo periodo fiscal sea el mes actual o el siguiente. Los históricos quedan como errores revisables y no se copian a la carpeta privada; requerirán consulta desde OneDrive cuando se reactive esa integración. La importación del Excel no conserva copias del libro ni cambia la retención de XML.
- La aplicación lista las facturas guardadas localmente, busca por emisor/RFC/UUID/folio/concepto, aplica los filtros existentes y ofrece una ficha offline básica.
- La barra inferior quedó ordenada como Inicio, Importar, Facturas, Inventario y Cierre. En la variante normal, Inventario indica “Disponible muy pronto” porque no existe en este checkout una fuente real de órdenes/VIN. La variante aislada de pruebas puede mostrar jornadas y vehículos ficticios; no usa datos de facturas ni pagos.
- Facturas incluye el filtro SQL “Sin OC”: incluye estados de OC `PENDING` (sin definir) y `MISSING`; excluye `FOUND`, `NOT_REQUIRED`, canceladas y responsables marcados como Caja chica. Los CFDI tipo P/E no forman parte de las facturas importables. Los chips tienen objetivo táctil mínimo de 44 dp.
- La responsabilidad ahora se representa mediante el catálogo SQLite `responsibles` (persona o área), vinculado con facturas y reglas RFC→responsable. Uriel tiene `is_mine = 1`; los demás responsables asignados se muestran en Otras áreas; `responsible_id IS NULL` significa Por clasificar. Se pueden cargar reglas desde un CSV seleccionado en el teléfono; el archivo solo se lee desde una copia temporal y el patrón `*.csv` ya está excluido de Git. Las reglas y cambios de asignación se guardan de forma transaccional con eventos y cola de respaldo.
- En la migración desde esquema 1, las asignaciones históricas `cuentas_por_pagar` pasan a “Cuentas por pagar — responsable por confirmar”, nunca automáticamente a Uriel. `contadora` y `auxiliar_contable` se conservan como entradas históricas separadas para no asumir que equivalen a Lorena. `por_clasificar` pasa a responsable nulo. La antigua columna queda renombrada como `legacy_responsible_code` y ya no dirige los filtros.
- El cierre mensual pide confirmación; al reabrir, solicita confirmación y registra `PERIOD_REOPENED` en `invoice_events` y `sync_queue` dentro de la transacción SQLite. Las reaperturas conservan el checklist. El cierre exige todos los checks activos completos.
- Se añadieron cinco XML completamente sintéticos en `tests/synthetic-cfdi/`, permitidos explícitamente por `.gitignore`; no son CFDI válidos ni representan operaciones reales. Incluyen tres ingresos de noviembre, un egreso excluible, un ingreso histórico de octubre y un ingreso en efectivo clasificable como `caja_chica`. El Excel sintético cubre UUID duplicado, ingresos, P, E, cancelación y un periodo futuro.
- El contenido común de las pantallas se separó 12 dp adicionales del borde superior del área segura para mejorar la distancia visual respecto de la barra de estado del teléfono.

## Validación y pendientes

- `npm run typecheck`, ESLint para los archivos de importación/listado/ficha y `npx expo export --platform android`: correctos para la importación local y pantallas conectadas a SQLite. La lectura del Excel incluye límites de tamaño/expansión ZIP, rechaza ZIP cifrado/ZIP64 y valida XML de cada sección antes de procesarlo.
- El parser se verificó con los CFDI sintéticos: leyó UUID, periodo e importes, rechazó el XML con tipo E y una cadena XML malformada; la política de retención rechaza el periodo histórico dentro del repositorio de importación. El parser Excel se verificó con el XLSX sintético: reconoció ingresos únicos, duplicado, P y E omitidos; la reimportación posterior en el Motorola sintético encontró cuatro coincidencias y una fila duplicada sin crear facturas nuevas.
- `expo install --check`: dependencias compatibles. `expo-file-system@~57.0.7` se instaló para persistencia privada y `fast-xml-parser@5.12.1` para parseo local; el audit de producción continúa mostrando seis avisos previos (`decode-uri-component`/`query-string` y `minimatch`), sin alertas adicionales atribuibles a estos paquetes.
- En el Motorola Edge 70 se instaló el APK Release `0.2.0`, con el bundle JavaScript incluido. La pantalla Inicio abrió mientras Metro estaba detenido; la actividad `MainActivity` quedó en primer plano. Se eligió “No enviar” en Play Protect para no enviar el APK a Google.
- La primera prueba en Cierre detectó una columna incorrecta en la consulta de creación de checks (`definition_id` en vez de `check_definitions.id`). Se corrigió sin borrar ni reiniciar la base; los cuatro checks siguieron disponibles después de cerrar y volver a abrir la app.
- En el paquete sintético se probó la reimportación de Excel y XML en la interfaz del teléfono. El XML repetido produjo un duplicado y cero altas. La primera compilación Release falló con `ninja: manifest 'build.ninja' still dirty after 100 tries`; una ruta `subst` no acortó la ruta que CMake canonicaliza. Se completó una compilación local en `C:\oc-onenie-build` con dependencias copiadas y `arm64-v8a`, que evitó ese bucle. El APK temporal se instaló con ADB sobre la app existente, conservando sus datos.
- La autenticación Entra y la prueba de archivo sintético siguen pendientes de una interacción del propietario; no se intentará introducir credenciales ni resolver MFA en su nombre.
- Seis vulnerabilidades reportadas por `npm audit` siguen pendientes de una remediación compatible con SDK 57; no se aplicaron overrides ni cambios forzados.
- No se incluyeron facturas ni documentos empresariales; solo los cinco XML sintéticos descritos arriba. `.env.local`, `android/`, `.expo/`, `dist/` y `node_modules/` continúan excluidos de Git.

## Alcance siguiente

Continuar las verificaciones físicas en el paquete sintético. Login Entra/Graph sigue pendiente de validación y la sincronización de OneDrive permanece pausada.

## Validación adicional — 23 de noviembre de 2026

- Migraciones sintéticas: la ruta de esquema 1→4 conserva la asignación de responsables; la ruta 2→4 valida snapshots de inventario sellados, las cuatro salidas de conciliación, duplicados sin eventos/cola adicionales, cierre de jornada y reasignación manual transaccional. También se probó la migración directa 3→4. Estas pruebas usan bases aisladas y no ejecutan migraciones en la base real instalada.
- Inventario sintético Android: se generó una jornada aislada con tres unidades esperadas y el contador inicial mostró 3 faltantes. La app de prueba se instala con el identificador `com.onenie.control.synthetic`, separado de `com.onenie.control`.
- Cámara Android: el development build sintético regenerado desde una configuración limpia incluyó `expo-camera`; Android presentó el permiso y, al conceder “Mientras la app está en uso”, la vista previa abrió en el Motorola Edge 70. `appops` reportó `CAMERA: allow; foreground`. Al cerrar el escáner, regresó a la jornada. No se guardaron imágenes en el inventario ni se escaneó información real; la captura temporal de comprobación visual se eliminó.
- En la prueba del 23 se verificaron el permiso y la vista previa. La prueba óptica se completó el 24 en la APK autónoma.
- Recuperación de builds: un primer `expo run:android` con configuración sintética pero proyecto nativo normal instaló brevemente una compilación Debug bajo `com.onenie.control`, reemplazando la APK piloto; se restauró inmediatamente la APK Release 0.2.0 con `adb install -r`. El hash del APK instalado se comprobó contra el artefacto previo y el `firstInstallTime` se conservó. Un intento posterior falló por artefactos nativos obsoletos; la regeneración limpia corrigió el identificador y el siguiente build instaló correctamente como `com.onenie.control.synthetic`. No se borraron datos de la app normal.
- Validaciones de código: `npm run lint`, `npm run typecheck`, `npx expo install --check` y los dos scripts de migración sintética terminaron correctamente en la revisión actual. La compilación de desarrollo Android terminó correctamente. La revisión de dependencias actualizada figura abajo.
- En esa revisión el checkout todavía carecía de remoto. El repositorio privado de Onenie es `99Rocektking/Onenie-Control`.
- Falta la fuente real de órdenes/VIN. La autenticación propia de Entra y las operaciones Graph de Onenie (incluida subida/descarga/hash) siguen pendientes de validación desde Android. OneDrive continúa pausado. La app normal instalada conserva la APK Release 0.2.0.

### Correcciones de Inicio e Inventario

- Inicio consulta los periodos al abrirse y al regresar desde Importar. Distingue la carga de un resultado de cero facturas y permite reintentar tras un error. Antes, el contador arrancaba en cero hasta abrir el selector. Las métricas contables pendientes de implementación se muestran como «Sin calcular».
- En Inventario, cambiar de VIN limpia los datos observados de la unidad anterior. El escáner vuelve a comprobar el permiso, avisa de un código inválido, impide guardar dos veces el mismo VIN y descarta lecturas que llegan después de cerrar la cámara o salir de la pantalla.
- El instalador local de pruebas exige el serial del teléfono y el identificador exacto `com.onenie.control.synthetic`. En modo de inspección aceptó la APK sintética real y rechazó la piloto. Las instrucciones están en el README.
- El patrón reproducible está en `tests/synthetic-inventory/vin-001.png`. ZXing en la PC leyó un solo símbolo con el valor `SYNTH000000000001`. En el teléfono, la prueba óptica consiste en abrir Inventario, elegir «Leer QR o código de barras», apuntar a esta imagen en otra pantalla y comprobar que la app propone ese VIN antes del guardado.
- La prueba instrumental en el Motorola ejecutó el decodificador ML Kit de la aplicación sintética sobre ese mismo PNG. El resultado fue `PASS: one QR decoded as SYNTH000000000001` y Android devolvió `RESULT_OK`. La prueba está en `tests/synthetic-inventory/instrumentation/`.
- La copia de la base sintética devolvió `integrity_check = ok` y los conteos octubre/noviembre/diciembre fueron 1/3/1. La sesión de desarrollo del 23 aún mostró cero. La prueba del 24 cerró esta incidencia en la APK autónoma.
- La piloto normal 0.2.0 instalada sigue coincidiendo por SHA-256 con la APK Release anterior. El primer intento de generar la nueva Release sintética en la ruta larga de Windows falló en Ninja. Se preparó una copia corta en D: con el lockfile y la caché local, sin archivos de entorno.

### Motorola Edge 70 · 24 de noviembre de 2026

- Se comprobó que el APK firmado incluye el bundle, el identificador `com.onenie.control.synthetic` y el modo sintético. El mapa de fuentes corresponde al código de Inicio, Inventario y selección de base de este checkout. Se cotejaron las 1,309 entradas del APK con los dos identificadores locales de Entra en ASCII y UTF-16 y se obtuvieron cero coincidencias.
- Se actualizó el paquete sintético mediante `adb install -r`. SHA-256 del APK instalado y del archivo local: `99ecf84cc874d6f14094e8ea8aeb6700073663f7f9edb723c11bcea475c445f8`. El artefacto queda fuera de Git en `dist/qa-android/onenie-sintetica-0.2.0-99ecf84c.apk`.
- En el arranque en frío, con Metro detenido y sin redirección USB de puertos, Inicio mostró tres facturas de noviembre antes de abrir el selector. Tras ir a Importar y volver a Inicio, la cifra fue tres de nuevo. Inventario recuperó la jornada abierta con sus tres unidades esperadas y abrió el escáner.
- Con el QR sintético en la pantalla de la PC y el escáner abierto, la cámara reconoció el VIN. El formulario de confirmación contenía `SYNTH000000000001`. Se pulsó «Confirmar y guardar registro» y la app mostró «Unidad conciliada». Tras cerrar el proceso y volver a abrir la app, Inventario mostraba una unidad conciliada, dos faltantes, cero discrepancias y cero sobrantes.
- Al introducir manualmente el mismo VIN en la misma jornada, el formulario mostró «Este VIN ya está registrado en la jornada» y deshabilitó el botón de guardado. El 24 se verificó QR y el 25 se probaron los otros tres formatos.

### Dependencias de SDK 57

El 23 de noviembre, `npm audit` y `npm audit --omit=dev` informaron seis entradas (tres altas y tres moderadas). Corresponden a tres avisos en dos paquetes. Router y Expo usan el último parche disponible en la serie 57 en esa consulta.

- Router 57.0.31 incluye `query-string@7.1.3`, que admite `decode-uri-component@^0.2.2`. La versión 0.5.1 corrige ambos avisos y cae fuera de ese rango. La navegación principal de Android lee sus parámetros con `searchParams`. El lector genérico incluido en Router sigue siendo motivo para vigilar la actualización. [Aviso alto](https://github.com/advisories/GHSA-qr28-fpjm-wq7f) y [aviso moderado](https://github.com/advisories/GHSA-vcc3-ghjq-m6fr).
- Expo 57.0.33 incluye `@expo/fingerprint@0.20.16` y `minimatch@10.2.6`. El aviso requiere nivel de optimización 2 o superior. Fingerprint usa nivel 1 en la ruta de compilación revisada. La versión corregida 11.0.1 supera el rango admitido. Se conservaron las versiones del lockfile. [Aviso de minimatch](https://github.com/advisories/GHSA-g3hv-75wg-m249).

La revisión posterior de `npm audit --omit=dev` mantuvo seis entradas de paquetes, tres altas y tres moderadas, derivadas de los mismos tres avisos. El registro de npm ya ofrece Router 57.0.32 y Expo 57.0.34 para SDK 57. Router sigue en `query-string@^7.1.3`, cuyo manifiesto pide `decode-uri-component@^0.2.2`. Expo sube a `@expo/fingerprint@^0.20.17`, que sigue pidiendo `minimatch@^10.2.6`. Los dos parches de Expo conservan rangos que excluyen las correcciones requeridas. La revisión conservó las versiones instaladas y el lockfile. [Expo Router en npm](https://www.npmjs.com/package/expo-router?activeTab=versions) · [Expo en npm](https://www.npmjs.com/package/expo?activeTab=versions)

### Importación del reporte mensual acumulado

- En Importar, **Excel mensual del SAT** admite libros Excel binarios y XLSX. Comprueba el contenido y lee la primera hoja visible. Los tipos `I` e `Ingreso` se reconocen como ingreso. Acepta fechas fiscales con un espacio entre fecha y hora y fechas seriales de Excel. Para BIFF se fijó SheetJS Community Edition 0.20.3 en el lockfile. El procesamiento se realiza en el teléfono.
- Cada descarga se concilia por UUID. Se agregan las nuevas facturas y se conservan los pagos, documentos, responsables y avances de las anteriores. Una ausencia en un reporte posterior conserva el registro local. El estatus explícito de cancelación se registra si coinciden los datos de la factura. Una discrepancia en RFC, fecha o importe queda para revisión.
- Repetir el mismo archivo con la misma versión de lector muestra el resumen de la importación anterior, sin generar altas, eventos ni operaciones de respaldo adicionales. Los lotes del lector antiguo pueden reprocesarse una vez para recuperar filas que antes se omitían.
- Las pruebas reproducibles de escritorio son `node tests/synthetic-excel/read-control-workbooks.mjs` y `node tests/synthetic-db/monthly-excel.mjs`. Cubren los dos formatos, repetición y concurrencia, cancelaciones, conflictos, conservación de vínculos y reversión de la transacción si falla la cola.
- El 24 de noviembre se actualizó la variante sintética del Motorola Edge 70 con la APK mensual identificada abajo. Desde Importar, el primer corte `control-mensual-biff8.xls` dio dos altas, una fila duplicada, dos CFDI de otros tipos omitidos y cero filas por revisar. Al volver a seleccionar el mismo archivo, la app mostró «Este archivo ya se había importado. En este intento hubo cero altas y cero cambios».
- El acumulado de prueba conservó las filas del primer corte y añadió dos ingresos: uno con UUID nuevo terminado en `0099` y otro con el UUID de la factura XML ficticia de folio 1001, ya registrada. La app informó una alta, tres UUID existentes y cero filas por revisar. Tras un arranque en frío, Inicio mostró seis facturas de noviembre frente a las tres iniciales. El folio 1001 siguió en Mías con el estado Recibida, su XML guardado, total de $1,160.00 y $0.00 pagado, igual que antes del acumulado.
- Se generó localmente `dist/qa-android/onenie-sintetica-excel-mensual-837c6298.apk` (SHA-256 `837c6298b088217572b6011a02af3f059f13c83ed396953ec644ef27d109c9da`). Se verificaron el paquete sintético, la firma de actualización, el modo de prueba y el bundle que incluye «Excel mensual del SAT». Pasaron lint, TypeScript, las pruebas de migración, lectura y conciliación mensual. La auditoría de dependencias de producción mantuvo seis entradas y no señaló a la nueva dependencia XLS.

### Devolución de facturas y conciliación de OC

- La ficha registra la devolución administrativa con un motivo obligatorio y conserva el evento en SQLite. Facturas muestra «Devuelta» y excluye esas facturas de «Para enviar a pago».
- La ficha admite una OC por factura en MXN. Android 15 o posterior extrae el texto del PDF digital. La ficha propone base, impuestos, retenciones y total cuando reconoce las etiquetas, y permite revisar los valores. El total es obligatorio. La copia original se guarda en el directorio privado y se verifica por SHA-256. El vínculo, los importes revisados y el evento se registran juntos en SQLite.
- La comparación usa centavos. Una diferencia absoluta de $1.00 permite guardar directamente y una de $1.01 requiere confirmación. La base conserva el total fiscal al momento de conciliar y la decisión sobre la diferencia.
- `node tests/synthetic-db/invoice-workflow.mjs` comprueba motivo obligatorio, persistencia local, importes, ambos signos en los límites, moneda y reversión si falla la cola. Un argumento con la ruta de salida genera el PDF ficticio para la prueba física.
- En PC pasaron TypeScript, ESLint, las pruebas sintéticas de SQLite y Excel, la extracción de texto del PDF ficticio en escritorio y la compilación Kotlin del módulo lector para Android.
- La prueba en el Motorola quedó cerrada el 25 de noviembre. Los importes, las decisiones y la persistencia están registrados al final.

### Seguimiento de importación y resguardo

- Importar muestra un semáforo con texto y un historial por lote. Los resultados nuevos se consultan por fila o archivo y abren la ficha cuando hay una factura vinculada. Las incidencias incluyen el siguiente paso de revisión. Los lotes anteriores al esquema 6 conservan sus resúmenes e incidencias registradas.
- La reversión exige motivo y retira de las vistas activas las altas de lotes detallados sin dependencias. Conserva el historial, los UUID, los documentos privados y un evento pendiente en la cola local. Si el lote actualizó una factura anterior o sus altas adquirieron seguimiento, cierre o referencias de otro lote, la operación se bloquea completa. Los UUID de un lote revertido se pueden importar de nuevo.
- La ficha muestra fecha de emisión y total fiscal. «Archivos y resguardo» muestra el estado de la copia local y del respaldo de XML, PDF de factura y PDF de OC. Onenie previsualiza hasta 64 000 caracteres del XML y Android entrega acceso de lectura al visor instalado para los PDF. La asignación manual, su historial y las reglas RFC desde CSV ya estaban disponibles. «Revisar por clasificar» ahora abre directamente la ficha para asignar al responsable.
- La jornada sintética exporta un CSV UTF-8 de autos físicamente capturados, con VIN, resultado, observaciones y hora UTC. La carpeta se selecciona desde Android. En la variante normal, el flujo requiere incorporar una fuente real de órdenes y VIN.
- Pruebas en PC: `node tests/synthetic-db/monthly-excel.mjs` comprueba los resultados XML/Excel, reversión, reimportación y protección de facturas ya vinculadas. `node tests/synthetic-db/inventory-v2-to-v3.mjs` comprueba exportación de capturas y migración del esquema.

### Motorola Edge 70 · 25 de noviembre de 2026

- La cámara de Inventario leyó físicamente Code 39 (`SYNTH000000000002`), Code 128 (`SYNTH000000000003`) y PDF417 (`SYNTH000000000004`). Se verificó cada VIN en el formulario y se guardaron las tres capturas. Una confirmación quedó como discrepancia, otra conciliada y PDF417 como sobrante. La jornada conservó también el QR conciliado del 24. Las muestras ópticas están en `tests/synthetic-inventory/`. Una prueba independiente de ML Kit en el teléfono también devolvió los tres formatos y VIN esperados desde las imágenes.
- En la ficha se devolvió una factura ficticia con el motivo «Corregir concepto ficticio». Desde el selector se leyó el PDF con base de $1,000.00, impuestos de $160.00, retenciones de $10.00 y total de $1,150.00 MXN. La ficha de $1,149.00 guardó una diferencia de $1.00 sin aviso. La de $1,148.99 pidió confirmar $1.01. «Revisar» dejó el formulario abierto y «Confirmar y guardar» registró la decisión. El motivo y las dos OC reaparecieron después de un arranque en frío.
- El lote Excel mixto mostró «Importación con incidencias» con una alta, un duplicado, un CFDI omitido y una fila por revisar. La incidencia abrió la fila 5 y mostró el paso de corrección. El lote se revirtió con motivo, conservó su detalle y dejó de contar su alta en Inicio. Al reimportar el mismo archivo, el total volvió de nueve a diez facturas de noviembre.
- Se abrió `factura-01.xml` desde su ficha en la vista previa interna y el PDF de la OC en un visor Android. La jornada guardó un CSV en una carpeta elegida. El archivo leído en la PC contenía los cuatro VIN capturados, incluido el QR anterior.
- La APK utilizada para la cámara y la exportación fue la sintética `887617e4`. La compilación final incorpora la vista previa interna de XML y conservó la jornada. Está instalada como `com.onenie.control.synthetic` y archivada en `dist/qa-android/onenie-sintetica-puntos-234-0d1167ab.apk`, SHA-256 `0d1167ab7664b495e26c200bad7dc3061bd5681290bcb0f0ba6c73ac39d1ddef`. Se verificaron la firma, el paquete y el bundle autónomo. La APK piloto del teléfono conservó su SHA-256.

### Inventario físico por departamento

- Inventario permite cargar un XLS o XLSX de referencia. Del formato de órdenes toma Modelo, Número de Serie (VIN), Placas y Color1. La jornada identifica Autos nuevos, Seminuevos, HYP o Servicio y conserva la versión de la base elegida al iniciarla. La búsqueda por VIN abarca toda esa base.
- El VIN se puede escanear o escribir. La ficha propone modelo, color y placa para confirmar en el vehículo. Los VIN ausentes se capturan manualmente y llevan «Sin registro en la base» en la observación. Una discrepancia entre órdenes con el mismo VIN deja el campo en blanco para su captura física.
- El Excel incluye una hoja con el nombre del departamento y las columnas MODELO, COLOR, PLACA, VIN y OBSERVACIÓN. Se genera a partir de las unidades confirmadas y se entrega al selector de Android tras pulsar «Compartir o enviar». La conciliación de inventario queda pendiente.
- La muestra facilitada se leyó localmente y devolvió ocho VIN únicos. `node tests/synthetic-db/physical-inventory.mjs` valida lectura XLS/XLSX, departamentos, observaciones, revisión de duplicados y contenido del Excel. La prueba usa datos ficticios y la base de muestra se mantiene fuera del proyecto.
- Pasaron TypeScript, ESLint, las pruebas SQLite y la compilación Release. En el Motorola se abrió la cámara del flujo nuevo y se probó la captura manual de un VIN encontrado y otro ausente en una jornada de Servicio. Ambas capturas reaparecieron tras un arranque en frío. Android abrió el selector con el archivo `Inventario-SERVICIO-2026-11-25.xlsx`. La APK probada es `dist/qa-android/onenie-sintetica-inventario-fisico-aa6f0f38.apk`, SHA-256 `aa6f0f38dcba91241fd41589b613fb51468dba39ff062b0837c93814c2d9edfc`. La variante normal conserva su instalación anterior.
### APK piloto local

- Release compilada sin servicios de compilación remota y sin cargar archivos de entorno. Paquete `com.onenie.control`, versión 0.2.0, código 2, con `arm64-v8a` y `x86_64`. Se verificaron la firma, su coincidencia con la Release anterior archivada (código 1), el proveedor de documentos y el bundle Hermes integrado.
- Artefacto local: `dist/qa-android/onenie-piloto-local-0.2.0-vc2-b60f8f77.apk`. SHA-256: `b60f8f77801ffcce2ee912465cd11850c15489589fe5267ba563edfd7f55b9cb`.
- Pasaron TypeScript, ESLint en código y pruebas, y seis pruebas de escritorio con datos ficticios. Cubren migraciones SQLite, importación mensual XLS/XLSX y su reversión, flujo de factura y OC (incluidos los límites de $1.00 y $1.01), e inventario físico y exportación XLSX.
- En esa primera compilación, el emulador no llegó a arrancar Android. La validación física de la APK que la sustituyó se documenta en «Cierre del piloto local en el Motorola».

### Pagos locales desde la ficha

- La ficha muestra pagado, saldo e historial. Permite marcar la factura como enviada a pago en el seguimiento local, registrar un abono o liquidar el saldo en la moneda de la factura. El registro admite fecha, método, referencia y observaciones.
- La reversión de un pago aplicado por completo a una factura requiere motivo y agrega un movimiento compensatorio. El pago original se conserva. Se usan las tablas existentes de SQLite sin migración de esquema. Facturas incluye el filtro «Pagadas» y actualiza «Esperando pago» según el saldo.
- TypeScript, ESLint y las seis pruebas de escritorio pasaron. También se generó el bundle de producción para Android. La prueba de facturas verifica abono, liquidación, sobrepago por un centavo, fecha inválida, factura cancelada, reversión duplicada y rollback si falla la escritura local.
- La primera APK piloto archivada se compiló antes del flujo de pagos. La validación física de la APK que la sustituyó se documenta a continuación.

### Cierre del piloto local en el Motorola

- Se compiló e instaló la APK normal `dist/qa-android/onenie-local-0.2.0-vc2-3686848c.apk`, versión 0.2.0, código 2. SHA-256 del archivo y del instalado: `3686848c58bdecbbcb16640edd829af7d749002f285271f2828b48ab6f404640`. Se verificó la firma contra la APK que estaba instalada. La actualización por USB conservó la primera fecha de instalación y el registro previo del perfil principal.
- La APK arrancó sin Metro, con Wi-Fi y datos móviles apagados. En un perfil de prueba del mismo Motorola, la factura ficticia importada antes de la actualización reapareció con su XML. El Excel mensual agregó tres facturas y la ficha guardó una OC digital de $1,150.00 con diferencia de $1.00.
- En la misma factura ficticia se registró un abono de $160.00 y una liquidación de $1,000.00. Apareció en «Pagadas». La reversión de la liquidación guardó el motivo, conservó el movimiento original y, tras otro arranque en frío, la factura reapareció en «Esperando pago» con $160.00 pagados.
- La conciliación usa la base fijada al abrir la jornada. Una columna `Departamento` debe asignar cada VIN a Autos Nuevos, Seminuevos, HYP o Servicio. El VIN esperado y observado coincide cuando los campos de referencia informados son iguales. Un esperado sin captura es faltante. Una diferencia de datos en un VIN esperado es discrepancia. Un VIN observado fuera del departamento o ausente de la base es sobrante. Si algún VIN carece de asignación inequívoca, la app conserva la captura física sin calcular faltantes por área.
- En una jornada ficticia de Servicio se verificaron una coincidencia, un faltante, un sobrante y una discrepancia. Android mostró el Excel en el selector de compartir. La hoja física conserva las cinco columnas habituales y la hoja de conciliación separa los resultados. También se abrió un XLS sin departamento y se verificó el aviso para captura física.
- Pasaron TypeScript, ESLint, las seis pruebas de escritorio, las migraciones SQLite al esquema 8 y la compilación Release offline. Quedan abiertos los puntos 3 y 4.

### Inicio con indicadores locales

- Inicio calcula por periodo el total de facturas, el porcentaje con póliza registrada, los pendientes contables, los pendientes de enviar a pago, las liquidadas y las que tienen XML. Los indicadores de pago usan los mismos criterios que los filtros de Facturas. Las facturas devueltas y canceladas se excluyen del avance contable. El avance refleja las pólizas registradas en el seguimiento.
- La APK de Inicio es `dist/qa-android/onenie-inicio-0.2.0-vc3-c09fdb34.apk`, versión 0.2.0, código 3. SHA-256: `c09fdb343cdce9005fe5d160f043ae658b04fb6ae668fc9221c53ace62badddc`. Compilación Release y firma verificadas.
- Pasaron TypeScript, ESLint y las seis pruebas locales. La consulta SQLite se verificó con varios periodos, una póliza registrada, pagos, cambios de seguimiento y dos documentos XML de la misma factura. En un perfil de prueba del Motorola se comprobó el cambio entre un mes con cuatro facturas ficticias y otro con una. Al liquidar una factura ficticia y volver a Inicio, «Pagadas» pasó de 0 a 1. La actualización mantuvo la fecha de primera instalación del perfil principal.

### Accesos desde Inicio

- Las cuatro tarjetas abren los pendientes del mes seleccionado. Los tres accesos a Facturas abarcan todas las áreas y usan el mismo criterio que su contador. «En proceso de pago» muestra facturas enviadas a pago con saldo pendiente. El acceso a Cierre muestra solo tareas sin completar y permite volver a ver la lista completa.
- Los accesos reutilizan la cuadrícula, el tamaño, la tipografía y los colores de las tarjetas anteriores. Cada tarjeta se puede tocar y abre su lista. La consulta del contador de cierre es de solo lectura.
- APK local: `dist/qa-android/onenie-atajos-0.2.0-vc4-55298608.apk`, versión 0.2.0, código 4. SHA-256: `55298608f83fa8f56771e70d6f928b3ed3d967cfbf0df17157be52d52b71552a`. Se verificaron la firma, la compilación Release y la actualización sin desinstalar.
- Pasaron TypeScript, ESLint y las seis pruebas de escritorio. En un perfil aislado del Motorola, los cuatro accesos conservaron diciembre como mes seleccionado. Las tres listas mostraron la factura ficticia esperada. Al completar una tarea, el contador de cierre en Inicio bajó de cuatro a tres. OneDrive y Entra ID continúan pendientes.
- La revisión visual quedó instalada en el Motorola como `dist/qa-android/onenie-diseno-0.2.0-vc5-1a3ff626.apk`, versión 0.2.0, código 5. SHA-256: `1a3ff626a09b61b4e055150a16169cd1b13b9b3c79616f358d99993f15b616ff`. Inicio mostró la factura previa y las cuatro tarjetas en las posiciones y dimensiones del diseño anterior. Pasaron TypeScript, ESLint y la compilación Release.

### Rendimiento local en PC

- Se midió SQLite en memoria con 24 000 facturas ficticias en 24 meses, incluidas 6 000 con pagos confirmados. Se usaron las mismas entradas antes y después. Inicio ahora calcula el detalle del mes seleccionado y los totales pagados se consultan por factura.
- Las medianas en PC bajaron de 156.25 a 16.53 ms en Inicio, de 63.80 a 3.14 ms en Facturas filtradas por mes y saldo, y de 49.09 a 1.00 ms en la ficha. La búsqueda de un proveedor sin coincidencias quedó cerca de 0.5 ms.
- Para un XLSX de 2 500 filas, repetir el mismo archivo bajó de 513.64 a 8.98 ms. Se compara el hash y se consulta el lote anterior antes de leer el libro. Se conserva la comprobación transaccional para nuevas importaciones y se puede reimportar un lote revertido. La primera importación se mantuvo cerca de 2 s.
- Los tiempos son del entorno de escritorio, no del Motorola. Pasaron TypeScript, ESLint y las seis pruebas locales. Los cambios forman parte de la APK de acceso local.

### Acceso local en Android

- La APK normal usa el aviso de autenticación de Android al abrir Onenie y al volver después de 30 segundos o más en segundo plano. Admite la huella o el rostro si el sistema los ofrece, con el PIN, patrón o contraseña del dispositivo como alternativa. Onenie no guarda datos biométricos ni credenciales.
- Se verificaron en un perfil aislado del Motorola la falta de bloqueo de pantalla, la cancelación, el desbloqueo con PIN, el regreso antes de 30 segundos, el bloqueo después de 30 segundos y el bloqueo de una apertura directa de Facturas. Los datos y credenciales del perfil de prueba eran temporales.
- APK instalada sin desinstalar: `dist/qa-android/onenie-biometria-0.2.0-vc6-d2074648.apk`, versión 0.2.0, código 6. SHA-256: `d2074648ac185c46ebbaa346a1965c8e68f1b214c487b13cb87e3022bd00dc79`. Se verificaron la firma, la fecha de primera instalación, TypeScript, ESLint, las seis pruebas de PC y la compilación Release.
- Al regresar al perfil principal, Inicio mostró la factura previa. El método de autenticación usado en ese perfil queda por confirmar.

### Jornada de inventario sin base

- Inventario permite iniciar una jornada sin cargar un Excel. Después de elegir el departamento, Onenie pide confirmar si se quiere empezar sin base. Si ya hay un Excel cargado, también se puede elegir «Iniciar sin base de datos».
- Se conservan la captura manual y por cámara y la exportación física. El Excel sigue usando las cinco columnas habituales y agrega «Sin base de referencia» en Observación. La jornada mantiene el modo con el que se abrió y no calcula faltantes ni sobrantes sin base.
- Se verificó la migración de SQLite del esquema 8 al 9 con una jornada y una captura existentes. Pasaron TypeScript, ESLint y las seis pruebas de escritorio.
- En un perfil aislado del Motorola, cancelar el aviso no creó una jornada. Confirmarlo permitió guardar un VIN ficticio y Android mostró el XLSX de Servicio en su selector para compartir. La APK normal quedó instalada sin desinstalar.
- APK local: `dist/qa-android/onenie-sin-base-0.2.0-vc7-4bd68043.apk`, versión 0.2.0, código 7. SHA-256: `4bd68043e8ac9f64f3ead9791c3b83a2447a8fa142a7c79a7ae303afc8c43dfa`. Compilación Release, firma y fecha de primera instalación verificadas.

