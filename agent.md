# Pendientes de Onenie Control

Actualizado el 29 de noviembre de 2026.

## Siguiente comprobación

- **7. Inventario físico y cámara.** Probar la lectura de un QR ficticio a través de un parabrisas con reflejos. Mantener el ángulo, tocar el código para enfocar y comparar la lectura a 0 EV y con **Brillo −**. Registrar en [PENDIENTES.md](PENDIENTES.md) las condiciones y si se leyó en cada ajuste.
- La APK 0.2.0, código 11, está instalada en el Motorola. El perfil permanente **Onenie** conserva datos ficticios para las pruebas. Ya se verificaron la lectura del QR en la PC, el VIN corto, los controles de cámara, la persistencia de las capturas tras cerrar la jornada y el selector de Android para compartir el Excel.

## En pausa

- **3. Dependencias de Expo SDK 57.** Reanudar cuando SDK 57 admita `decode-uri-component` 0.5.1 y `minimatch` 11.0.1, o correcciones posteriores. Repetir la auditoría de producción para comprobar los tres avisos transitivos.
- **4. OneDrive y Entra ID.** Reanudar con autorización. Verificar el inicio de sesión de Onenie, las operaciones de Graph y el respaldo con datos ficticios.

## Propuesta de trabajo posterior

- Auditar por etapas la consolidación de la validación de VIN, los formateadores y la detección de archivos Excel. Antes de unificar las colas de SQLite, probar escrituras simultáneas y recuperación tras errores.

Trabajar un pendiente a la vez, con presupuesto adicional de $0 MXN y datos ficticios. Consultar [AGENTS.md](AGENTS.md) para las reglas del proyecto y [PENDIENTES.md](PENDIENTES.md) para el historial de validación.
