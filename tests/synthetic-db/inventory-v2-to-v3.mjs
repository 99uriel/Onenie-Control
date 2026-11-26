import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs/promises";

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite");
const ts = require("typescript");
const Module = require("node:module");
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function loadTypeScript(relativePath) {
  const filename = path.join(repoRoot, relativePath);
  return fs.readFile(filename, "utf8").then((source) => {
    const compiled = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const loaded = new Module(filename, null);
    loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename));
    loaded._compile(compiled.outputText, filename);
    return loaded.exports;
  });
}

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "expo-crypto") {
    return {
      __esModule: true,
      CryptoDigestAlgorithm: { SHA256: "SHA-256" },
      randomUUID,
      digestStringAsync: async (_algorithm, value) => createHash("sha256").update(value).digest("hex"),
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const { migrateDatabase } = await loadTypeScript("src/features/database/migrations.ts");
const inventory = await loadTypeScript("src/features/inventory/inventoryRepository.ts");
const { physicalVehiclesCsv } = await loadTypeScript("src/features/inventory/physicalVehiclesCsv.ts");
const responsibility = await loadTypeScript("src/features/database/responsibleAssignmentRepository.ts");
const db = new DatabaseSync(":memory:");
const adapter = {
  async execAsync(sql) { db.exec(sql); },
  async runAsync(sql, ...params) { return db.prepare(sql).run(...params); },
  async getFirstAsync(sql, ...params) { return db.prepare(sql).get(...params); },
  async getAllAsync(sql, ...params) { return db.prepare(sql).all(...params); },
  async withTransactionAsync(operation) {
    db.exec("BEGIN IMMEDIATE");
    try { await operation(); db.exec("COMMIT"); }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  },
};

try {
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE periods (period_key TEXT PRIMARY KEY NOT NULL);
    CREATE TABLE responsibles (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, is_active INTEGER NOT NULL);
    CREATE TABLE import_batches (id TEXT PRIMARY KEY NOT NULL);
    CREATE TABLE invoices (
      id TEXT PRIMARY KEY NOT NULL,
      uuid TEXT,
      source_batch_id TEXT,
      responsible_id TEXT REFERENCES responsibles(id),
      responsible_source TEXT NOT NULL,
      management_period TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL
    );
    CREATE TABLE payments (id TEXT PRIMARY KEY NOT NULL);
    CREATE TABLE invoice_events (
      id TEXT PRIMARY KEY NOT NULL,
      sync_id TEXT NOT NULL UNIQUE,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      invoice_id TEXT REFERENCES invoices(id),
      payment_id TEXT REFERENCES payments(id),
      period_key TEXT REFERENCES periods(period_key),
      event_type TEXT NOT NULL,
      actor_account TEXT,
      occurred_at_utc TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE sync_queue (
      id TEXT PRIMARY KEY NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      operation TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDIENTE',
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      retry_after_utc TEXT,
      created_at_utc TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL
    );
    PRAGMA user_version = 2;
  `);

  await migrateDatabase(adapter);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 10);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  await migrateDatabase(adapter);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'inventory_sessions'").get().count, 1);

  const sessionId = await inventory.createInventorySession(adapter, "Inventario sintético", inventory.syntheticExpectedUnits, "SYNTHETIC_DEMO");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM inventory_expected_units WHERE session_id = ?").get(sessionId).count, 3);
  assert.equal(db.prepare("SELECT snapshot_sealed FROM inventory_sessions WHERE id = ?").get(sessionId).snapshot_sealed, 1);
  assert.throws(() => db.prepare("UPDATE inventory_expected_units SET color = 'Negro' WHERE session_id = ?").run(sessionId), /immutable/);

  const expected = inventory.syntheticExpectedUnits[0];
  const first = await inventory.recordInventoryScan(adapter, {
    sessionId, vin: expected.vin, observed: expected, location: "Patio Demo · A1", notes: "", markDiscrepancy: false,
  });
  assert.equal(first.result, "MATCHED");
  const eventCount = db.prepare("SELECT COUNT(*) AS count FROM invoice_events").get().count;
  const queueCount = db.prepare("SELECT COUNT(*) AS count FROM sync_queue").get().count;
  await assert.rejects(inventory.recordInventoryScan(adapter, {
    sessionId, vin: expected.vin, observed: expected, location: "", notes: "duplicado", markDiscrepancy: false,
  }), /UNIQUE/);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM inventory_scans WHERE session_id = ?").get(sessionId).count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM invoice_events").get().count, eventCount, "No debe agregarse un evento si falla el escaneo duplicado.");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sync_queue").get().count, queueCount, "No debe agregarse una operación si falla el escaneo duplicado.");

  const discrepancyUnit = inventory.syntheticExpectedUnits[1];
  const discrepancy = await inventory.recordInventoryScan(adapter, {
    sessionId, vin: discrepancyUnit.vin,
    observed: { ...discrepancyUnit, color: "Rojo" }, location: "Patio Demo · B2", notes: "Diferencia sintética", markDiscrepancy: false,
  });
  assert.equal(discrepancy.result, "DISCREPANCY");
  const surplusVin = "SYNTH000000000004";
  const surplus = await inventory.recordInventoryScan(adapter, {
    sessionId, vin: surplusVin,
    observed: { vin: surplusVin, make: "Marca Demo", model: "Unidad adicional", modelYear: 2022, color: "Verde", plates: null },
    location: "Patio Demo · C3", notes: "Sobrante sintético", markDiscrepancy: false,
  });
  assert.equal(surplus.result, "SURPLUS");
  const details = await inventory.getInventorySessionDetails(adapter, sessionId);
  assert.deepEqual(details.summary, { matched: 1, discrepancy: 1, missing: 1, surplus: 1 });
  const csv = physicalVehiclesCsv({ ...details, scans: details.scans.map((scan) => ({ ...scan, notes: '=Ejemplo "ficticio"' })) });
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.equal(csv.trimEnd().split("\r\n").length, 4);
  assert.ok(csv.includes('"Discrepancia"') && csv.includes('"Sobrante"') && csv.includes('"Conciliada"'));
  assert.ok(!csv.includes(inventory.syntheticExpectedUnits[2].vin));
  assert.ok(csv.includes(`"'=Ejemplo ""ficticio"""`));
  assert.equal(details.session.started_at_utc.endsWith("Z"), true);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sync_queue WHERE status = 'PENDIENTE'").get().count, 4);

  db.prepare("INSERT INTO responsibles (id, name, is_active) VALUES (?, ?, 1)").run("synthetic-uriel", "Responsable sintético mío");
  db.prepare("INSERT INTO responsibles (id, name, is_active) VALUES (?, ?, 1)").run("synthetic-area", "Área sintética");
  db.prepare("INSERT INTO invoices (id, responsible_id, responsible_source, management_period, updated_at_utc) VALUES (?, NULL, 'DEFAULT', '2026-11', ?)").run("synthetic-invoice", new Date().toISOString());
  assert.equal(await responsibility.assignInvoiceResponsible(adapter, "synthetic-invoice", "synthetic-uriel"), true);
  assert.equal(await responsibility.assignInvoiceResponsible(adapter, "synthetic-invoice", "synthetic-uriel"), false, "Repetir la misma asignación no debe duplicar el evento.");
  const beforeInvalid = db.prepare("SELECT COUNT(*) AS count FROM invoice_events").get().count;
  await assert.rejects(responsibility.assignInvoiceResponsible(adapter, "synthetic-invoice", "inactive-responsible"), /no está activo/);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM invoice_events").get().count, beforeInvalid);
  assert.equal(await responsibility.assignInvoiceResponsible(adapter, "synthetic-invoice", "synthetic-area"), true);
  const history = await responsibility.getResponsibleChanges(adapter, "synthetic-invoice");
  assert.equal(history.length, 2);
  const areaChange = history.map((event) => JSON.parse(event.payload_json))
    .find((payload) => payload.responsibleId === "synthetic-area");
  assert.deepEqual(areaChange, {
    invoiceId: "synthetic-invoice", previousResponsibleId: "synthetic-uriel", previousResponsibleName: "Responsable sintético mío",
    responsibleId: "synthetic-area", responsibleName: "Área sintética", source: "MANUAL",
  });
  assert.equal(db.prepare("SELECT responsible_id FROM invoices WHERE id = 'synthetic-invoice'").get().responsible_id, "synthetic-area");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sync_queue WHERE status = 'PENDIENTE'").get().count, 6);

  await inventory.closeInventorySession(adapter, sessionId);
  await assert.rejects(inventory.recordInventoryScan(adapter, {
    sessionId, vin: inventory.syntheticExpectedUnits[2].vin,
    observed: inventory.syntheticExpectedUnits[2], location: "", notes: "", markDiscrepancy: false,
  }), /abierta/);
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");

  const legacyDb = new DatabaseSync(":memory:");
  const legacyAdapter = {
    async execAsync(sql) { legacyDb.exec(sql); },
    async runAsync(sql, ...params) { return legacyDb.prepare(sql).run(...params); },
    async getFirstAsync(sql, ...params) { return legacyDb.prepare(sql).get(...params); },
    async getAllAsync(sql, ...params) { return legacyDb.prepare(sql).all(...params); },
    async withTransactionAsync(operation) {
      legacyDb.exec("BEGIN IMMEDIATE");
      try { await operation(); legacyDb.exec("COMMIT"); }
      catch (error) { legacyDb.exec("ROLLBACK"); throw error; }
    },
  };
  try {
    legacyDb.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE import_batches (id TEXT PRIMARY KEY NOT NULL);
      CREATE TABLE invoices (id TEXT PRIMARY KEY NOT NULL, uuid TEXT, source_batch_id TEXT);
      CREATE TABLE documents (id TEXT PRIMARY KEY NOT NULL);
      CREATE TABLE inventory_sessions (
        id TEXT PRIMARY KEY NOT NULL, sync_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
        source_type TEXT NOT NULL, status TEXT NOT NULL, expected_snapshot_json TEXT NOT NULL,
        expected_snapshot_sha256 TEXT NOT NULL, started_at_utc TEXT NOT NULL, closed_at_utc TEXT
      );
      CREATE TABLE inventory_expected_units (
        id TEXT PRIMARY KEY NOT NULL, session_id TEXT NOT NULL REFERENCES inventory_sessions(id),
        vin_normalized TEXT NOT NULL, make TEXT, model TEXT, model_year INTEGER, color TEXT, plates TEXT,
        UNIQUE(session_id, vin_normalized)
      );
      CREATE TABLE inventory_scans (
        id TEXT PRIMARY KEY NOT NULL, sync_id TEXT NOT NULL UNIQUE,
        session_id TEXT NOT NULL REFERENCES inventory_sessions(id),
        expected_unit_id TEXT REFERENCES inventory_expected_units(id), vin_normalized TEXT NOT NULL,
        result TEXT NOT NULL, observed_make TEXT, observed_model TEXT, observed_year INTEGER,
        observed_color TEXT, observed_plates TEXT, location TEXT, notes TEXT, scanned_at_utc TEXT NOT NULL,
        UNIQUE(session_id, vin_normalized)
      );
      PRAGMA user_version = 3;
    `);
    legacyDb.prepare(`INSERT INTO inventory_sessions
      (id, sync_id, name, source_type, status, expected_snapshot_json, expected_snapshot_sha256, started_at_utc)
      VALUES ('legacy-session', 'legacy-sync', 'Jornada previa', 'SYNTHETIC_DEMO', 'CLOSED', '[]', 'synthetic-hash', '2026-11-23T00:00:00.000Z')`).run();
    await migrateDatabase(legacyAdapter);
    assert.equal(legacyDb.prepare("PRAGMA user_version").get().user_version, 10);
    assert.equal(legacyDb.prepare("SELECT snapshot_sealed FROM inventory_sessions WHERE id = 'legacy-session'").get().snapshot_sealed, 1);
    await migrateDatabase(legacyAdapter);
    assert.throws(() => legacyDb.prepare("UPDATE inventory_sessions SET expected_snapshot_sha256 = 'changed' WHERE id = 'legacy-session'").run(), /immutable/);
  } finally {
    legacyDb.close();
  }
  console.log("PASS: migración sintética v2→v10; snapshot sellado; conciliación MATCH/DISCREPANCIA/FALTANTE/SOBRANTE; duplicado sin eventos/cola; cierre; reasignación manual e historial transaccional.");
} finally {
  Module._load = originalLoad;
  db.close();
}
