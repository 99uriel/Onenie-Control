import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";

const require = createRequire(import.meta.url);
const Module = require("node:module");
const ts = require("typescript");
const xlsx = require("xlsx");
require.extensions[".ts"] = (loaded, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  loaded._compile(outputText, filename);
};
const load = Module._load;
Module._load = function (name, ...args) {
  return name === "expo-crypto" ? { randomUUID } : load.call(this, name, ...args);
};

const { migrateDatabase } = require("../../src/features/database/migrations.ts");
const { readInventoryWorkbook, buildPhysicalInventoryExcel } = require("../../src/features/inventory/physicalInventoryWorkbook.ts");
const {
  latestVehicleReference, storeVehicleReference, startPhysicalRound, lookupPhysicalVin, savePhysicalCapture, listPhysicalCaptures,
  closePhysicalRound, listPhysicalRounds, reconcilePhysicalRound, resolvePhysicalVin,
} = require("../../src/features/inventory/physicalInventoryRepository.ts");
const db = new DatabaseSync(":memory:");
const transact = async (action) => {
  db.exec("BEGIN IMMEDIATE");
  try { await action(adapter); db.exec("COMMIT"); }
  catch (error) { db.exec("ROLLBACK"); throw error; }
};
const adapter = {
  execAsync: async (sql) => db.exec(sql),
  runAsync: async (sql, ...values) => db.prepare(sql).run(...values),
  getFirstAsync: async (sql, ...values) => db.prepare(sql).get(...values) ?? null,
  getAllAsync: async (sql, ...values) => db.prepare(sql).all(...values),
  withTransactionAsync: transact,
  withExclusiveTransactionAsync: transact,
  prepareAsync: async (sql) => {
    const statement = db.prepare(sql);
    return { executeAsync: async (...values) => statement.run(...values), finalizeAsync: async () => {} };
  },
};

const known = "SYNTH000000000011";
const conflict = "SYNTH000000000012";
const notCaptured = "SYNTH000000000013";
const missing = "SYNTH000000000019";
const row = (model, vin, plate, color) => {
  const cells = [];
  cells[8] = "Dato ficticio fuera de alcance";
  cells[9] = model;
  cells[10] = vin;
  cells[11] = plate;
  cells[13] = "Nota histórica fuera de alcance";
  cells[69] = color;
  cells[70] = "Color secundario";
  return cells;
};
const header = row("Modelo", "Número de Serie", "Placas", "Color1");
header[70] = "Color 2";
const sheets = [
  ["Título del reporte"],
  header,
  row("Modelo Demo", known, "001ABC", "Blanco"),
  row("MODELO DEMO", known.toLowerCase(), "001ABC", "BLANCO"),
  row("Modelo conflicto", conflict, ".", "Azul"),
  row("Modelo conflicto", conflict, ".", "Rojo"),
  row("Modelo sin capturar", notCaptured, ".", "."),
  row("VIN truncado", "DEMO-1", ".", "."),
];
const workbook = xlsx.utils.book_new();
xlsx.utils.book_append_sheet(workbook, xlsx.utils.aoa_to_sheet([["Portada ficticia"]]), "Portada");
xlsx.utils.book_append_sheet(workbook, xlsx.utils.aoa_to_sheet(sheets), "Órdenes");
const xls = xlsx.write(workbook, { bookType: "biff8", type: "buffer" });
const { vehicles, invalidRows } = readInventoryWorkbook(xls);
assert.equal(invalidRows, 1);
assert.equal(vehicles.length, 3);
assert.deepEqual(vehicles.find((item) => item.vin === known), { vin: known, model: "Modelo Demo", plate: "001ABC", color: "Blanco", conflicted: false, department: null });
assert.equal(vehicles.find((item) => item.vin === conflict).conflicted, true);
assert.equal(vehicles.find((item) => item.vin === conflict).color, "");
assert.deepEqual(readInventoryWorkbook(xlsx.write(workbook, { bookType: "xlsx", type: "buffer" })).vehicles, vehicles);

