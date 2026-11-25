import * as Crypto from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";

export type ResultKind = "CREATED" | "MATCHED" | "UPDATED" | "ATTACHED" | "DUPLICATE" | "SKIPPED" | "ERROR";
export type ResultFilter = ResultKind | "XML_SAVED" | "EXCEL_EXISTING";
type ImportResult = {
  kind: ResultKind;
  invoiceId?: string;
  sourceRow?: number;
  sourceName?: string;
  uuid?: string;
  details?: string;
};

export function addImportResult(db: SQLiteDatabase, batchId: string, result: ImportResult) {
  return db.runAsync(
    `INSERT INTO import_results (batch_id, kind, invoice_id, source_row, source_name, uuid, details)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    batchId, result.kind, result.invoiceId ?? null, result.sourceRow ?? null, result.sourceName?.slice(0, 255) ?? null,
    result.uuid ?? null, result.details ?? null,
  );
}

export type ReviewRow = {
  id: string;
  kind: ResultKind;
  invoiceId: string | null;
  sourceRow: number | null;
  sourceName: string | null;
  uuid: string | null;
  details: string | null;
  errorCode: string | null;
};

export const importResultPageSize = 50;

export function getImportResults(db: SQLiteDatabase, batchId: string, kind: ResultFilter | null, page = 0) {
  return db.getAllAsync<ReviewRow>(
    `WITH results AS (
       SELECT 'result-' || r.id AS id, r.kind, i.id AS invoiceId, r.source_row AS sourceRow,
              r.source_name AS sourceName, r.uuid, r.details, NULL AS errorCode
       FROM import_results r LEFT JOIN invoices i ON i.id = r.invoice_id AND i.reversed_at_utc IS NULL
       WHERE r.batch_id = ?
       UNION ALL
       SELECT e.id, 'ERROR', i.id, e.source_row, e.source_name, i.uuid, e.details, e.error_code
       FROM import_errors e LEFT JOIN invoices i ON i.id = e.candidate_invoice_id AND i.reversed_at_utc IS NULL
       WHERE e.batch_id = ?
     )
     SELECT results.* FROM results CROSS JOIN (SELECT ? AS selected)
     WHERE selected IS NULL OR kind = selected
       OR (selected = 'XML_SAVED' AND kind IN ('CREATED', 'ATTACHED'))
       OR (selected = 'EXCEL_EXISTING' AND (kind IN ('MATCHED', 'UPDATED') OR errorCode = 'EXCEL_XML_DIFIERE'))
     ORDER BY sourceRow IS NULL, sourceRow, sourceName, id LIMIT ? OFFSET ?`,
    batchId, batchId, kind, importResultPageSize + 1, page * importResultPageSize,
  );
}

export type ImportBatch = {
  id: string;
  source_name: string | null;
  source_type: string;
  started_at_utc: string;
  status: string;
  reversed_at_utc: string | null;
  detailed: number;
  reversal_reason: string | null;
};

export function listImportBatches(db: SQLiteDatabase) {
  return db.getAllAsync<ImportBatch>(
    `SELECT id, source_name, source_type, started_at_utc, status, reversed_at_utc, detailed, reversal_reason
     FROM import_batches WHERE source_type IN ('XML', 'EXCEL') ORDER BY rowid DESC`,
  );
}

async function reversalBlock(db: SQLiteDatabase, batchId: string) {
  const batch = await db.getFirstAsync<ImportBatch>(
    "SELECT * FROM import_batches WHERE id = ? AND source_type IN ('XML', 'EXCEL')", batchId,
  );
  if (!batch?.detailed) return "Este lote es anterior al historial detallado.";
  if (batch.reversed_at_utc) return "Este lote ya se revirtió.";
  if (!["COMPLETED", "COMPLETED_WITH_ERRORS"].includes(batch.status)) return "El lote todavía no se completó.";
  const changes = await db.getFirstAsync<{ created: number; modified: number }>(
    `SELECT COUNT(CASE WHEN kind = 'CREATED' THEN 1 END) AS created,
            COUNT(CASE WHEN kind IN ('UPDATED', 'ATTACHED') THEN 1 END) AS modified
     FROM import_results WHERE batch_id = ?`, batchId,
  );
  if (changes?.modified) return "El lote actualizó facturas previas. Revisa sus cambios antes de revertir.";
  if (!changes?.created) return "El lote no generó altas para revertir.";
  const dependent = await db.getFirstAsync<{ id: string }>(
    `SELECT i.id FROM import_results created JOIN invoices i ON i.id = created.invoice_id
     WHERE created.batch_id = ? AND created.kind = 'CREATED' AND (
       i.source_batch_id IS NOT created.batch_id OR i.reversed_at_utc IS NOT NULL
       OR i.updated_at_utc <> i.created_at_utc OR i.returned_at_utc IS NOT NULL OR i.responsible_source = 'MANUAL'
       OR EXISTS (SELECT 1 FROM periods p WHERE p.period_key = i.management_period AND p.status = 'CLOSED')
       OR EXISTS (SELECT 1 FROM payment_allocations p WHERE p.invoice_id = i.id)
       OR EXISTS (SELECT 1 FROM invoice_purchase_orders o WHERE o.invoice_id = i.id)
       OR EXISTS (SELECT 1 FROM invoice_files f WHERE f.invoice_id = i.id AND f.file_kind = 'PDF')
       OR EXISTS (SELECT 1 FROM invoice_checks c WHERE c.invoice_id = i.id)
       OR EXISTS (SELECT 1 FROM invoice_relations r WHERE r.source_invoice_id = i.id OR r.related_invoice_id = i.id)
       OR EXISTS (SELECT 1 FROM invoice_tracking t WHERE t.invoice_id = i.id AND
         (t.has_accounting_entry = 1 OR t.accounting_entry_number IS NOT NULL OR t.sent_to_payment = 1
          OR t.payment_sent_date IS NOT NULL OR t.purchase_order_status <> 'PENDING' OR t.purchase_order_number IS NOT NULL))
       OR EXISTS (SELECT 1 FROM invoice_events e WHERE e.invoice_id = i.id
         AND e.event_type NOT IN ('INVOICE_IMPORTED_FROM_EXCEL', 'INVOICE_IMPORTED_FROM_CFDI_XML'))
       OR EXISTS (SELECT 1 FROM import_results r JOIN import_batches b ON b.id = r.batch_id
         WHERE r.invoice_id = i.id AND r.batch_id <> ? AND b.reversed_at_utc IS NULL)
       OR EXISTS (SELECT 1 FROM import_errors e JOIN import_batches b ON b.id = e.batch_id
         WHERE e.candidate_invoice_id = i.id AND e.batch_id <> ? AND b.reversed_at_utc IS NULL)
     ) LIMIT 1`, batchId, batchId, batchId,
  );
  return dependent ? "Hay facturas con seguimiento, cierre o referencias de otro lote. Se conserva el lote completo." : null;
}

export async function reverseImportBatch(db: SQLiteDatabase, batchId: string, rawReason: string) {
  const reason = rawReason.trim();
  if (!reason || reason.length > 500) throw new Error("Escribe un motivo de reversión de hasta 500 caracteres.");
  return db.withExclusiveTransactionAsync(async (tx) => {
    // The first statement obtains the write lock before checking for dependent work.
    await tx.runAsync("UPDATE import_batches SET detailed = detailed WHERE id = ?", batchId);
    const block = await reversalBlock(tx, batchId);
    if (block) throw new Error(block);
    const now = new Date().toISOString();
    const invoices = await tx.getAllAsync<{ id: string; uuid: string | null }>(
      `SELECT i.id, i.uuid FROM import_results r JOIN invoices i ON i.id = r.invoice_id
       WHERE r.batch_id = ? AND r.kind = 'CREATED' ORDER BY i.id`, batchId,
    );
    await tx.runAsync(
      `UPDATE invoices SET reversed_at_utc = ?
       WHERE id IN (SELECT invoice_id FROM import_results WHERE batch_id = ? AND kind = 'CREATED')`,
      now, batchId,
    );
    await tx.runAsync("UPDATE import_batches SET reversed_at_utc = ?, reversal_reason = ? WHERE id = ?", now, reason, batchId);
    const eventId = Crypto.randomUUID();
    const syncId = Crypto.randomUUID();
    const payload = JSON.stringify({ batchId, reason, invoices });
    await tx.runAsync(
      `INSERT INTO invoice_events (id, sync_id, entity_type, entity_id, event_type, occurred_at_utc, payload_json)
       VALUES (?, ?, 'import_batch', ?, 'IMPORT_BATCH_REVERSED', ?, ?)`, eventId, syncId, batchId, now, payload,
    );
    await tx.runAsync(
      `INSERT INTO sync_queue (id, idempotency_key, entity_type, entity_id, operation, payload_json, created_at_utc, updated_at_utc)
       VALUES (?, ?, 'invoice_event', ?, 'UPSERT', ?, ?, ?)`,
      Crypto.randomUUID(), `event:${eventId}`, eventId,
      JSON.stringify({ id: eventId, sync_id: syncId, entity_type: "import_batch", entity_id: batchId,
        event_type: "IMPORT_BATCH_REVERSED", occurred_at_utc: now, payload_json: payload }), now, now,
    );
  });
}
