import * as Crypto from "expo-crypto";
import { File } from "expo-file-system";
import type { DocumentPickerAsset } from "expo-document-picker";
import type { SQLiteDatabase } from "expo-sqlite";
import { parseExcelControl, type ExcelControlRow } from "./excelControlParser";
import { readFirstWorksheet } from "./xlsxReader";

const MAX_EXCEL_FILE_BYTES = 15 * 1024 * 1024;
export type ExcelImportSummary = {
  batchId: string;
  sheetName: string;
  selectedRows: number;
  imported: number;
  matched: number;
  duplicates: number;
  skippedNonIncome: number;
  errors: number;
};
type ExcelIssue = { rowNumber: number; code: string; details: string; uuid?: string; candidateInvoiceId?: string };

function uuid() { return Crypto.randomUUID(); }
function normalize(value: string) { return value.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").toUpperCase(); }
function hex(bytes: Uint8Array) { return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(""); }
async function sha256(bytes: Uint8Array) {
  const stableBytes = new Uint8Array(bytes.byteLength);
  stableBytes.set(bytes);
  return hex(new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, stableBytes)));
}

async function queueOperation(db: SQLiteDatabase, now: string, key: string, entityType: string, entityId: string, payload: unknown) {
  await db.runAsync(
    `INSERT INTO sync_queue (id, idempotency_key, entity_type, entity_id, operation, payload_json, status, created_at_utc, updated_at_utc)
     VALUES (?, ?, ?, ?, 'UPSERT', ?, 'PENDIENTE', ?, ?)`,
    uuid(), key, entityType, entityId, JSON.stringify(payload), now, now,
  );
}