await assert.rejects(migrateDatabase({
  ...adapter,
  execAsync: async (sql) => {
    if (sql.includes("RENAME TO physical_inventory_rounds_v8")) throw new Error("Banco de prueba en esquema 8");
    await adapter.execAsync(sql);
  },
}), /Banco de prueba en esquema 8/);
db.exec(`
  INSERT INTO vehicle_reference_sources VALUES ('v8-source','base-v8.xls','2026-11-01',1,0);
  INSERT INTO physical_inventory_rounds VALUES ('v8-round','v8-source','HYP','2026-11-01');
  INSERT INTO physical_inventory_captures VALUES ('v8-round','SYNTH000000000019','Modelo v8','Gris','ABC123',
    'Observación previa','UNLISTED','2026-11-01');
`);
await assert.rejects(migrateDatabase({
  ...adapter,
  execAsync: async (sql) => {
    if (sql.includes("ADD COLUMN closed_at_utc")) throw new Error("Banco de prueba en esquema 9");
    await adapter.execAsync(sql);
  },
}), /Banco de prueba en esquema 9/);
db.exec(`
  INSERT INTO physical_inventory_rounds VALUES ('v9-round',NULL,'SERVICIO','2026-11-02');
  INSERT INTO physical_inventory_captures VALUES ('v9-round','SYNTH000000000011','Modelo v9','Blanco','','',
    'NO_REFERENCE','2026-11-02');
`);
await migrateDatabase(adapter);
assert.equal(db.prepare("PRAGMA user_version").get().user_version, 10);
assert.equal((await listPhysicalRounds(adapter)).find((item) => item.id === "v8-round").filename, "base-v8.xls");
assert.equal((await listPhysicalCaptures(adapter, "v8-round"))[0].observation, "Observación previa");
assert.equal((await listPhysicalCaptures(adapter, "v8-round"))[0].reference_status, "UNLISTED");
assert.equal((await listPhysicalRounds(adapter)).find((item) => item.id === "v9-round").closed_at_utc, null);
assert.equal((await listPhysicalCaptures(adapter, "v9-round"))[0].reference_status, "NO_REFERENCE");
await assert.rejects(startPhysicalRound(adapter, "fuente-inexistente", "SERVICIO"), /Selecciona una base/);
const noBaseId = await startPhysicalRound(adapter, null, "SERVICIO");
const noBase = (await listPhysicalRounds(adapter)).find((item) => item.id === noBaseId);
assert.equal(noBase.source_id, null);
assert.equal(noBase.filename, null);
assert.equal(await resolvePhysicalVin(adapter, noBase, known.toLowerCase()), known);
await assert.rejects(resolvePhysicalVin(adapter, noBase, known.slice(-8)), /no tiene base/);
const observed = { vin: known, model: "Modelo de campo", color: "Blanco", plate: "001ABC", observation: "Sin golpes" };
await savePhysicalCapture(adapter, noBaseId, observed);
await assert.rejects(savePhysicalCapture(adapter, noBaseId, observed), /ya fue capturado/);
const noBaseCaptures = await listPhysicalCaptures(adapter, noBaseId);
assert.deepEqual(noBaseCaptures.map(({ reference_status }) => reference_status), ["NO_REFERENCE"]);
assert.deepEqual(await reconcilePhysicalRound(adapter, noBase, noBaseCaptures), { unassigned: 0, rows: null });
await closePhysicalRound(adapter, noBaseId);
const closed = (await listPhysicalRounds(adapter)).find((item) => item.id === noBaseId);
assert.ok(closed.closed_at_utc);
await closePhysicalRound(adapter, noBaseId);
assert.equal((await listPhysicalRounds(adapter)).find((item) => item.id === noBaseId).closed_at_utc, closed.closed_at_utc);
await assert.rejects(savePhysicalCapture(adapter, noBaseId, { ...observed, vin: missing }), /jornada está cerrada/);
const closedCaptures = await listPhysicalCaptures(adapter, noBaseId);
assert.deepEqual(closedCaptures, noBaseCaptures);
const noBaseExport = xlsx.read(buildPhysicalInventoryExcel("SERVICIO", closedCaptures), { type: "array" });
assert.deepEqual(noBaseExport.SheetNames, ["SERVICIO"]);
assert.deepEqual(xlsx.utils.sheet_to_json(noBaseExport.Sheets.SERVICIO, { header: 1 })[1],
  ["Modelo de campo", "Blanco", "001ABC", known, "Sin base de referencia · Sin golpes"]);
