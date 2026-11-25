# Importación sintética local en Android

Todo lo contenido en esta carpeta y en `tests/synthetic-cfdi/` y `tests/synthetic-excel/` es ficticio. No sustituirlo por información empresarial real.

`responsables.csv` define tres asignaciones para comprobar el CSV, el Excel y los CFDI:

- `DEMO010101AA1` → Uriel (persona; Mías).
- `DEMO020202CC3` → Nayeli (persona; Otras áreas).
- `DEMO060606GG7` → Refacciones (área; Otras áreas).
- `DEMO030303DD4` no tiene regla; la factura sintética del libro Excel debe quedar Por clasificar. Su XML histórico se debe rechazar por retención local.
- `DEMO050505FF6` no tiene regla; el XML con `FormaPago="01"` debe asignarse a Caja chica.

La variante de prueba se compila con `ONENIE_SYNTHETIC_TEST=1`; usa el paquete Android `com.onenie.control.synthetic` y la base `onenie-control-synthetic-test.db`, separadas de la instalación y la base normal de Onenie.

## Prueba manual esperada

1. Abrir **Responsables por RFC** e importar este CSV. Debe crear/actualizar tres reglas sin persistir una copia del archivo.
2. Importar `tests/synthetic-excel/control-demo.xlsx`. Debe relacionar UUID, omitir la fila repetida y dejar sin responsable los RFC que no tengan regla.
3. Importar `tests/synthetic-cfdi/factura-01.xml`, `factura-02.xml`, `factura-03.xml` y `factura-05.xml`. Los XML que coinciden con UUID del Excel deben adjuntarse a su factura; el XML histórico debe rechazarse por retención; el de efectivo debe ir a Caja chica.
4. Repetir el XLSX y los XML. No deben crearse obligaciones duplicadas.
5. En Facturas, verificar Mías = Uriel, Otras áreas = Nayeli/Refacciones/Caja chica y Por clasificar = registros sin regla. Consultar en cada fila el responsable y los datos locales.
