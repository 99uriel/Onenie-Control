# Onenie Control

Android offline-first application. Stage 0 scaffold only; no accounting or invoice operations are implemented.

## Start

Install with a network-connected environment after reviewing pinned SDK compatibility, then run `npm run start` and a custom Android development build. OAuth redirect testing requires a development build, not Expo Go.

## Privacy

Do not put real invoices, XML/PDF documents, Excel downloads, databases, credentials, secrets, or tokens in this repository. Synthetic test artifacts only. The handoff package includes real sample documents and must not be copied into this project or pushed to GitHub.

## Architecture

SQLite is the planned operational source of truth, and its Stage 1 foundation is in progress. The Entra ID and Graph flow is prepared for the tenant test; the app has not yet completed its own Graph connection.

## Current progress

See [`docs/ESTADO_ACTUAL.md`](./docs/ESTADO_ACTUAL.md) for the latest implementation and validation status.

## Instalar la variante sintética en el Motorola

Ejecuta estos comandos desde la raíz de una copia local de pruebas con las dependencias, el SDK de Android y la caché de Gradle ya preparados. Necesitas Java y Node disponibles para compilar.

```powershell
$env:ONENIE_SYNTHETIC_TEST = '1'
# Solo en una copia de pruebas donde android/ aún no exista:
if (-not (Test-Path -LiteralPath .\android)) {
    & .\node_modules\.bin\expo.cmd prebuild --platform android --no-install
}
& .\scripts\install-synthetic-android.ps1 -DeviceSerial 'SERIAL_DEL_MOTOROLA'
```

Sustituye el serial por el que muestra `adb devices -l`. El script requiere el identificador sintético en el proyecto nativo, compila el APK de desarrollo ARM64 y comprueba su manifiesto antes de instalarlo en el dispositivo indicado. Si encuentra un proyecto nativo normal, se detiene. Para usar el build, inicia Metro desde la misma copia con `npm run start -- --dev-client` y abre **Onenie Control Test Sintético** en el Motorola. Usa una terminal dedicada para conservar la selección de variante durante la sesión.

Para comprobar únicamente el identificador de una APK existente, sin compilar ni conectar el teléfono:

```powershell
& .\scripts\install-synthetic-android.ps1 -VerifyOnly -Apk .\android\app\build\outputs\apk\debug\app-debug.apk
```