const initial = await storeVehicleReference(adapter, "muestra.xls", vehicles, invalidRows);
assert.equal((await listPhysicalRounds(adapter)).find((item) => item.id === noBaseId).source_id, null);
const round = await startPhysicalRound(adapter, initial.id, "SERVICIO");
const duplicateSuffix = { ...vehicles.find((item) => item.vin === known), vin: "DEMOTEST000000011" };
const mixedSuffix = { ...duplicateSuffix, vin: "SYNTH0000AB12CD34" };
const later = await storeVehicleReference(adapter, "actualizada.xls",
  [...vehicles.map((item) => ({ ...item, color: "Negro" })), duplicateSuffix, mixedSuffix], 0);
assert.equal((await latestVehicleReference(adapter)).id, later.id);
const referenceRound = (await listPhysicalRounds(adapter)).find((item) => item.id === round);
const laterRound = { ...referenceRound, source_id: later.id };
assert.equal(await resolvePhysicalVin(adapter, referenceRound, known.slice(-8)), known);
assert.equal(await resolvePhysicalVin(adapter, laterRound, known), known);
assert.equal(await resolvePhysicalVin(adapter, laterRound, "ab12cd34"), mixedSuffix.vin);
await assert.rejects(resolvePhysicalVin(adapter, laterRound, known.slice(-8)), /varios VIN/);
await assert.rejects(resolvePhysicalVin(adapter, referenceRound, missing.slice(-8)), /No encontramos/);
await assert.rejects(resolvePhysicalVin(adapter, referenceRound, "1234567"), /17 caracteres o sus últimos 8/);
assert.equal((await lookupPhysicalVin(adapter, round, known)).color, "Blanco");
assert.equal(await lookupPhysicalVin(adapter, round, missing), null);
await savePhysicalCapture(adapter, round, { vin: known, model: "Modelo Demo", color: "Blanco", plate: "001ABC", observation: "Confirmado" });
await savePhysicalCapture(adapter, round, { vin: missing, model: "Manual", color: "", plate: "", observation: "Sin placas" });
await savePhysicalCapture(adapter, round, { vin: conflict, model: "Modelo conflicto", color: "Rojo", plate: "", observation: "=Nota literal" });
await assert.rejects(savePhysicalCapture(adapter, round, { vin: missing, model: "", color: "", plate: "", observation: "" }), /ya fue capturado/);
const other = await startPhysicalRound(adapter, initial.id, "HYP");
assert.deepEqual(await listPhysicalCaptures(adapter, other), []);
const captures = await listPhysicalCaptures(adapter, round);
assert.equal(captures.length, 3);
const output = buildPhysicalInventoryExcel("SERVICIO", captures);
const result = xlsx.read(output, { type: "array" });
assert.deepEqual(result.SheetNames, ["SERVICIO"]);
const sheet = result.Sheets.SERVICIO;
const table = xlsx.utils.sheet_to_json(sheet, { header: 1 });
assert.deepEqual(table[0], ["MODELO", "COLOR", "PLACA", "VIN", "OBSERVACIÓN"]);
assert.deepEqual(table.find((item) => item[3] === known), ["Modelo Demo", "Blanco", "001ABC", known, "Confirmado"]);
assert.equal(table.find((item) => item[3] === missing)[4], "Sin registro en la base · Sin placas");
assert.equal(table.find((item) => item[3] === conflict)[4], "Datos distintos en la base · =Nota literal");
assert.ok(!table.some((item) => item[3] === notCaptured));
assert.ok(!Object.values(sheet).some((cell) => cell?.f));
assert.deepEqual(await reconcilePhysicalRound(adapter, (await listPhysicalRounds(adapter)).find((item) => item.id === round), captures),
  { unassigned: 3, rows: null });

