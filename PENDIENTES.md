# Pendientes

## Abiertos

3. **Dependencias de Expo SDK 57.** La auditoría de producción mantiene tres avisos transitivos. Reanudar cuando SDK 57 admita `decode-uri-component` 0.5.1 y `minimatch` 11.0.1 o correcciones posteriores.
4. **OneDrive y Entra ID.** Integración pausada. Al retomarla, validar el inicio de sesión propio de Onenie y las operaciones de Graph con datos sintéticos, incluido el respaldo verificable.
6. **Acceso biométrico local.** Implementado e instalado. Validados en un perfil aislado el PIN de Android, la cancelación y el bloqueo al regresar después de 30 segundos. Falta confirmar la autenticación con huella o rostro en el perfil principal.
7. **Cierre de jornada de inventario.** Agregar el botón «Cerrar jornada» al inventario físico normal. Validar que, tras confirmar el cierre, se conserven las capturas, se impidan nuevas capturas y siga disponible la exportación a Excel.

## Cerrados para el piloto local

- [x] **1. APK piloto local.** Actualización sin desinstalar en el Motorola, firma y datos previos verificados. Arranque en frío sin internet ni Metro. Importación mensual, ficha, OC e Inventario físico verificados con datos ficticios en un perfil aislado.
- [x] **2. Conciliación de inventario.** Validada por departamento en PC y en el Motorola. Requiere un Excel con la columna `Departamento` y un valor válido por VIN. Las bases sin esa asignación siguen sirviendo para captura y exportación física.
- [x] **Inventario sin base.** Se puede iniciar una jornada sin Excel tras confirmar el aviso. La captura y la exportación funcionan con la marca «Sin base de referencia».
- [x] **5. Pagos.** Abono, liquidación, reversión con motivo, filtros y persistencia verificados en el Motorola.
- [x] **Inicio.** Las tarjetas y el avance contable se calculan desde SQLite para el mes seleccionado. Cambio de mes y actualización de indicadores validados en el Motorola.
- [x] **Accesos desde Inicio.** Las cuatro tarjetas del diseño anterior abren pendientes de registro, de orden de compra, en proceso de pago y tareas pendientes de cierre del mes elegido.

## Validados en la APK sintética

1. [x] Importación mensual validada en el Motorola con la variante sintética. Resultados del XLS BIFF8, repetición, acumulado y seguimiento en docs/ESTADO_ACTUAL.md.
2. [x] Code 39, Code 128 y PDF417 validados con la cámara del Motorola en Inventario sintético. QR validado el 24 de noviembre.
3. [x] Devolución con motivo, lectura de PDF digital, límites de $1.00 y $1.01 MXN y persistencia validados en el Motorola.
4. [x] Detalle y semáforo, reversión y reimportación, apertura de XML/PDF y exportación del inventario sintético validados en el Motorola.
5. [x] Captura de inventario físico por departamento, búsqueda de VIN y selector para compartir el Excel validados en el Motorola con datos ficticios.

Resultados, identificación de la APK y comandos de prueba en docs/ESTADO_ACTUAL.md.
