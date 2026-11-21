# Revisión final — Etapa 0

Fecha de revisión: 20 de noviembre de 2026. Esta revisión no inicia Etapa 1 ni confirma el cierre técnico de Etapa 0: la integración propia de Graph y la validación en Android físico siguen pendientes.

## 1. Auditoría de dependencias

Se ejecutó `npm audit --omit=dev --json` contra el registro npm usando el lockfile actual. El resultado son **seis nodos de paquete afectados (3 altos, 3 moderados)**, propagados desde **tres advisories subyacentes**. No son seis CVE distintos.

| Nodo reportado | Severidad npm | Versión instalada y origen | Exposición en Onenie |
|---|---|---|---|
| `decode-uri-component` | Alta (contiene avisos moderado y alto) | 0.2.2 ← `query-string@7.1.3` ← `expo-router@57.0.31` | Puede quedar en el camino de parseo de URL/query de Expo Router. Es la exposición relevante para producción: una entrada de deep link/query especialmente malformada puede consumir CPU y dejar la app sin respuesta. No se ha probado un exploit contra Onenie. |
| `query-string` | Alta, heredada | 7.1.3 ← `expo-router@57.0.31` | Dependencia alcanzable por el parseo de rutas y enlaces de Expo Router. |
| `expo-router` | Alta, heredada | 57.0.31 ← dependencia directa | Es parte de la app y del manejo de navegación; el hallazgo de `decode-uri-component` es el de mayor interés para el APK. |
| `minimatch` | Moderada | 10.2.6 ← `@expo/fingerprint@0.20.16` ← `expo@57.0.33` | Se usa en fingerprint/configuración/build de Expo; no aparece como dependencia directa de las pantallas y no es un módulo que se espere dentro del bundle de la app. El escenario relevante es la herramienta local de build con patrones de archivos, no los datos de facturas procesados por Onenie. |
| `@expo/fingerprint` | Moderada, heredada | 0.20.16 ← `expo@57.0.33` | Herramienta del entorno Expo que propaga `minimatch`; sin exposición de datos fiscales en runtime. |
| `expo` | Moderada, heredada | 57.0.33 ← dependencia directa | npm propaga el aviso por `@expo/fingerprint`; no indica que el código vulnerable se ejecute en las pantallas del APK. |

