# Estado actual de Onenie Control

Fecha: 21 de noviembre de 2026. Este documento complementa los informes de Etapa 0 fechados el 20 de noviembre; sus resultados describen el estado de aquel momento. Para el estado operativo más reciente, usar esta página.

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
- La cola es durable, pero **todavía no hay un worker que suba esos cambios a OneDrive**. Tampoco están implementadas la importación de CFDI, la búsqueda ni la gestión de pagos; corresponden a etapas posteriores.

## Validación y pendientes

- `npm run typecheck` y `npx expo export --platform android`: correctos con la navegación y SQLite actuales.
- En el Motorola Edge 70, una apertura en frío desde el development client mostró el splash y avanzó al inicio; después se abrió Cierre y cargaron los cuatro checks predeterminados de noviembre de 2026.
- La primera prueba en Cierre detectó una columna incorrecta en la consulta de creación de checks (`definition_id` en vez de `check_definitions.id`). Se corrigió sin borrar ni reiniciar la base; los cuatro checks siguieron disponibles después de cerrar y volver a abrir la app.
- La prueba física usó el development client conectado a Metro por USB. No se generó ni instaló un APK nuevo para esta corrección; la versión nativa previamente instalada puede diferir de la versión `0.2.0` declarada en la configuración del proyecto.
- La autenticación Entra y la prueba de archivo sintético siguen pendientes de una interacción del propietario; no se intentará introducir credenciales ni resolver MFA en su nombre.
- Seis vulnerabilidades reportadas por `npm audit` siguen pendientes de una remediación compatible con SDK 57; no se aplicaron overrides ni cambios forzados.
- No se incluyeron facturas, XML, PDF ni otros documentos empresariales. `.env.local`, `android/`, `.expo/`, `dist/` y `node_modules/` continúan excluidos de Git.

## Alcance siguiente

Terminar en el teléfono el login de Onenie y la prueba Graph sintética. Después continuar Etapa 1 con la verificación de SQLite en el dispositivo y completar los criterios de la fundación local. No avanzar automáticamente a Etapa 2.
