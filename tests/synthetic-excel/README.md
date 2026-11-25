# Excel sintético de control

`control-demo.xlsx` es una muestra ficticia creada para probar la importación local, la relación por UUID y las reglas de filtrado. Incluye columnas ignoradas D/E/F, ingresos, un complemento P, un egreso E, un estatus cancelado, un UUID repetido y un registro de diciembre.

`control-mensual-biff8.xls` es un libro binario de Excel 97–2003 (OLE/BIFF8) de noviembre de 2026. La hoja «Control mensual» tiene cinco filas de datos ficticios. Un ingreso lleva la etiqueta `Ingreso` y la fecha de emisión como texto `2026-11-05 08:15:30`. El segundo lleva `I`, fecha serial de Excel y estatus `0`. El primer UUID vuelve a aparecer con cambios de mayúsculas. Los totales son numéricos. Se esperan dos ingresos únicos, un duplicado, un complemento de pago y un egreso omitidos, y cero incidencias.

No representa operaciones reales ni debe sustituirse por libros empresariales en esta carpeta. La app solo lee la primera hoja y no conserva una copia del libro.

Desde la raíz del proyecto, ejecutar `node tests/synthetic-excel/read-control-workbooks.mjs` para probar ambos formatos con los lectores de la aplicación. También comprueba libros truncados, falta de encabezados, fechas imposibles y tipos de CFDI desconocidos.