async function appendEvent(db: SQLiteDatabase, now: string, invoiceId: string, batchId: string, type: string, payload: Record<string, unknown>) {
  const eventId = uuid();
  const event = {
    id: eventId,
    sync_id: uuid(),
    entity_type: "invoice",
    entity_id: invoiceId,
    invoice_id: invoiceId,
    event_type: type,
    occurred_at_utc: now,
    payload_json: JSON.stringify({ ...payload, sourceBatchId: batchId }),
  };
  await db.runAsync(
    `INSERT INTO invoice_events (id, sync_id, entity_type, entity_id, invoice_id, event_type, occurred_at_utc, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    event.id, event.sync_id, event.entity_type, event.entity_id, event.invoice_id, event.event_type, event.occurred_at_utc, event.payload_json,
  );
  await queueOperation(db, now, `event:${eventId}`, "invoice_event", eventId, event);
}

async function saveIssue(db: SQLiteDatabase, batchId: string, asset: DocumentPickerAsset, issue: ExcelIssue, now: string) {
  const id = uuid();
  await db.runAsync(
    `INSERT INTO import_errors (id, batch_id, source_row, source_name, error_code, details, candidate_invoice_id, created_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    id, batchId, issue.rowNumber, asset.name.slice(0, 255), issue.code, issue.details, issue.candidateInvoiceId ?? null, now,
  );
  await queueOperation(db, now, `import_error:${id}`, "import_error", id, {
    id, batchId, rowNumber: issue.rowNumber, sourceName: asset.name, code: issue.code, details: issue.details,
    uuid: issue.uuid ?? null, candidateInvoiceId: issue.candidateInvoiceId ?? null,
  });
}

async function insertExcelInvoice(db: SQLiteDatabase, batchId: string, row: ExcelControlRow, now: string) {
  const id = uuid();
  const syncId = uuid();
  const supplierId = uuid();
  const supplierSyncId = uuid();
  const rfcNormalized = row.issuerRfc.toUpperCase();
  const nameNormalized = normalize(row.issuerName);
  const existingSupplier = await db.getFirstAsync<{ id: string }>("SELECT id FROM suppliers WHERE rfc_normalized = ?", rfcNormalized);
  await db.runAsync(
    `INSERT OR IGNORE INTO suppliers (id, sync_id, rfc, rfc_normalized, name, name_normalized, created_at_utc, updated_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    supplierId, supplierSyncId, row.issuerRfc, rfcNormalized, row.issuerName, nameNormalized, now, now,
  );
  const supplier = await db.getFirstAsync<{ id: string }>("SELECT id FROM suppliers WHERE rfc_normalized = ?", rfcNormalized);
  if (!supplier) throw new Error("No se pudo guardar el proveedor de una fila Excel.");
  const rule = await db.getFirstAsync<{ responsible_code: string }>(
    "SELECT responsible_code FROM classification_rules WHERE issuer_rfc_normalized = ? AND is_active = 1", rfcNormalized,
  );
  const period = row.invoiceDate.slice(0, 7);
  const invoice = {
    id,
    sync_id: syncId,
    uuid: row.uuid,
    supplier_id: supplier.id,
    source_batch_id: batchId,
    issuer_rfc: row.issuerRfc,
    issuer_name: row.issuerName,
    issuer_name_normalized: nameNormalized,
    invoice_date: row.invoiceDate,
    certification_date: row.certificationDate,
    issue_period: period,
    management_period: period,
    currency: "MXN",
    total_minor: row.totalMinor,
    cfdi_status: row.isCancelled ? "CANCELLED" : "UNKNOWN",
    administrative_status: "RECEIVED",
    responsible_code: rule?.responsible_code ?? "por_clasificar",
    responsible_source: rule ? "RULE" : "DEFAULT",
    cancellation_date: row.isCancelled ? row.cancellationDate : null,
    cancellation_detected_at_utc: row.isCancelled ? now : null,
    created_at_utc: now,
    updated_at_utc: now,
  };
  await db.runAsync(
    `INSERT INTO invoices (
      id, sync_id, uuid, supplier_id, source_batch_id, issuer_rfc, issuer_name, issuer_name_normalized,
      invoice_date, certification_date, issue_period, management_period, currency, total_minor, cfdi_status,
      administrative_status, responsible_code, responsible_source, cancellation_date,
      cancellation_detected_at_utc, created_at_utc, updated_at_utc
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    invoice.id, invoice.sync_id, invoice.uuid, invoice.supplier_id, invoice.source_batch_id, invoice.issuer_rfc,
    invoice.issuer_name, invoice.issuer_name_normalized, invoice.invoice_date, invoice.certification_date,
    invoice.issue_period, invoice.management_period, invoice.currency, invoice.total_minor, invoice.cfdi_status,
    invoice.administrative_status, invoice.responsible_code, invoice.responsible_source, invoice.cancellation_date,
    invoice.cancellation_detected_at_utc, invoice.created_at_utc, invoice.updated_at_utc,
  );
  await db.runAsync("INSERT INTO invoice_tracking (invoice_id, updated_at_utc) VALUES (?, ?)", id, now);
  if (!existingSupplier) await queueOperation(db, now, `supplier:${supplier.id}`, "supplier", supplier.id, { id: supplier.id, rfc: rfcNormalized, name: row.issuerName });
  await queueOperation(db, now, `invoice:${id}:excel:${batchId}`, "invoice", id, invoice);
  await appendEvent(db, now, id, batchId, "INVOICE_IMPORTED_FROM_EXCEL", { uuid: row.uuid, rowNumber: row.rowNumber, isCancelled: row.isCancelled });
}

async function matchExistingInvoice(db: SQLiteDatabase, batchId: string, invoice: {
  id: string; uuid: string; issuer_rfc: string; invoice_date: string; total_minor: number; cfdi_status: string; cancellation_date: string | null; cancellation_detected_at_utc: string | null;
}, row: ExcelControlRow, issues: ExcelIssue[], now: string) {
  const differences: string[] = [];
  if (invoice.issuer_rfc.toUpperCase() !== row.issuerRfc) differences.push("RFC emisor");
  if (invoice.invoice_date.slice(0, 10) !== row.invoiceDate.slice(0, 10)) differences.push("fecha de emisión");
  if (invoice.total_minor !== row.totalMinor) differences.push("total");
  if (differences.length) issues.push({ rowNumber: row.rowNumber, uuid: row.uuid, candidateInvoiceId: invoice.id, code: "EXCEL_XML_DIFIERE", details: `El UUID coincide, pero difieren ${differences.join(", ")}; se conservan los datos fiscales ya registrados.` });

  const newCancellationDate = row.isCancelled ? row.cancellationDate ?? invoice.cancellation_date : invoice.cancellation_date;
  const needsCancellationUpdate = row.isCancelled && (invoice.cfdi_status !== "CANCELLED" || newCancellationDate !== invoice.cancellation_date || !invoice.cancellation_detected_at_utc);
  if (needsCancellationUpdate) {
    await db.runAsync(
      `UPDATE invoices SET cfdi_status = 'CANCELLED', cancellation_date = ?,
         cancellation_detected_at_utc = COALESCE(cancellation_detected_at_utc, ?), updated_at_utc = ? WHERE id = ?`,
      newCancellationDate, now, now, invoice.id,
    );
    await queueOperation(db, now, `invoice:${invoice.id}:cancellation:${batchId}`, "invoice", invoice.id, {
      id: invoice.id, uuid: row.uuid, cfdiStatus: "CANCELLED", cancellationDate: newCancellationDate, updatedAtUtc: now,
    });
  }
  await appendEvent(db, now, invoice.id, batchId, needsCancellationUpdate ? "CFDI_CANCELLATION_REPORTED_BY_EXCEL" : "INVOICE_MATCHED_TO_EXCEL", {
    uuid: row.uuid, rowNumber: row.rowNumber, cancellationDate: newCancellationDate, differences,
  });
}

export async function importExcelControl(db: SQLiteDatabase, asset: DocumentPickerAsset): Promise<ExcelImportSummary> {
  if (!/\.xlsx$/i.test(asset.name)) throw new Error("La importación de control requiere un archivo .xlsx; los libros .xls antiguos no se admiten todavía.");
  const file = new File(asset.uri);
  const declaredSize = file.size ?? asset.size ?? 0;
  if (declaredSize <= 0) throw new Error("El archivo Excel está vacío o no se puede leer.");
  if (declaredSize > MAX_EXCEL_FILE_BYTES) throw new Error("El archivo Excel supera el límite local de 15 MB.");
  const bytes = await file.bytes();
  if (bytes.byteLength !== declaredSize) throw new Error("El tamaño leído no coincide con el tamaño del archivo.");
  const sourceHash = await sha256(bytes);
  const sheet = readFirstWorksheet(bytes);
  const parsed = parseExcelControl(sheet.rows, sheet.name);
  const batchId = uuid();
  const now = new Date().toISOString();
  const issues: ExcelIssue[] = parsed.issues.map((issue) => ({ ...issue }));
  let imported = 0;
  let matched = 0;

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO import_batches (id, sync_id, source_type, source_name, source_sha256, started_at_utc, completed_at_utc, status, summary_json)
       VALUES (?, ?, 'EXCEL', ?, ?, ?, ?, 'IN_PROGRESS', '{}')`,
      batchId, uuid(), asset.name.slice(0, 255), sourceHash, now, now,
    );

    for (const row of parsed.rows) {
      const existing = await db.getFirstAsync<{
        id: string; uuid: string; issuer_rfc: string; invoice_date: string; total_minor: number;
        cfdi_status: string; cancellation_date: string | null; cancellation_detected_at_utc: string | null;
      }>(
        `SELECT id, uuid, issuer_rfc, invoice_date, total_minor, cfdi_status, cancellation_date, cancellation_detected_at_utc
         FROM invoices WHERE uuid = ?`, row.uuid,
      );
      if (existing) {
        await matchExistingInvoice(db, batchId, existing, row, issues, now);
        matched += 1;
      } else {
        await insertExcelInvoice(db, batchId, row, now);
        imported += 1;
      }
    }

    const summary = {
      sheetName: parsed.sheetName,
      selectedRows: parsed.rows.length + parsed.issues.length + parsed.skippedTypes + parsed.duplicates,
      imported,
      matched,
      duplicates: parsed.duplicates,
      skippedNonIncome: parsed.skippedTypes,
      errors: issues.length,
    };
    for (const issue of issues) await saveIssue(db, batchId, asset, issue, now);
    const status = issues.length ? "COMPLETED_WITH_ERRORS" : "COMPLETED";
    await db.runAsync(
      "UPDATE import_batches SET completed_at_utc = ?, status = ?, summary_json = ? WHERE id = ?",
      new Date().toISOString(), status, JSON.stringify(summary), batchId,
    );
    await queueOperation(db, now, `import_batch:${batchId}`, "import_batch", batchId, { id: batchId, sourceType: "EXCEL", sourceHash, summary });
  });

  return {
    batchId,
    sheetName: parsed.sheetName,
    selectedRows: parsed.rows.length + parsed.issues.length + parsed.skippedTypes + parsed.duplicates,
    imported,
    matched,
    duplicates: parsed.duplicates,
    skippedNonIncome: parsed.skippedTypes,
    errors: issues.length,
  };
}