Los advisories son [GHSA-vcc3-ghjq-m6fr](https://github.com/advisories/GHSA-vcc3-ghjq-m6fr) (DoS por decodificación malformada, parche publicado en 0.5.0), [GHSA-qr28-fpjm-wq7f](https://github.com/advisories/GHSA-qr28-fpjm-wq7f) (DoS cuadrático, parche en 0.5.1) y [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) (amplificación de patrones en minimatch, parche en 11.0.1). La versión actual `decode-uri-component@0.2.2` está dentro de ambos rangos vulnerables; `minimatch@10.2.6` está en el rango moderado.

### Corrección recomendada

- No ejecutar `npm audit fix` a ciegas. El propio resultado ofrece `expo@52.0.49` como arreglo automático para parte del árbol, lo que sería un downgrade incompatible con el SDK 57 y no es una corrección aceptable.
- No forzar `decode-uri-component@0.5.1` con `overrides`: `query-string@7.1.3` declara `^0.2.2`; 0.5.x es un salto de línea mayor y no hay compatibilidad demostrada con el consumidor actual.
- No forzar `minimatch@11` globalmente. Expo mantiene una línea de dependencias de build para SDK 57 y advierte que `@expo/fingerprint` conserva la línea 10 por cambios incompatibles de API. El árbol también resuelve `minimatch@11.0.9` bajo `glob@14.0.6`; un override global podría afectar consumidores que ya están en esa línea.
- Remediación preferida: esperar/usar una publicación de parche compatible del SDK 57 si Expo publica una, y actualizar solo los paquetes Expo dentro de las restricciones de ese SDK. Repetir audit, doctor, instalación, exportación y build físico después del cambio.
- Si el árbol SDK 57 no recibe una reparación compatible y el APK no puede aceptar el riesgo de disponibilidad de los deep links, planear una actualización completa y coordinada a Expo SDK 58 (Expo, Router, React Native y módulos asociados), siguiendo [la guía de migración 57→58](https://docs.expo.dev/router/migrate/sdk-57-to-58/). Es una actualización mayor que requiere autorización y regresión; no se aplicó aquí.
- El finding de minimatch se acepta solo temporalmente para desarrollo local, con paquetes confiables y sin patrones controlados por usuarios externos; se debe reauditar antes de distribuir herramientas de build.

Conclusión: el árbol de build tiene un finding de severidad moderada y exposición de ejecución limitada. La ruta de URL de Expo Router sí presenta un hallazgo alto heredado; no recomendaría publicar la app antes de que una actualización compatible lo resuelva o de que se apruebe formalmente ese riesgo. Para el development build local de Etapa 0, usar únicamente cuenta y contenido sintéticos.

## 2. Revisión técnica y privacidad

- **Estructura:** `src/app/` contiene rutas y navegación; `src/components/` piezas comunes; `src/features/auth/` el contrato de proveedor; `src/features/graph/` cliente y prueba sintética; `src/features/splash/` la animación; `src/theme/` tokens. Es una separación inicial razonable.
- **Puntos por ordenar antes de Etapa 1:** `settings.tsx` todavía coordina UI, OAuth y lanzamiento del smoke test; conviene extraer la implementación AuthSession a `features/auth/` y dejar la pantalla como presentación. `auth/provider.ts` es actualmente solo una interfaz, no un proveedor implementado. Hay archivos vacíos de la plantilla (`App.tsx`, `index.ts`) no usados porque `package.json` entra por `expo-router/entry`.
- **Expo/router:** `app.json` restringe plataformas a Android, configura esquema `oneniecontrol`, package id `com.onenie.control`, Router y splash. `src/app/` coincide con la ubicación efectiva del Router. NativeWind está configurado, pero las pantallas actuales usan estilos `StyleSheet`/inline, no clases NativeWind; el bundle comprueba compatibilidad de compilación, no fidelidad de clases en dispositivo.
- **Configuración de autenticación:** el archivo `.env.example` solo tiene Tenant ID y Client ID vacíos, ambos valores públicos. Los valores `EXPO_PUBLIC_*` se incrustan en el bundle; nunca deben contener secretos. No hay client secret, token, refresh token ni `offline_access` en el código/configuración. El access token se guarda solo en estado React en memoria. “Descartar token local” borra esa copia, pero el navegador Microsoft puede conservar su sesión y el token no se revoca allí.
- **Corrección de flujo aplicada durante esta revisión:** se añadió `WebBrowser.maybeCompleteAuthSession()` según la guía de AuthSession. La respuesta/código todavía requiere prueba en Android development build con el registro de Entra de Onenie.
- **Datos:** no hay XML, PDF, XLS/XLSX, CSV ni bases de datos de muestra en el proyecto; tampoco aparecen UUID/identificadores fiscales en el código. Se reemplazaron dos nombres de personas presentes en la referencia de diseño por “Responsable A/B” en la pantalla nativa. HTML, documentos y muestras del handoff permanecieron intactos y fuera del proyecto.
- **Git:** el proyecto tiene un repositorio Git inicializado sin commits ni remoto configurado. Los archivos están sin commit; no se ejecutó push ni se subió nada. `.gitignore` excluye archivos sensibles comunes y se reforzó con XLSM, CSV y Word. Esta exclusión es una defensa adicional: una ruta marcada con `git add -f` puede saltársela, así que nunca se deben copiar documentos reales al árbol fuente.
- **Persistencia/offline:** Etapa 0 no incorpora SQLite ni la cola de sincronización. El inicio y navegación base no requieren sesión Graph; las llamadas a Graph requieren Internet. La app no gestiona todavía información contable local.

## 3. AuthSession + PKCE frente a MSAL Android

AuthSession + Authorization Code + PKCE se conserva como **candidato de prueba**, no como decisión de producción. Expo documenta AuthSession como flujo OAuth en navegador y el intercambio PKCE sin client secret si el proveedor lo admite ([guía Expo](https://docs.expo.dev/guides/authentication/)). El proyecto usa la URI prevista `oneniecontrol://auth`, Tenant y Client ID configurables, y solicita `User.Read` más `Files.ReadWrite` delegado.

Limitaciones que se deben evaluar:

1. AuthSession abre un flujo basado en navegador; no aporta por sí mismo broker Microsoft, SSO del dispositivo ni la integración broker necesaria para identificación de dispositivo y ciertos controles de Conditional Access/Intune.
2. No hay adquisición silenciosa/renovación de token ni caché persistente. Al destruirse el proceso, Onenie pierde el token; el usuario tendría que autenticarse de nuevo cuando sea necesario.
3. El esquema custom de Android y el redirect URI deben registrarse exactamente y probarse con el package id y firma del development build. El callback puede fallar por configuración/colisión de esquema aunque PKCE proteja el código de autorización.
4. La organización puede exigir cliente aprobado, app broker, dispositivo inscrito/cumpliente, Intune App Protection, MFA o consentimiento de administrador. La política real del tenant decide si AuthSession basta.
5. La implementación actual no gestiona todos los casos de cancelación, errores de consentimiento, `invalid_grant`, throttling ni claims challenge de Conditional Access; antes de producción, deben mapearse a estados de UI seguros y reintento adecuado.

Microsoft documenta las ventajas del broker para SSO, identificación de dispositivo y políticas Conditional Access de Intune ([configuración de broker móvil](https://learn.microsoft.com/en-us/entra/identity-platform/scenario-mobile-app-configuration)). La decisión entre AuthSession y MSAL Android deberá basarse en estos criterios:

- TI registra Onenie como cliente público/móvil, proporciona Tenant ID y Client ID propios, valida el redirect URI de Android y autoriza el permiso delegado mínimo.
- El login AuthSession completa MFA/Conditional Access del tenant en el Edge 70 sin errores de retorno y permite las llamadas Graph autorizadas.
- Si la política exige broker, dispositivo gestionado, SSO organizacional o app protection que AuthSession no satisface, elegir MSAL Android a través de una integración React Native compatible con Expo development build (plugin/código nativo) y repetir pruebas.
- Si ambos funcionan, comparar consentimiento, flujo de cierre, cambio/expiración de cuenta, reautenticación, errores de TI, y si la organización exige revocación/gestión de sesión. Elegir el mínimo que cumple políticas, no el que requiera menos código.
- Confirmar con TI si acepta `Files.ReadWrite` delegado. Microsoft lo define como lectura/creación/actualización/eliminación de archivos del usuario. `Files.ReadWrite.AppFolder` es un permiso limitado pero su variante delegada aparece como preview y no debe asumirse disponible para este escenario empresarial/path personalizado sin confirmación.

No se usará Graph Explorer Client ID ni sus tokens. No se añadirá client secret ni token permanente al APK.

## 4. Requisitos para development build Android físico

El host revisado tiene Node `v26.13.1`, npm `11.20.0`, no encuentra `java` ni `adb`, y no tiene `ANDROID_HOME`/`ANDROID_SDK_ROOT`. La tabla de Expo SDK documenta Node `22.13.x` para SDK 57 ([referencia SDK](https://docs.expo.dev/versions/latest/)); se recomienda usar una versión Node 22 compatible, no el Node 26 actual, para tener un entorno alineado.

Requisitos:

1. Windows: Android Studio, Android SDK Platform 36, SDK Build-Tools, Android SDK Platform-Tools (ADB) y Command-line Tools. Expo documenta esos componentes y el ajuste de `ANDROID_HOME`/PATH en su [configuración Android](https://docs.expo.dev/get-started/set-up-your-environment/?platform=android).
2. Instalar y configurar JDK 17 (`JAVA_HOME` y `java -version`).
3. Instalar `expo-dev-client` en una instalación posterior y comprobar su versión con `npx expo install --check`.
4. En el Motorola Edge 70: habilitar Opciones de desarrollador y Depuración USB; conectar por cable, aceptar la huella RSA y confirmar que `adb devices -l` muestra el dispositivo como `device`. Instalar driver Motorola si Windows no lo detecta.
5. Ejecutar desde la raíz del proyecto:

```powershell
npm ci
npx expo install expo-dev-client
npx expo install --check
npx expo-doctor
npm run typecheck
npx expo run:android
```

`expo run:android` genera el proyecto Android nativo con Prebuild si hace falta, compila e instala el build de desarrollo en el dispositivo conectado. Después, iniciar Metro con `npx expo start --dev-client`. La guía de Expo para dispositivo físico describe estos pasos y ADB ([guía de desarrollo en dispositivo Android](https://docs.expo.dev/get-started/set-up-your-environment/?buildEnv=local&mode=development-build)). Alternativa sin instalar SDK local: crear APK mediante EAS development profile y descargar/instalarla; requiere cuenta Expo, red y enviar una copia del código a la infraestructura EAS, por lo que el flujo local es preferible para este proyecto.

### Pruebas físicas requeridas

1. Instalar desde cero, abrir sin red ni variables Tenant/Client ID: splash, tabs y estados vacíos deben funcionar sin bloqueo; comprobar accesibilidad y volver atrás.
2. Medir/verificar splash: fondo `#0E111E`, trazos y lema correctos, el “1” no cruza la W, secuencia a 100/550/1500/1800 ms y terminación en 2.5 s. Comparar visualmente contra 390 px de referencia; probar cold start y reabrir.
3. Navegar Inicio/Facturas/Importar/Cierre/Configuración; confirmar que no se requiera internet para la base local, y que las pantallas que aún no tienen SQLite comuniquen que no hay datos.
4. Probar cancelación de login, error/consentimiento, login exitoso, devolución a `oneniecontrol://auth`, reanudación desde browser, y que matar/reabrir la app no conserve el access token.
5. Solo cuando TI habilite Onenie, conectar con la cuenta empresarial; ejecutar `/me`, `/me/drive`, lectura/creación en `ONENIE CONTROL/_connectivity-test/`, subida/descarga del TXT sintético, tamaño y SHA-256 idénticos. Repetir y verificar que se retienen los archivos y no se elimina nada.
6. Desactivar red durante navegación, reactivarla durante la prueba Graph y registrar códigos HTTP, estado de UI y logs. No usar CFDI, facturas, estados de cuenta ni archivos del OneDrive real.

## 5. Inventario de entrega y comandos

### Archivos

- Proyecto: `package.json`, `package-lock.json`, `app.json`, `.gitignore`, `.env.example`, Babel/Metro/Tailwind/TypeScript config, `AGENTS.md`, `README.md`, licencia y assets de icono.
- App: `src/app/` (4 tabs, settings, ruta de ficha), `src/components/`, `src/features/auth/provider.ts`, `src/features/graph/client.ts`, `src/features/graph/syntheticSmoke.ts`, `src/features/splash/OnenieSplash.tsx`, `src/theme/tokens.ts`, `global.css` y declaraciones NativeWind.
- Documentación: `docs/ETAPA-0-DECISIONES.md` y este informe.
- Cambio de código de esta revisión: `src/app/settings.tsx` llama a `maybeCompleteAuthSession()` y el control describe que descarta el token local sin prometer cerrar sesión Microsoft; la vista Importar muestra nombres genéricos.
- Cambios de seguridad de esta revisión: `.gitignore` cubre además `.xlsm`, `.csv`, `.doc` y `.docx`.
- No se modificaron archivos del handoff original ni se copiaron documentos financieros.

### Dependencias directas

- Base móvil/navegación: `expo@~57.0.33`, `expo-router@~57.0.31`, React `19.2.3`, React Native `0.86.3`.
- Auth/Graph/prueba: `expo-auth-session`, `expo-web-browser`, `expo-linking`, `expo-constants`, `expo-crypto`.
- Interfaz: NativeWind `4.2.7`, Tailwind `3.4.17`, `react-native-svg`, Reanimated, gesture-handler, screens, safe-area-context, Montserrat local, splash/status bar.
- Development build: `expo-dev-client` **todavía no está instalado**. SQLite, Excel/XML parsers y lógica contable tampoco se instalaron porque pertenecen a etapas posteriores.

### Validaciones reproducibles ya ejecutadas

```powershell
npm run typecheck
npx expo export --platform android
npx expo config --type public
npm audit --omit=dev
npm ls query-string decode-uri-component minimatch --all
npx expo install --check
npx expo-doctor
```

Resultados actuales: typecheck, configuración y exportación Android correctos; `expo install --check` pasó en una ejecución anterior tras alinear SDK 57, y `expo-doctor` pasó 21/21 en esa validación. La repetición del check de instalaciones y doctor no pudo descargar metadata/herramienta por `EACCES` al registro npm. `npm audit --omit=dev` consultado directamente sí completó; devuelve 6 nodos (3 high/3 moderate), descritos arriba. Sin Java/ADB no se pudo compilar ni instalar build nativo en este host.

## Dictamen

La base está estructurada y exporta un bundle Android, y se reforzaron privacy ignore rules y el cierre del browser OAuth. **Etapa 0 no debe marcarse como cerrada todavía**: quedan bloqueadas por infraestructura/ TI la instalación física, la autenticación propia de Onenie, la validación de Conditional Access, y la transferencia e integridad desde Graph. Además, la dependencia de URL de Expo Router mantiene avisos high que requieren una ruta de actualización compatible antes de publicar. No hay avance automático a Etapa 1.
