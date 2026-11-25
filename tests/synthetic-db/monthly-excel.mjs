import assert from "node:assert/strict";
import { createHash, randomUUID, webcrypto } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const Module = require("node:module");
const XLSX = require("xlsx");
const inputs = new Map();

// Run the application's workbook reader, fiscal parser, migrations and repository.
// Only the native file and crypto interfaces are replaced for this Node test.
require.extensions[".ts"] = (loaded, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  loaded._compile(outputText, filename);
};
const originalLoad = Module._load;
Module._load = function (name, ...args) {
  if (name === "expo-file-system") {
    return { File: class {
      constructor(uri) { this.contents = inputs.get(uri); }
      get size() { return this.contents.length; }
      async bytes() { return this.contents; }
    } };
  }
  if (name === "expo-crypto") return { randomUUID, CryptoDigestAlgorithm: { SHA256: "SHA-256" }, digest: (alg, bytes) => webcrypto.subtle.digest(alg, bytes) };
  return originalLoad.call(this, name, ...args);
};

const { migrateDatabase } = require("../../src/features/database/migrations.ts");
const { importExcelControl } = require("../../src/features/importer/excelImportRepository.ts");
const db = new DatabaseSync(":memory:");
async function transaction(operation) {
  db.exec("BEGIN IMMEDIATE");
  try { await operation(adapter); db.exec("COMMIT"); }
  catch (error) { db.exec("ROLLBACK"); throw error; }
}
const adapter = {
  execAsync: async (sql) => db.exec(sql),
  runAsync: async (sql, ...args) => db.prepare(sql).run(...args),
  getFirstAsync: async (sql, ...args) => db.prepare(sql).get(...args),
  getAllAsync: async (sql, ...args) => db.prepare(sql).all(...args),
  withTransactionAsync: transaction,
  withExclusiveTransactionAsync: transaction,
};

const uid = (n) => `10000000-0000-4000-9000-${String(n).padStart(12, "0")}`;
function invoice(n, total = 100, status = "Vigente") {
  return [uid(n), "AAA010101AAA", "Proveedor ficticio", "", "", "", "2026-11-01 08:09:10", "", total, "Ingreso", status, ""];
}
function workbook(name, rows) {
  const header = ["UUID", "RFC Emisor", "Nombre Emisor", "", "", "", "Fecha emisión", "", "Total", "Tipo CFDI", "Estatus", ""];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([header, ...rows]), "Noviembre");
  const bytes = XLSX.write(book, { type: "buffer", bookType: name.endsWith(".xls") ? "biff8" : "xlsx" });
  const uri = `memory:${name}`;
  inputs.set(uri, bytes);
  return { name, uri, size: bytes.length };
}
const get = (sql, ...args) => db.prepare(sql).get(...args);
const run = (sql, ...args) => db.prepare(sql).run(...args);
const byUuid = (n) => get("SELECT * FROM invoices WHERE uuid=?", uid(n));
const totalChanges = () => get("SELECT total_changes() AS n").n;
const counts = () => ["suppliers","invoices","invoice_tracking","import_batches","import_errors","invoice_events","sync_queue"]
  .map((table) => get(`SELECT COUNT(*) AS n FROM ${table}`).n);

