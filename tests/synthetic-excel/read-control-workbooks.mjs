import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");
// Cargar los lectores de producción con el compilador ya instalado en el proyecto.
require.extensions[".ts"] = (mod, filename) => {
  const compiled = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  mod._compile(compiled.outputText, filename);
};
const { readControlWorkbook } = require("../../src/features/importer/excelWorkbook.ts");
const { parseExcelControl } = require("../../src/features/importer/excelControlParser.ts");

function openFixture(name) {
  const bytes = new Uint8Array(readFileSync(new URL(name, import.meta.url)));
  return { bytes, sheet: readControlWorkbook(bytes) };
}

const legacy = openFixture("control-mensual-biff8.xls");
const modern = openFixture("control-demo.xlsx");
assert.deepEqual([...legacy.bytes.subarray(0, 8)], [208, 207, 17, 224, 161, 177, 26, 225]);
assert.deepEqual([...modern.bytes.subarray(0, 4)], [80, 75, 3, 4]);

for (const [fixture, count] of [[legacy, 2], [modern, 4]]) {
  const result = parseExcelControl(fixture.sheet.rows, fixture.sheet.name);
  assert.equal(result.rows.length, count);
  assert.equal(result.duplicates, 1);
  assert.equal(result.skippedTypes, 2);
  assert.deepEqual(result.issues, []);
  assert.equal(result.rows.filter((row) => row.isCancelled).length, 1);
  assert.ok(result.rows.every((row) => row.cfdiType === "I"));
}

const [header, first, second] = legacy.sheet.rows;
assert.equal(first.cells[6], "2026-11-05 08:15:30");
assert.equal(first.cells[9], "Ingreso");
assert.match(second.cells[6], /^\d+$/);
assert.equal(second.cells[9], "I");
const [accepted, cancelled] = parseExcelControl(legacy.sheet.rows, legacy.sheet.name).rows;
assert.equal(accepted.invoiceDate, "2026-11-05T08:15:30");
assert.equal(accepted.totalMinor, 127536);
assert.equal(cancelled.invoiceDate, "2026-11-12");

// Un archivo ilegible debe fallar antes de entregar filas a SQLite.
assert.throws(() => readControlWorkbook(new Uint8Array()), /contenido no es un libro/i);
assert.throws(() => readControlWorkbook(legacy.bytes.slice(0, 20)), /binario/i);
assert.throws(() => readControlWorkbook(modern.bytes.slice(0, 20)), /libro .xlsx/i);
assert.throws(() => parseExcelControl([first], legacy.sheet.name), /encabezados/i);

const badDate = { ...first, cells: { ...first.cells, 6: "2026-11-31 08:15:30" } };
const unknownType = { ...second, cells: { ...second.cells, 9: "EJEMPLO" } };
const rejected = parseExcelControl([header, badDate, unknownType], legacy.sheet.name);
assert.equal(rejected.rows.length, 0);
assert.equal(rejected.skippedTypes, 0);
assert.deepEqual(rejected.issues.map(({ code }) => code), ["FILA_EXCEL_INVALIDA", "TIPO_CFDI_DESCONOCIDO"]);

console.log("PASS: XLS binario y XLSX, tipos Ingreso/I, fecha fiscal textual y serial, importes, cancelación, duplicados, omisiones y entradas inválidas.");
