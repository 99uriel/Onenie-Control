# Pendientes

## Abiertos

1. **APK piloto local.** Compilación y pruebas de escritorio completas. En el Motorola, comprobar la firma de la instalación actual, actualizar sin desinstalar y verificar que siguen visibles registros previos. Abrir la app en frío sin Metro y probar importación mensual, ficha, OC e Inventario físico con una base seleccionada. La APK y los resultados están en docs/ESTADO_ACTUAL.md.
2. **Conciliación de inventario.** Definir cómo comparar lo esperado con lo capturado por departamento y qué cuenta como faltante, sobrante o discrepancia. La captura y el Excel por jornada ya están validados.
3. **Dependencias de Expo SDK 57.** La auditoría de producción mantiene tres avisos transitivos. Reanudar cuando SDK 57 admita `decode-uri-component` 0.5.1 y `minimatch` 11.0.1 o correcciones posteriores.
4. **OneDrive y Entra ID.** Integración pausada. Al retomarla, validar el inicio de sesión propio de Onenie y las operaciones de Graph con datos sintéticos, incluido el respaldo verificable.
5. **Pagos.** Implementados en la ficha y verificados en PC con SQLite ficticio. Para cerrar, compilar una nueva APK y probar en el Motorola un abono, una liquidación, una reversión con motivo, los filtros de Facturas y la persistencia al volver a abrir la app.

## Validados en la APK sintética

1. [x] Importación mensual validada en el Motorola con la variante sintética. Resultados del XLS BIFF8, repetición, acumulado y seguimiento en docs/ESTADO_ACTUAL.md.
2. [x] Code 39, Code 128 y PDF417 validados con la cámara del Motorola en Inventario sintético. QR validado el 24 de noviembre.
3. [x] Devolución con motivo, lectura de PDF digital, límites de $1.00 y $1.01 MXN y persistencia validados en el Motorola.
4. [x] Detalle y semáforo, reversión y reimportación, apertura de XML/PDF y exportación del inventario sintético validados en el Motorola.
5. [x] Captura de inventario físico por departamento, búsqueda de VIN y selector para compartir el Excel validados en el Motorola con datos ficticios.

Resultados, identificación de la APK y comandos de prueba en docs/ESTADO_ACTUAL.md.
