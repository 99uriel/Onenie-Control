# Etapa 0 — decisiones y resultados

## Plataforma y versiones

- Android, Expo SDK `57.0.33`, React Native `0.86.3`, React `19.2.3`, TypeScript `6.0.3`, Expo Router `57.0.31`, NativeWind `4.2.7` + Tailwind CSS 3.
- Versiones nativas alineadas con `expo install --fix`; Expo informa `Dependencies are up to date`.
- Montserrat se empaqueta localmente con `@expo-google-fonts/montserrat`; la ejecución no depende de Google Fonts en red.
- Expo Router usa `src/app/`; cuatro pestañas, Configuración y Ficha de detalle.
- Las rutas Inicio, Facturas, Importar y Cierre reflejan la estructura y los tokens de las referencias aprobadas; los estados iniciales son vacíos y no incluyen cifras ni datos fiscales de muestra. Los controles de segmentación/filtros/checks son solo de presentación o estado temporal, sin persistencia ni lógica de negocio.

## Evidencia previa de OneDrive empresarial

El usuario informa que el 19 de noviembre de 2026 probó en Graph Explorer, con su cuenta empresarial: `GET /me` correcto; `GET /me/drive?$select=id,name,driveType,webUrl,quota` correcto; driveType `business`, cuota 1 TiB, uso aproximado 3.52 GiB y disponible 1020.5 GiB; lectura de `/me/drive/root/children` HTTP 200 y creación de `ONENIE_TEST` HTTP 201. Esta es evidencia previa de la cuenta/Graph, no una prueba de Onenie. No reutilizar Client ID ni tokens de Graph Explorer ni repetir esas operaciones salvo razón técnica concreta.

## Autenticación y Graph de Onenie

- Entra ID de Onenie requiere registro propio y consentimiento/políticas de TI. Faltan Tenant ID/dominio, Application (client) ID público, autorización de `Files.ReadWrite` delegado y aprobación de consentimiento.
- El proyecto prepara un flujo de prueba OAuth Authorization Code + PKCE mediante Expo AuthSession y redirect URI `oneniecontrol://auth`. La selección frente a MSAL Android queda pendiente de probar ambos requisitos funcionales/políticas con TI; no se elige por facilidad. El candidato AuthSession no se considera todavía decisión de producción.
- Client ID es configuración pública; no se admite client secret. Access token permanece en memoria y no se persiste; no pedir `offline_access`.
- Permisos previstos: `User.Read` para `/me`, `Files.ReadWrite` delegado para OneDrive del usuario. Confirmar mínimo efectivo con TI.
- `src/features/graph/syntheticSmoke.ts` deja preparado el flujo: `/me`, `/me/drive`/cuota, localizar o crear `ONENIE CONTROL/_connectivity-test/`, subir un TXT sintético, descargarlo y comparar longitud, bytes exactos y SHA-256 sobre bytes. Conserva carpeta y archivo; no hay limpieza automática. La llamada a `/me` usa `User.Read`; lectura/escritura en OneDrive usa `Files.ReadWrite` delegado.
- El flujo no se ha ejecutado: faltan registro propio y consentimiento. El Android development build tampoco se ha probado en dispositivo.

## Validaciones ejecutadas

- `tsc --noEmit`: correcto (incluida la versión actual del smoke test con hash de bytes).
- `expo install --check`: correcto después de alinear los módulos con SDK 57. En una repetición final, el proceso no pudo consultar el registro de paquetes por restricción de red (`EACCES`), sin alterar dependencias.
- `expo-doctor`: 21/21 comprobaciones correctas en la validación anterior a los últimos cambios locales del smoke test. Una repetición intentada al cierre también fue bloqueada al descargar el ejecutable temporal desde npm por `EACCES`.
- `expo export --platform android`: bundling correcto (1756 módulos), produce bundle Android; repetido después del cambio de verificación SHA-256.
- No se encontró `adb` en el entorno; no se pudo ejecutar/build-in situ en Motorola Edge 70.
- El splash porta los trazos y tiempos definidos en `docs/07-DISENO_UI.md`, con Montserrat empaquetada y mismo fondo nativo. Su apariencia y secuencia aún requieren comprobación visual/temporal en Android físico.
- `npm audit --omit=dev` (20 nov 2026): seis paquetes afectados en tres advisories subyacentes; tres nodos altos y tres moderados. El detalle de rutas, exposición, remediación propuesta y validación final está en [`REVISION_FINAL_ETAPA_0.md`](./REVISION_FINAL_ETAPA_0.md). No se hizo una actualización mayor ni se forzó un override.

## Alcance y seguridad

- No se implementa SQLite ni lógica contable: continúan para Etapa 1+.
- Las pruebas Graph, cuando TI habilite la app, deben usar solamente datos sintéticos en la ruta indicada y no borrar artefactos automáticamente.
- No se copiaron muestras fiscales al proyecto. El handoff de Descargas conserva XML/PDF locales y no se modificó ni se subió. El `.gitignore` de este proyecto excluye XML, PDF, Excel (incluido XLSM), CSV, Word, bases de datos, secretos y `data/samples/`.
- No se han creado commits ni subido archivos.
