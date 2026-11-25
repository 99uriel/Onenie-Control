import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const Module = require("node:module");
require.extensions[".ts"] = (loaded, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  loaded._compile(outputText, filename);
};
const originalLoad = Module._load;
Module._load = function (name, ...args) {
  if (name === "expo-crypto") return { randomUUID };
  return originalLoad.call(this, name, ...args);
};

const { migrateDatabase } = require("../../src/features/database/migrations.ts");
const { compareOrderTotal, returnInvoice, savePurchaseOrder, getPurchaseOrder } =
  require("../../src/features/database/invoiceWorkflowRepository.ts");
const { extractOrderAmounts, parseMxnAmount } = require("../../src/features/purchase-orders/orderAmounts.ts");
const db = new DatabaseSync(":memory:");
const transaction = async (operation) => {
  db.exec("BEGIN IMMEDIATE");
  try { await operation(adapter); db.exec("COMMIT"); }
  catch (error) { db.exec("ROLLBACK"); throw error; }
};
const adapter = {
  execAsync: async (sql) => db.exec(sql),
  runAsync: async (sql, ...args) => db.prepare(sql).run(...args),
  getFirstAsync: async (sql, ...args) => db.prepare(sql).get(...args) ?? null,
  withTransactionAsync: transaction,
  withExclusiveTransactionAsync: transaction,
};

const pdfLines = ["ORDEN FICTICIA 001 - MXN", "Subtotal: $1,000.00", "IVA: $160.00", "Retenciones: $10.00", "Total: $1,150.00"];
const pdfText = process.argv[3] ? fs.readFileSync(process.argv[3], "utf8").replace(/^\uFEFF/, "") : pdfLines.join("\n");
if (process.argv[2]) {
  // Generate a simple digital PDF with real text, including offsets for its cross-reference table.
  const stream = "BT /F1 14 Tf 72 740 Td 22 TL\n" + pdfLines.map((line) => `(${line}) Tj T*`).join("\n") + "\nET\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  fs.writeFileSync(process.argv[2], pdf);
}

const extracted = extractOrderAmounts([pdfText]);
assert.deepEqual(extracted, { base: 100000, taxes: 16000, withholdings: 1000, total: 115000 });
assert.equal(extractOrderAmounts(["TOTAL\nMXN $1,150.00"]).total, 115000);
assert.equal(extractOrderAmounts([pdfText, "Total: 1151.00"]).total, null);
assert.equal(extractOrderAmounts(["Subtotal: 1150.00"]).total, null);
assert.throws(() => parseMxnAmount("1.001"), /punto decimal/);

await migrateDatabase(adapter);
const seed = db.prepare(`INSERT INTO invoices (id, sync_id, issuer_rfc, issuer_name, issuer_name_normalized,
  invoice_date, issue_period, management_period, currency, total_minor, created_at_utc, updated_at_utc)
  VALUES (?, ?, 'FIC010101AAA', 'Proveedor ficticio', 'proveedor ficticio',
    '2026-11-24', '2026-11', '2026-11', ?, ?, '2026-11-24', '2026-11-24')`);
for (const [id, currency, amount] of [["return", "MXN", 10000], ["limit", "MXN", 114900], ["over", "MXN", 114899], ["foreign", "USD", 114900]]) {
  seed.run(id, id, currency, amount);
}
await assert.rejects(returnInvoice(adapter, "return", "   "), /motivo/);
await returnInvoice(adapter, "return", "  Corregir concepto  ");
await assert.rejects(returnInvoice(adapter, "return", "Segundo intento"), /disponible/);
assert.equal(db.prepare("SELECT returned_reason FROM invoices WHERE id = 'return'").get().returned_reason, "Corregir concepto");
assert.equal(db.prepare("SELECT event_type FROM invoice_events WHERE invoice_id = 'return'").get().event_type, "INVOICE_RETURNED");

for (const sign of [1, -1]) {
  assert.equal(compareOrderTotal(115000, 115000 + sign * 100).requiresConfirmation, false);
  assert.equal(compareOrderTotal(115000, 115000 + sign * 101).requiresConfirmation, true);
}
const document = (id) => ({ id, name: "oc-ficticia.pdf", uri: `file:///ficticio/${id}.pdf`, sha256: "a".repeat(64), size: 80 });
await savePurchaseOrder(adapter, "limit", document("one"), extracted, 114900, false);
await assert.rejects(savePurchaseOrder(adapter, "over", document("two"), extracted, 114899, false), /Confirma/);
await assert.rejects(savePurchaseOrder(adapter, "over", document("two"), extracted, 114900, true), /cambió/);
await assert.rejects(savePurchaseOrder(adapter, "foreign", document("foreign"), extracted, 114900, false), /MXN/);

db.exec("CREATE TRIGGER reject_queue BEFORE INSERT ON sync_queue BEGIN SELECT RAISE(ABORT, 'cola ficticia'); END;");
await assert.rejects(savePurchaseOrder(adapter, "over", document("two"), extracted, 114899, true), /cola ficticia/);
assert.equal(await getPurchaseOrder(adapter, "over"), null);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM documents").get().n, 1);
db.exec("DROP TRIGGER reject_queue;");
await savePurchaseOrder(adapter, "over", document("two"), extracted, 114899, true);
assert.equal((await getPurchaseOrder(adapter, "over")).confirmed, 1);
assert.equal((await getPurchaseOrder(adapter, "limit")).confirmed, 0);
assert.equal(db.prepare("SELECT purchase_order_status FROM invoice_tracking WHERE invoice_id = 'over'").get().purchase_order_status, "FOUND");
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sync_queue").get().n, 5);
assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
db.close();

console.log("PASS: devolución con motivo, lectura de importes, límites ±$1.00/±$1.01, confirmación, moneda y reversión transaccional.");
