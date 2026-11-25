import * as Crypto from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";

export type OrderAmounts = {
  base: number | null;
  taxes: number | null;
  withholdings: number | null;
  total: number;
};

export function compareOrderTotal(invoiceTotal: number, orderTotal: number) {
  if (![invoiceTotal, orderTotal].every((amount) => Number.isSafeInteger(amount) && amount >= 0)) {
    throw new Error("Los totales deben ser importes válidos en centavos.");
  }
  const difference = orderTotal - invoiceTotal;
  return { difference, requiresConfirmation: Math.abs(difference) > 100 };
}

export async function recordEvent(
  tx: SQLiteDatabase, invoiceId: string, eventType: string, payload: object, now: string, paymentId: string | null = null,
) {
  const event = {
    id: Crypto.randomUUID(), sync_id: Crypto.randomUUID(), entity_type: "invoice",
    entity_id: invoiceId, invoice_id: invoiceId, payment_id: paymentId, event_type: eventType,
    occurred_at_utc: now, payload_json: JSON.stringify(payload),
  };
  await tx.runAsync(
    `INSERT INTO invoice_events (id, sync_id, entity_type, entity_id, invoice_id, event_type, occurred_at_utc, payload_json, payment_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    event.id, event.sync_id, event.entity_type, invoiceId, invoiceId, eventType, now, event.payload_json, paymentId,
  );
  await enqueue(tx, "invoice_event", event.id, event, now);
}

export async function enqueue(tx: SQLiteDatabase, kind: string, id: string, payload: object, now: string) {
  await tx.runAsync(
    `INSERT INTO sync_queue (id, idempotency_key, entity_type, entity_id, operation, payload_json, created_at_utc, updated_at_utc)
     VALUES (?, ?, ?, ?, 'UPSERT', ?, ?, ?)`,
    Crypto.randomUUID(), `${kind}:${id}`, kind, id, JSON.stringify(payload), now, now,
  );
}

export async function returnInvoice(db: SQLiteDatabase, invoiceId: string, rawReason: string) {
  const reason = rawReason.trim();
  if (!reason || reason.length > 500) throw new Error("Escribe un motivo de devolución de hasta 500 caracteres.");
  await db.withExclusiveTransactionAsync(async (tx) => {
    const now = new Date().toISOString();
    const change = await tx.runAsync(
      `UPDATE invoices SET returned_reason = ?, returned_at_utc = ?, updated_at_utc = ?
       WHERE id = ? AND reversed_at_utc IS NULL AND returned_at_utc IS NULL AND cfdi_status <> 'CANCELLED'
         AND administrative_status NOT IN ('CLOSED', 'CANCELLED_BY_SUPPLIER', 'CANCELLED_VERIFIED')`,
      reason, now, now, invoiceId,
    );
    if (!change.changes) throw new Error("La factura no está disponible para devolución.");
    await recordEvent(tx, invoiceId, "INVOICE_RETURNED", { invoiceId, reason }, now);
  });
}

export type OrderDocument = { id: string; name: string; uri: string; sha256: string; size: number };

export async function savePurchaseOrder(
  db: SQLiteDatabase, invoiceId: string, document: OrderDocument, amounts: OrderAmounts,
  reviewedInvoiceTotal: number, confirmedDifference: boolean,
) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    const invoice = await tx.getFirstAsync<{ currency: string; total_minor: number }>(
      "SELECT currency, total_minor FROM invoices WHERE id = ? AND reversed_at_utc IS NULL", invoiceId,
    );
    if (invoice?.currency !== "MXN") throw new Error("La conciliación de la OC requiere una factura en MXN.");
    if (invoice.total_minor !== reviewedInvoiceTotal) throw new Error("El total de la factura cambió. Vuelve a abrir la ficha.");
    const { difference, requiresConfirmation } = compareOrderTotal(invoice.total_minor, amounts.total);
    if (requiresConfirmation && !confirmedDifference) throw new Error("Confirma la diferencia de importes para guardar la OC.");
    const now = new Date().toISOString();
    const storedDocument = {
      id: document.id, sync_id: Crypto.randomUUID(), original_name: document.name,
      extension: "pdf", mime_type: "application/pdf", size_bytes: document.size,
      sha256: document.sha256, local_uri: document.uri, backup_status: "PENDIENTE", added_at_utc: now,
    };
    await tx.runAsync(
      `INSERT INTO documents (id, sync_id, original_name, extension, mime_type, size_bytes, sha256, local_uri, added_at_utc)
       VALUES (?, ?, ?, 'pdf', 'application/pdf', ?, ?, ?, ?)`,
      document.id, storedDocument.sync_id, document.name, document.size, document.sha256, document.uri, now,
    );
    await tx.runAsync(
      `INSERT INTO invoice_purchase_orders
         (invoice_id, document_id, base_minor, taxes_minor, withholdings_minor, total_minor,
          invoice_total_minor, difference_confirmed, recorded_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      invoiceId, document.id, amounts.base, amounts.taxes, amounts.withholdings, amounts.total,
      invoice.total_minor, Number(requiresConfirmation), now,
    );
    await tx.runAsync(
      `INSERT INTO invoice_tracking (invoice_id, purchase_order_status, updated_at_utc) VALUES (?, 'FOUND', ?)
       ON CONFLICT(invoice_id) DO UPDATE SET purchase_order_status = 'FOUND', updated_at_utc = excluded.updated_at_utc`,
      invoiceId, now,
    );
    await enqueue(tx, "document", document.id, storedDocument, now);
    await recordEvent(tx, invoiceId, "PURCHASE_ORDER_RECONCILED", {
      invoiceId, documentId: document.id, amounts, invoiceTotal: invoice.total_minor, difference,
      differenceConfirmed: requiresConfirmation,
    }, now);
  });
}

export function getPurchaseOrder(db: SQLiteDatabase, invoiceId: string) {
  return db.getFirstAsync<OrderAmounts & { name: string; invoiceTotal: number; confirmed: number }>(
    `SELECT d.original_name AS name, o.base_minor AS base, o.taxes_minor AS taxes,
            o.withholdings_minor AS withholdings, o.total_minor AS total,
            o.invoice_total_minor AS invoiceTotal, o.difference_confirmed AS confirmed
     FROM invoice_purchase_orders o JOIN documents d ON d.id = o.document_id WHERE o.invoice_id = ?`,
    invoiceId,
  );
}
