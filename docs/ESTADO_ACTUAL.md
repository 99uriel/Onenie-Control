# Estado actual de Onenie Control

Fecha: 22 de noviembre de 2026. Este documento complementa los informes de Etapa 0 fechados el 20 de noviembre; sus resultados describen el estado de aquel momento. Para el estado operativo más reciente, usar esta página.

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
- La cola es durable, pero **todavía no hay un worker que suba esos cambios a OneDrive**. Tampoco están implementadas la importación Excel ni la gestión de pagos; corresponden a etapas posteriores.
- La importación local admite CFDI 4.0 de ingreso y libros de control `.xlsx`. Valida XML y campos mínimos, conserva la fecha fiscal textual, registra proveedor/factura/seguimiento/conceptos/documento/evento y operaciones de `sync_queue` dentro de una transacción SQLite por lote, evita UUID y contenido duplicados, calcula SHA-256 y verifica la copia local. Para Excel usa A (UUID), B (RFC), C (nombre), G (emisión), H (certificación opcional), I (total), J (tipo), K (estatus) y L (cancelación opcional); omite P y E, detecta duplicados y cruza por UUID con facturas ya importadas desde XML. Solo procesa la primera hoja visible y `.xlsx`; `.xls` no está admitido.
- El Excel se lee en memoria y no se conserva como documento. Como el mapeo no incluye moneda, las facturas que nacen del Excel se registran provisionalmente en MXN hasta que el XML asociado aporte la moneda fiscal. Un UUID ya existente no crea una obligación duplicada; si sus datos contables no coinciden, se conserva el dato fiscal existente y se registra una incidencia revisable.
- El Excel aporta el estatus `0` como señal de cancelación y fecha opcional, no como verificación del SAT. Los CFDI con `FormaPago="01"` (efectivo) se clasifican en `caja_chica`, fuera de la responsabilidad de Cuentas por Pagar; esa clasificación no equivale a registrar un pago confirmado.
- Los XML importados se guardan dentro del directorio privado de documentos de Onenie en el almacenamiento interno de Android (no en Descargas, la galería ni MediaStore). El archivo elegido por el usuario no se modifica ni se elimina. Los documentos quedan con `backup_status = PENDIENTE`; esta funcionalidad no los sube a OneDrive.
- Para respetar la retención acordada, la importación local de XML solo admite archivos cuyo periodo fiscal sea el mes actual o el siguiente. Los históricos quedan como errores revisables y no se copian a la carpeta privada; requerirán consulta desde OneDrive cuando se reactive esa integración. La importación del Excel no conserva copias del libro ni cambia la retención de XML.
- La aplicación lista las facturas guardadas localmente, busca por emisor/RFC/UUID/folio/concepto, aplica los filtros existentes y ofrece una ficha offline básica.
- Se añadieron cinco XML completamente sintéticos en `tests/synthetic-cfdi/`, permitidos explícitamente por `.gitignore`; no son CFDI válidos ni representan operaciones reales. Incluyen tres ingresos de noviembre, un egreso excluible, un ingreso histórico de octubre y un ingreso en efectivo clasificable como `caja_chica`. El Excel sintético cubre UUID duplicado, ingresos, P, E, cancelación y un periodo futuro.
- El contenido común de las pantallas se separó 12 dp adicionales del borde superior del área segura para mejorar la distancia visual respecto de la barra de estado del teléfono.

## Validación y pendientes

- `npm run typecheck`, ESLint para los archivos de importación/listado/ficha y `npx expo export --platform android`: correctos para la importación local y pantallas conectadas a SQLite. La lectura del Excel incluye límites de tamaño/expansión ZIP, rechaza ZIP cifrado/ZIP64 y valida XML de cada sección antes de procesarlo.
- El parser se verificó con los CFDI sintéticos: leyó UUID, periodo e importes, rechazó el XML con tipo E y una cadena XML malformada; la política de retención rechaza el periodo histórico dentro del repositorio de importación. El parser Excel se verificó con el XLSX sintético: reconoció ingresos únicos, duplicado, P y E omitidos; la importación transaccional en dispositivo aún debe validarse con ese archivo.
- `expo install --check`: dependencias compatibles. `expo-file-system@~57.0.7` se instaló para persistencia privada y `fast-xml-parser@5.12.1` para parseo local; el audit de producción continúa mostrando seis avisos previos (`decode-uri-component`/`query-string` y `minimatch`), sin alertas adicionales atribuibles a estos paquetes.
- En el Motorola Edge 70, una apertura en frío desde el development client mostró el splash y avanzó al inicio; después se abrió Cierre y cargaron los cuatro checks predeterminados de noviembre de 2026. Aún falta instalar un development build actualizado que contenga la importación actual.
- La primera prueba en Cierre detectó una columna incorrecta en la consulta de creación de checks (`definition_id` en vez de `check_definitions.id`). Se corrigió sin borrar ni reiniciar la base; los cuatro checks siguieron disponibles después de cerrar y volver a abrir la app.
- La prueba física anterior usó el development client conectado a Metro por USB. El último bundle Android ya se exportó correctamente, pero todavía no se ha confirmado instalación del build actualizado ni prueba física de importación; la versión nativa previamente instalada puede diferir de la versión `0.2.0` declarada en la configuración del proyecto.
- La autenticación Entra y la prueba de archivo sintético siguen pendientes de una interacción del propietario; no se intentará introducir credenciales ni resolver MFA en su nombre.
- Seis vulnerabilidades reportadas por `npm audit` siguen pendientes de una remediación compatible con SDK 57; no se aplicaron overrides ni cambios forzados.
- No se incluyeron facturas ni documentos empresariales; solo los cinco XML sintéticos descritos arriba. `.env.local`, `android/`, `.expo/`, `dist/` y `node_modules/` continúan excluidos de Git.

## Alcance siguiente

Reconstruir e instalar el development build Android que incorpora `expo-file-system` y las dependencias actuales; importar en el dispositivo los XML y el XLSX sintéticos. Confirmar inserción, deduplicación, coincidencia Excel/XML, estado cancelado, exclusión del efectivo de Cuentas por Pagar, error histórico, consulta offline, ausencia de archivos en ubicaciones públicas y conservación privada de XML. Login Entra/Graph sigue pendiente de validación y la sincronización de OneDrive permanece pausada; no avanzar automáticamente a Etapa 2.
