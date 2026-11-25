import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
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
    return {
      Paths: { document: "memory" },
      Directory: class {
        constructor(...parts) { this.uri = parts.join("/"); }
        create() {}
      },
      File: class {
        constructor(parent, name) { this.uri = name ? `${parent.uri}/${name}` : parent; }
        get exists() { return inputs.has(this.uri); }
        get size() { return inputs.get(this.uri)?.length ?? 0; }
        async bytes() { return inputs.get(this.uri); }
        async text() { return Buffer.from(await this.bytes()).toString(); }
        copy(file) { inputs.set(file.uri, inputs.get(this.uri)); }
        delete() { inputs.delete(this.uri); }
      },
    };
  }
  if (name === "expo-crypto") return { randomUUID, CryptoDigestAlgorithm: { SHA256: "SHA-256" }, digest: (alg, bytes) => webcrypto.subtle.digest(alg, bytes) };
  return originalLoad.call(this, name, ...args);
};

const { migrateDatabase } = require("../../src/features/database/migrations.ts");
const { importExcelControl } = require("../../src/features/importer/excelImportRepository.ts");
const { importCfdiXmlFiles } = require("../../src/features/importer/invoiceImportRepository.ts");
const { getImportResults, listImportBatches, reverseImportBatch } = require("../../src/features/importer/importReviewRepository.ts");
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
  await assert.rejects(reverseImportBatch(adapter, "antiguo", "Histórico"), /anterior/);
  await assert.rejects(reverseImportBatch(adapter, one.batchId, "Proteger seguimiento"), /seguimiento/);
  await assert.rejects(reverseImportBatch(adapter, update.batchId, "Proteger cancelación"), /actualizó/);
  const existingResults = await getImportResults(adapter, update.batchId, "EXCEL_EXISTING");
  assert.deepEqual(existingResults.map((row) => row.kind), ["UPDATED", "ERROR"]);
  const errors = await getImportResults(adapter, update.batchId, "ERROR");
  assert.deepEqual(errors.map((row) => [row.sourceRow, row.errorCode, row.invoiceId]), [[3, "EXCEL_XML_DIFIERE", conflictingBefore.id]]);

  const omitted = invoice(6);
  omitted[9] = "P";
  const reversible = workbook("reversible.xls", [invoice(7), invoice(7), omitted]);
  const inserted = await importExcelControl(adapter, reversible);
  assert.deepEqual((await getImportResults(adapter, inserted.batchId, null)).map((row) => row.kind), ["CREATED", "DUPLICATE", "SKIPPED"]);
  const archivedId = byUuid(7).id;
  await assert.rejects(reverseImportBatch(adapter, inserted.batchId, "  "), /motivo/);
  db.exec(`CREATE TRIGGER synthetic_reversal_failure BEFORE INSERT ON sync_queue
    WHEN NEW.payload_json LIKE '%IMPORT_BATCH_REVERSED%' BEGIN SELECT RAISE(ABORT,'reversion fallida'); END;`);
  await assert.rejects(reverseImportBatch(adapter, inserted.batchId, "Lote equivocado"), /reversion fallida/);
  assert.equal(byUuid(7).reversed_at_utc, null);
  db.exec("DROP TRIGGER synthetic_reversal_failure");
  await reverseImportBatch(adapter, inserted.batchId, "  Lote equivocado  ");
  assert.ok(byUuid(7).reversed_at_utc);
  assert.equal((await getImportResults(adapter, inserted.batchId, "CREATED"))[0].invoiceId, null);
  assert.equal((await listImportBatches(adapter)).find((batch) => batch.id === inserted.batchId).reversal_reason, "Lote equivocado");
  const event = get("SELECT payload_json FROM invoice_events WHERE event_type='IMPORT_BATCH_REVERSED'");
  assert.deepEqual(JSON.parse(event.payload_json), {
    batchId: inserted.batchId, reason: "Lote equivocado", invoices: [{ id: archivedId, uuid: uid(7) }],
  });
  await assert.rejects(reverseImportBatch(adapter, inserted.batchId, "Repetida"), /ya se revirtió/);
  const reused = await importExcelControl(adapter, reversible);
  assert.equal(reused.imported, 1);
  assert.notEqual(reused.batchId, inserted.batchId);
  const reusedId = get("SELECT id FROM invoices WHERE uuid=? AND reversed_at_utc IS NULL", uid(7)).id;
  assert.notEqual(reusedId, archivedId);
  await importExcelControl(adapter, workbook("acumulado-nuevo.xls", [invoice(7), invoice(8)]));
  await assert.rejects(reverseImportBatch(adapter, reused.batchId, "Otro lote usa este UUID"), /referencias/);

  const demoXml = fs.readFileSync(new URL("../synthetic-cfdi/factura-01.xml", import.meta.url), "utf8");
  const now = new Date();
  const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const xml = { uri: "memory:qa.xml", name: "qa.xml" };
  const corrupted = { uri: "memory:invalido.xml", name: "invalido.xml" };
  inputs.set(xml.uri, Buffer.from(demoXml.replaceAll(/2026-11-(\d{2})/g, period + "-$1")));
  inputs.set(corrupted.uri, Buffer.from("<invalido>"));
  const xmlBatch = await importCfdiXmlFiles(adapter, [xml, xml, corrupted]);
  assert.deepEqual([xmlBatch.imported, xmlBatch.duplicates, xmlBatch.rejected], [1,1,1]);
  const xmlResults = await getImportResults(adapter, xmlBatch.batchId, null);
  assert.deepEqual(xmlResults.map((row) => row.kind).sort(), ["CREATED", "DUPLICATE", "ERROR"]);
  const xmlId = xmlResults.find((row) => row.kind === "CREATED").invoiceId;
  assert.deepEqual((await getImportResults(adapter, xmlBatch.batchId, "XML_SAVED")).map((row) => row.invoiceId), [xmlId]);
  assert.equal(xmlResults.find((row) => row.kind === "DUPLICATE").invoiceId, xmlId);
  const xmlDocument = get("SELECT document_id FROM invoice_files WHERE invoice_id=?", xmlId).document_id;
  await reverseImportBatch(adapter, xmlBatch.batchId, "Importación ficticia");
  assert.equal(get("SELECT document_id FROM invoice_files WHERE invoice_id=?", xmlId).document_id, xmlDocument);
  assert.equal((await importCfdiXmlFiles(adapter, [xml])).imported, 1);
  const excelOrigin = await importExcelControl(adapter, workbook("origen-xml.xls", [invoice(9)]));
  const attachment = { uri: "memory:adjunto.xml", name: "adjunto.xml" };
  inputs.set(attachment.uri, Buffer.from(Buffer.from(inputs.get(xml.uri)).toString().replace("11111111-1111-4111-8111-111111111111", uid(9))));
  const attachedBatch = await importCfdiXmlFiles(adapter, [attachment]);
  assert.equal((await getImportResults(adapter, attachedBatch.batchId, "XML_SAVED"))[0].kind, "ATTACHED");
  assert.equal(byUuid(9).source_batch_id, attachedBatch.batchId);
  await assert.rejects(reverseImportBatch(adapter, excelOrigin.batchId, "Proteger XML asociado"), /seguimiento/);
  await assert.rejects(reverseImportBatch(adapter, attachedBatch.batchId, "Proteger factura previa"), /actualizó/);

  const paginated = await importExcelControl(adapter, workbook("varias-paginas.xlsx", Array(55).fill(omitted)));
  assert.equal((await getImportResults(adapter, paginated.batchId, "SKIPPED", 0)).length, 51);
  assert.deepEqual((await getImportResults(adapter, paginated.batchId, "SKIPPED", 1)).map((row) => row.sourceRow), [52, 53, 54, 55, 56]);

  assert.equal(get("PRAGMA integrity_check").integrity_check, "ok");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  console.log("PASS Excel mensual: XLS/XLSX, lector histórico, SHA-256, concurrencia, conciliación por UUID, ausencias, cancelación y conflictos, vínculos, rollback y reintento. PASS historial y reversión Excel/XML, trazabilidad y protección de dependencias.");
} finally {
  db.close();
  Module._load = originalLoad;
  delete require.extensions[".ts"];
}
