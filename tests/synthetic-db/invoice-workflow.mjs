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
const { getInvoicePayments, invoicesWithPaidMinorSql, markInvoiceSentToPayment, recordInvoicePayment, reverseInvoicePayment } =
  require("../../src/features/database/invoicePaymentRepository.ts");
const { listHomePeriods, getHomePeriod } = require("../../src/features/database/homePeriodRepository.ts");
const { pendingInvoiceFilters } = require("../../src/features/database/invoicePendingFilters.ts");
const { validPeriodKey } = require("../../src/features/database/periodLabels.ts");
const { countPendingClosingChecks, ensureClosingChecklist, getClosingChecklist, setClosingCheckCompleted } =
  require("../../src/features/database/closingRepository.ts");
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
  getAllAsync: async (sql, ...args) => db.prepare(sql).all(...args),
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
seed.run("payment", "payment", "USD", 10000);
seed.run("cancelled-payment", "cancelled-payment", "MXN", 10000);
db.exec("UPDATE invoices SET cfdi_status = 'CANCELLED' WHERE id = 'cancelled-payment'");
const paymentInput = { date: "2024-02-29", amountMinor: 3000, method: "Transferencia", reference: "FICT-123" };
await assert.rejects(recordInvoicePayment(adapter, "payment", { ...paymentInput, date: "2026-02-29" }), /fecha/);
await assert.rejects(recordInvoicePayment(adapter, "payment", { ...paymentInput, amountMinor: 0 }), /cero/);
await assert.rejects(recordInvoicePayment(adapter, "cancelled-payment", paymentInput), /disponible/);
await assert.rejects(markInvoiceSentToPayment(adapter, "cancelled-payment"), /saldo/);
db.exec(`INSERT INTO invoice_tracking (invoice_id, has_accounting_entry, accounting_entry_number, updated_at_utc)
  VALUES ('payment', 1, 'POL-FICT', '2024-02-29')`);
await markInvoiceSentToPayment(adapter, "payment");
await markInvoiceSentToPayment(adapter, "payment");
assert.equal(db.prepare("SELECT accounting_entry_number FROM invoice_tracking WHERE invoice_id = 'payment'").get().accounting_entry_number, "POL-FICT");
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM invoice_events WHERE event_type = 'INVOICE_SENT_TO_PAYMENT'").get().n, 1);
assert.equal((await getInvoicePayments(adapter, "payment")).overview.paid_minor, 0);

await recordInvoicePayment(adapter, "payment", paymentInput);
const partial = await getInvoicePayments(adapter, "payment");
assert.equal(partial.overview.paid_minor, 3000);
assert.equal(partial.overview.sent_to_payment, 1);
assert.equal(partial.history[0].currency, "USD");
assert.equal(partial.history[0].bank_reference, "FICT-123");
await assert.rejects(recordInvoicePayment(adapter, "payment", { ...paymentInput, amountMinor: 7001 }), /supera/);

db.exec(`CREATE TRIGGER fail_payment_queue BEFORE INSERT ON sync_queue WHEN NEW.entity_type = 'payment_allocation'
  BEGIN SELECT RAISE(ABORT, 'Fallo de escritura ficticio'); END`);
await assert.rejects(recordInvoicePayment(adapter, "payment", { ...paymentInput, amountMinor: 7000 }), /Fallo de escritura/);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM payments").get().n, 1);
assert.equal((await getInvoicePayments(adapter, "payment")).overview.paid_minor, 3000);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sync_queue WHERE entity_type = 'payment'").get().n, 1);
db.exec("DROP TRIGGER fail_payment_queue");
await recordInvoicePayment(adapter, "payment", { ...paymentInput, amountMinor: 7000 });
assert.equal((await getInvoicePayments(adapter, "payment")).overview.paid_minor, 10000);
await assert.rejects(recordInvoicePayment(adapter, "payment", { ...paymentInput, amountMinor: 1 }), /supera/);
await assert.rejects(reverseInvoicePayment(adapter, "payment", partial.history[0].id, " "), /motivo/);
await assert.rejects(reverseInvoicePayment(adapter, "cancelled-payment", partial.history[0].id, "Factura incorrecta"), /disponible/);
await reverseInvoicePayment(adapter, "payment", partial.history[0].id, "Captura duplicada ficticia");
await assert.rejects(reverseInvoicePayment(adapter, "payment", partial.history[0].id, "Segundo intento"), /disponible/);
const reopened = await getInvoicePayments(adapter, "payment");
assert.equal(reopened.overview.paid_minor, 7000);
assert.equal(reopened.history.find((item) => item.id === partial.history[0].id).can_reverse, 0);
assert.equal(reopened.history.find((item) => item.payment_kind === "REVERSAL").observations, "Captura duplicada ficticia");
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM invoice_events WHERE event_type = 'PAYMENT_REVERSED' AND payment_id IS NOT NULL").get().n, 1);
assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
console.log("PASS pagos: envío local, abono, liquidación, sobrepago, corrección con motivo, canceladas, rollback e historial.");

