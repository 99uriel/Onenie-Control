# CFDI sintéticos para pruebas locales

Los cinco XML de esta carpeta son datos ficticios creados exclusivamente para probar la importación local de Onenie Control. No son comprobantes fiscales válidos, no contienen certificados ni timbres SAT verificables y no deben usarse para operaciones contables.

La pantalla Importar permite procesarlos localmente. Los ejemplos cubren CFDI de ingreso, un egreso que debe excluirse, un periodo histórico fuera de retención y `FormaPago="01"` (clasificación en `caja_chica`, fuera de Cuentas por Pagar). Reimportar el mismo XML sirve para probar deduplicación; el libro Excel sintético incluye un UUID repetido. La prueba física de importación en Android sigue pendiente.