const outside = "SYNTH000000000014";
const scopedWorkbook = xlsx.utils.book_new();
const scopedRows = [
  ["Modelo", "VIN", "Placas", "Color1", "Departamento"],
  ["Modelo Demo", known, "001ABC", "Blanco", "Servicio"],
  ["Modelo distinto", conflict, "002ABC", "Azul", "SERVICIO"],
  ["Modelo pendiente", notCaptured, "003ABC", "Gris", "Servicio"],
  ["Modelo fuera", outside, "004ABC", "Negro", "AutosNuevos"],
];
xlsx.utils.book_append_sheet(scopedWorkbook, xlsx.utils.aoa_to_sheet(scopedRows), "Referencia");
const scopedXlsx = xlsx.write(scopedWorkbook, { bookType: "xlsx", type: "buffer" });
const scoped = readInventoryWorkbook(scopedXlsx);
assert.equal(scoped.vehicles.find((item) => item.vin === outside).department, "AUTOS NUEVOS");
const scopedSource = await storeVehicleReference(adapter, "Onenie-QA-Departamentos.xlsx", scoped.vehicles, 0);
const scopedId = await startPhysicalRound(adapter, scopedSource.id, "SERVICIO");
const scopedRound = (await listPhysicalRounds(adapter)).find((item) => item.id === scopedId);
for (const unit of [
  { vin: known, model: "modelo demo", color: "BLANCO", plate: "001ABC" },
  { vin: conflict, model: "Modelo distinto", color: "Rojo", plate: "002ABC" },
  { vin: outside, model: "Modelo fuera", color: "Negro", plate: "004ABC" },
  { vin: missing, model: "Manual", color: "", plate: "" },
]) await savePhysicalCapture(adapter, scopedId, { ...unit, observation: "" });
await closePhysicalRound(adapter, scopedId);
await assert.rejects(savePhysicalCapture(adapter, scopedId, { ...observed, vin: notCaptured }), /jornada está cerrada/);
const scopedCaptures = await listPhysicalCaptures(adapter, scopedId);
const review = await reconcilePhysicalRound(adapter, scopedRound, scopedCaptures);
assert.deepEqual(Object.fromEntries(review.rows.map((item) => [item.vin, item.status])),
  { [known]: "Coincide", [conflict]: "Discrepancia", [notCaptured]: "Faltante", [outside]: "Sobrante", [missing]: "Sobrante" });
assert.match(review.rows.find((item) => item.vin === conflict).observation, /Color esperado: Azul/);
const report = xlsx.read(buildPhysicalInventoryExcel("SERVICIO", scopedCaptures, review.rows), { type: "array" });
assert.deepEqual(report.SheetNames, ["SERVICIO", "Conciliación"]);
assert.ok(!xlsx.utils.sheet_to_json(report.Sheets.SERVICIO, { header: 1 }).some((item) => item[3] === notCaptured));
assert.ok(xlsx.utils.sheet_to_json(report.Sheets.Conciliación, { header: 1 }).some((item) => item[0] === "Faltante" && item[4] === notCaptured));
assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
db.close();

if (process.argv[2]) fs.writeFileSync(process.argv[2], xls);
if (process.argv[4]) fs.writeFileSync(process.argv[4], scopedXlsx);
if (process.argv[3]) {
  const local = readInventoryWorkbook(fs.readFileSync(process.argv[3]));
  console.log("Archivo de referencia validado localmente. VIN únicos:", local.vehicles.length, "Filas omitidas:", local.invalidRows);
}
console.log("PASS inventario físico: migración, VIN completo y últimos 8, cierre, bloqueo de capturas y exportación XLSX.");
