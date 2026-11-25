import * as Crypto from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";

export type ResponsibleOption = {
  id: string;
  name: string;
  kind: "PERSON" | "AREA";
  is_mine: number;
};

export type ResponsibleChangeEvent = {
  id: string;
  occurred_at_utc: string;
  payload_json: string;
};

let writeTail: Promise<void> = Promise.resolve();

function withWriteTransaction<T>(db: SQLiteDatabase, operation: () => Promise<T>): Promise<T> {
  let result: T;
  const current = writeTail.then(() => db.withTransactionAsync(async () => { result = await operation(); }));
  writeTail = current.then(() => undefined, () => undefined);
  return current.then(() => result);
}

export async function listActiveResponsibles(db: SQLiteDatabase) {
  return db.getAllAsync<ResponsibleOption>(
    `SELECT id, name, kind, is_mine FROM responsibles WHERE is_active = 1 ORDER BY is_mine DESC, kind, name COLLATE NOCASE`,
  );
}

export async function getResponsibleChanges(db: SQLiteDatabase, invoiceId: string) {
  return db.getAllAsync<ResponsibleChangeEvent>(
    `SELECT id, occurred_at_utc, payload_json FROM invoice_events
     WHERE invoice_id = ? AND event_type = 'INVOICE_RESPONSIBLE_CHANGED'
     ORDER BY occurred_at_utc DESC LIMIT 20`,
    invoiceId,
  );
}

export async function assignInvoiceResponsible(
  db: SQLiteDatabase,
  invoiceId: string,
  nextResponsibleId: string | null,
) {
  const now = new Date().toISOString();
  return withWriteTransaction(db, async () => {
    const invoice = await db.getFirstAsync<{
      responsible_id: string | null;
      responsible_name: string | null;
      management_period: string;
    }>(
      `SELECT i.responsible_id, r.name AS responsible_name, i.management_period
       FROM invoices i LEFT JOIN responsibles r ON r.id = i.responsible_id WHERE i.id = ? AND i.reversed_at_utc IS NULL`,
      invoiceId,
    );
    if (!invoice) throw new Error("No se encontró la factura local.");
    const nextResponsible = nextResponsibleId
      ? await db.getFirstAsync<{ id: string; name: string }>(
        "SELECT id, name FROM responsibles WHERE id = ? AND is_active = 1", nextResponsibleId,
      )
      : null;
    if (nextResponsibleId && !nextResponsible) throw new Error("El responsable seleccionado ya no está activo.");
    if (invoice.responsible_id === (nextResponsible?.id ?? null)) return false;

    await db.runAsync(
      "UPDATE invoices SET responsible_id = ?, responsible_source = 'MANUAL', updated_at_utc = ? WHERE id = ?",
      nextResponsible?.id ?? null, now, invoiceId,
    );

    const eventId = Crypto.randomUUID();
    const event = {
      id: eventId,
      sync_id: Crypto.randomUUID(),
      entity_type: "invoice",
      entity_id: invoiceId,
      invoice_id: invoiceId,
      period_key: null,
      event_type: "INVOICE_RESPONSIBLE_CHANGED",
      occurred_at_utc: now,
      payload_json: JSON.stringify({
        invoiceId,
        previousResponsibleId: invoice.responsible_id,
        previousResponsibleName: invoice.responsible_name,
        responsibleId: nextResponsible?.id ?? null,
        responsibleName: nextResponsible?.name ?? null,
        source: "MANUAL",
      }),
    };
    await db.runAsync(
      `INSERT INTO invoice_events
        (id, sync_id, entity_type, entity_id, invoice_id, period_key, event_type, occurred_at_utc, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      event.id, event.sync_id, event.entity_type, event.entity_id, event.invoice_id, event.period_key,
      event.event_type, event.occurred_at_utc, event.payload_json,
    );
    await db.runAsync(
      `INSERT INTO sync_queue
        (id, idempotency_key, entity_type, entity_id, operation, payload_json, status, created_at_utc, updated_at_utc)
       VALUES (?, ?, 'invoice_event', ?, 'UPSERT', ?, 'PENDIENTE', ?, ?)`,
      Crypto.randomUUID(), `event:${eventId}`, eventId, JSON.stringify(event), now, now,
    );
    return true;
  });
}