for (const id of ["home-ready", "home-paid", "home-returned", "home-cancelled", "home-reversed", "home-next"]) {
  seed.run(id, id, "MXN", 5000);
}
db.exec(`
  UPDATE invoices SET management_period = '2026-09' WHERE id GLOB 'home-*';
  UPDATE invoices SET administrative_status = 'REGISTERED' WHERE id IN ('home-ready', 'home-paid');
  UPDATE invoices SET returned_at_utc = '2026-09-30' WHERE id = 'home-returned';
  UPDATE invoices SET cfdi_status = 'CANCELLED' WHERE id = 'home-cancelled';
  UPDATE invoices SET reversed_at_utc = '2026-09-30' WHERE id = 'home-reversed';
  UPDATE invoices SET management_period = '2026-10' WHERE id = 'home-next';
  INSERT INTO invoice_tracking (invoice_id, has_accounting_entry, updated_at_utc)
    VALUES ('home-ready', 1, '2026-09-30');
  INSERT INTO invoice_files (invoice_id, document_id, file_kind)
    VALUES ('home-ready', 'one', 'XML'), ('home-ready', 'two', 'XML');
`);
await recordInvoicePayment(adapter, "home-paid", { date: "2024-02-29", amountMinor: 5000 });
const expectedHome = { period: "2026-09", invoice_count: 4, accounting_total: 2, registered: 1,
  pending_order: 2, in_payment: 0, paid: 1, with_xml: 1 };
const getMonth = (month) => getHomePeriod(adapter, month);
assert.equal((await listHomePeriods(adapter)).find((row) => row.period === "2026-09").invoice_count, 4);
assert.equal((await getHomePeriod(adapter, "2099-01")).invoice_count, 0);
assert.deepEqual(await getMonth("2026-09"), expectedHome);
assert.deepEqual(await getMonth("2026-10"), { ...expectedHome, period: "2026-10", invoice_count: 1,
  accounting_total: 1, registered: 0, pending_order: 1, in_payment: 0, paid: 0, with_xml: 0 });
await markInvoiceSentToPayment(adapter, "home-ready");
assert.deepEqual(await getMonth("2026-09"), { ...expectedHome, in_payment: 1 });
db.exec("UPDATE invoice_tracking SET purchase_order_status = 'FOUND' WHERE invoice_id = 'home-ready'");
assert.deepEqual(await getMonth("2026-09"), { ...expectedHome, pending_order: 1, in_payment: 1 });
const idsForShortcut = (shortcut, period) => db.prepare(`
  SELECT i.id FROM ${invoicesWithPaidMinorSql} i LEFT JOIN invoice_tracking t ON t.invoice_id = i.id
  WHERE i.reversed_at_utc IS NULL AND i.management_period = ? AND (${pendingInvoiceFilters[shortcut].sql}) ORDER BY i.id
`).all(period).map((row) => row.id);
assert.deepEqual(idsForShortcut("registro", "2026-09"), ["home-paid"]);
assert.deepEqual(idsForShortcut("oc", "2026-09"), ["home-paid"]);
assert.deepEqual(idsForShortcut("pago", "2026-09"), ["home-ready"]);
assert.deepEqual(idsForShortcut("pago", "2026-10"), []);
assert.equal(validPeriodKey("2026-09"), "2026-09");
assert.equal(validPeriodKey("2026-13"), undefined);
assert.equal(validPeriodKey(["2026-09"]), undefined);
const closingMonth = "2030-01";
const pendingCount = await countPendingClosingChecks(adapter, closingMonth);
assert.ok(pendingCount > 0);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM periods WHERE period_key = ?").get(closingMonth).n, 0);
await ensureClosingChecklist(adapter, closingMonth);
const closingChecks = await getClosingChecklist(adapter, closingMonth);
assert.equal(closingChecks.length, pendingCount);
await setClosingCheckCompleted(adapter, closingChecks[0], true);
assert.equal(await countPendingClosingChecks(adapter, closingMonth), pendingCount - 1);
assert.equal(await countPendingClosingChecks(adapter, "2030-02"), pendingCount);
console.log("PASS Inicio: periodos, avance, OC, pagos en proceso, XML sin duplicar y tareas de cierre sin escrituras al consultar.");

db.close();

console.log("PASS: devolución con motivo, lectura de importes, límites ±$1.00/±$1.01, confirmación, moneda y reversión transaccional.");
