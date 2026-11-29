# Pendientes

## Abiertos

3. **Dependencias de Expo SDK 57.** La auditoría de producción mantiene tres avisos transitivos. Reanudar cuando SDK 57 admita `decode-uri-component` 0.5.1 y `minimatch` 11.0.1 o correcciones posteriores.
4. **OneDrive y Entra ID.** Integración pausada. Al retomarla, validar el inicio de sesión propio de Onenie y las operaciones de Graph con datos sintéticos, incluido el respaldo verificable.
7. **Inventario físico y cámara.** En PC se verificaron con datos ficticios la migración al esquema 10, la resolución del VIN completo o de sus últimos 8 caracteres, el bloqueo de nuevas capturas al cerrar y el contenido del XLSX. En un perfil aislado del Motorola se importó una base ficticia, se guardó una unidad por VIN corto, se canceló y luego se confirmó el cierre. Al reabrir, la jornada seguía cerrada, conservaba la captura y el selector de Android abrió `Inventario-SERVICIO-2026-11-26.xlsx`.

   - **Cámara del escáner.** La vista previa quedaba en negro en el código 9. El código 10 corrigió el diseño nativo y quedó instalado sin desinstalar, con la firma y el registro de la instalación anterior verificados. En el Motorola, Android confirmó la cámara trasera principal (ID 0, focal de 5.56 mm), el zoom 1.5×, la linterna encendida y la compensación de exposición en ambos sentidos. El enfoque por toque devolvió «Enfoque listo». La nueva vista leyó el QR ficticio y la unidad se guardó en la jornada. Queda pendiente una prueba con reflejos de parabrisas. SHA-256 de la APK Release 0.2.0, código 10: `a59b3415a39d2dcad966ab07d2bf041e0f5e1f018f10e95c41ca426c2bbd4499`.

   - **Refactor de interfaz, 29 de noviembre de 2026.** Se instaló la APK Release 0.2.0, código 11, sin desinstalar. El perfil permanente «Onenie» conserva la base ficticia para futuras pruebas. Coincidieron píxel por píxel el contenido de Inventario y las zonas estáticas comparadas del escáner. En ese perfil, la mediana del arranque en frío pasó de 612 a 546 ms (5 intentos por versión), y de pulsar «Iniciar» a que Android marcara la cámara activa pasó de 439.5 a 426 ms (4 intentos). En el código 11 se verificaron enfoque, zoom, exposición, linterna, captura por VIN corto y lectura óptica del QR ficticio. Se probó la cancelación del cierre y después el cierre confirmado. Al reiniciar, la jornada conservaba las dos capturas y el selector de Android mostró `Inventario-SERVICIO-2026-11-29.xlsx`. Sigue pendiente verificar la lectura con reflejos de parabrisas. SHA-256 de la APK Release `87ad4590bffe92f069b2fce740731c37841528f19aa59dd67579643f454eb2c3`.

## Cerrados para el piloto local

- [x] **6. Acceso biométrico local.** Android confirmó la autenticación por huella en el aviso de Onenie del perfil principal del Motorola, con la APK 0.2.0, código 10. En un perfil aislado ya se habían validado el PIN de Android, la cancelación y el bloqueo al regresar después de 30 segundos.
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