try {
  await migrateDatabase(adapter);
  const first = workbook("primer-corte.xlsx", [invoice(1), invoice(2), invoice(3)]);
  const oldHash = createHash("sha256").update(inputs.get(first.uri)).digest("hex");
  run(`INSERT INTO import_batches(id,sync_id,source_type,source_name,source_sha256,started_at_utc,status,summary_json)
       VALUES ('antiguo','s-antiguo','EXCEL','demo.xlsx',?,'2026-11-01','COMPLETED',?)`, oldHash, JSON.stringify({ skippedNonIncome: 3 }));
  const [one, two] = await Promise.all([importExcelControl(adapter, first), importExcelControl(adapter, first)]);
  assert.equal(one.batchId, two.batchId);
  assert.notEqual(one.batchId, "antiguo");
  assert.deepEqual([one.alreadyImported, two.alreadyImported].sort(), [false, true]);
  assert.equal(one.imported, 3);
  assert.equal(get("SELECT COUNT(*) AS n FROM import_batches").n, 2);
  const repeatedAt = totalChanges();
  const renamed = await importExcelControl(adapter, { ...first, name: "nuevo-nombre.xlsx" });
  assert.equal(renamed.batchId, one.batchId);
  assert.equal(renamed.alreadyImported, true);
  assert.equal(totalChanges(), repeatedAt);

  const a = byUuid(1).id;
  run("UPDATE invoices SET responsible_source='MANUAL',responsible_id=(SELECT id FROM responsibles WHERE is_mine=1), administrative_status='REGISTERED' WHERE id=?", a);
  run("UPDATE invoice_tracking SET has_accounting_entry=1,accounting_entry_number='DEMO',purchase_order_status='FOUND' WHERE invoice_id=?", a);
  db.exec(`INSERT INTO payments(id,sync_id,amount_minor,confirmation_status,created_at_utc,updated_at_utc)
           VALUES('p','ps',2500,'CONFIRMED','2026-11-01','2026-11-01');
           INSERT INTO documents(id,sync_id,original_name,size_bytes,local_uri,added_at_utc)
           VALUES('xml','sx','sintetico.xml',40,'memory:demo','2026-11-01');`);
  run("INSERT INTO payment_allocations(id,sync_id,payment_id,invoice_id,amount_minor,is_confirmed,created_at_utc) VALUES('al','als','p',?,2500,1,'2026-11-01')", a);
  run("INSERT INTO invoice_files(invoice_id,document_id,file_kind) VALUES(?,'xml','XML')", a);
  const absentBefore = byUuid(2);
  const conflictingBefore = byUuid(3);
  const eventCount = get("SELECT COUNT(*) n FROM invoice_events").n;

  // Re-download contains an explicit cancellation, a conflicting cancellation,
  // a new invoice, and omits an existing one.
  const next = workbook("segundo-corte.xls", [invoice(1,100,0), invoice(3,99,0), invoice(4)]);
  const update = await importExcelControl(adapter, next);
  assert.deepEqual([update.imported,update.matched,update.updatedCancellations,update.errors], [1,2,1,1]);
  assert.deepEqual(byUuid(2), absentBefore);
  assert.deepEqual(byUuid(3), conflictingBefore);
  assert.equal(byUuid(1).id, a);
  assert.equal(byUuid(1).cfdi_status, "CANCELLED");
  assert.equal(byUuid(1).administrative_status, "REGISTERED");
  assert.equal(byUuid(1).responsible_source, "MANUAL");
  assert.equal(byUuid(1).responsible_id, get("SELECT id FROM responsibles WHERE is_mine=1").id);
  assert.equal(get("SELECT accounting_entry_number FROM invoice_tracking WHERE invoice_id=?", a).accounting_entry_number, "DEMO");
  assert.equal(get("SELECT paid_minor FROM invoice_payment_summary WHERE invoice_id=?", a).paid_minor, 2500);
  assert.equal(get("SELECT document_id FROM invoice_files WHERE invoice_id=?", a).document_id, "xml");
  assert.equal(get("SELECT candidate_invoice_id FROM import_errors WHERE batch_id=?",update.batchId).candidate_invoice_id, conflictingBefore.id);
  assert.equal(get("SELECT COUNT(*) n FROM invoice_events").n, eventCount + 2);
  assert.equal(get(`SELECT COUNT(*) n FROM invoice_events e LEFT JOIN sync_queue q
    ON q.entity_type='invoice_event' AND q.entity_id=e.id WHERE q.id IS NULL`).n, 0);
  assert.equal(get("SELECT count(*) n FROM sync_queue WHERE entity_id=? AND entity_type='import_batch'",update.batchId).n, 1);
  const beforeRepeat = totalChanges();
  assert.equal((await importExcelControl(adapter, next)).alreadyImported, true);
  assert.equal(totalChanges(), beforeRepeat);

  // A different file with the original active status cannot undo a cancellation.
  const stale = workbook("tercer-corte.xlsx", [invoice(4), invoice(1)]);
  const unchangedAt = get("SELECT COUNT(*) n FROM invoice_events").n;
  const staleSummary = await importExcelControl(adapter, stale);
  assert.deepEqual([staleSummary.imported,staleSummary.matched,staleSummary.updatedCancellations], [0,2,0]);
  assert.equal(byUuid(1).cfdi_status, "CANCELLED");
  assert.equal(get("SELECT COUNT(*) n FROM invoice_events").n, unchangedAt);

  const last = workbook("cuarto-corte.xls", [invoice(5)]);
  const beforeFailure = counts();
  db.exec(`CREATE TRIGGER synthetic_failure BEFORE INSERT ON sync_queue
            WHEN NEW.entity_type='import_batch' BEGIN SELECT RAISE(ABORT,'fallo sintetico'); END;`);
  await assert.rejects(importExcelControl(adapter, last), /fallo sintetico/);
  assert.deepEqual(counts(), beforeFailure);
  assert.equal(byUuid(5), undefined);
  db.exec("DROP TRIGGER synthetic_failure");
  assert.equal((await importExcelControl(adapter, last)).imported, 1);
  assert.equal(get("PRAGMA integrity_check").integrity_check, "ok");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  console.log("PASS Excel mensual: XLS/XLSX, lector histórico, SHA-256, concurrencia, conciliación por UUID, ausencias, cancelación y conflictos, vínculos, rollback y reintento.");
} finally {
  db.close();
  Module._load = originalLoad;
  delete require.extensions[".ts"];
}
