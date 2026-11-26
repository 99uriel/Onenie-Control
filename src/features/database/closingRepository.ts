import * as Crypto from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";

export type ClosingCheck = {
  id: string;
  definition_id: string;
  period_key: string;
  label: string;
  is_completed: number;
  is_system: number;
};

let writeTail: Promise<void> = Promise.resolve();

function withWriteTransaction<T>(db: SQLiteDatabase, operation: () => Promise<T>): Promise<T> {
  let value: T;
  const current = writeTail.then(() =>
    db.withTransactionAsync(async () => {
      value = await operation();
    }),
  );
  writeTail = current.then(() => undefined, () => undefined);
  return current.then(() => value);
}

function datesForPeriod(periodKey: string) {
  const [yearText, monthText] = periodKey.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error("El periodo debe tener el formato YYYY-MM.");
  }
  const start = new Date(year, month - 1, 1);
  const end = new Date(year, month, 0);
  const format = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  return { startDate: format(start), endDate: format(end) };
}

async function ensurePeriodInTransaction(db: SQLiteDatabase, periodKey: string, now: string) {
  const { startDate, endDate } = datesForPeriod(periodKey);
  await db.runAsync(
    "INSERT OR IGNORE INTO periods (period_key, start_date, end_date, status, created_at_utc) VALUES (?, ?, ?, 'OPEN', ?)",
    periodKey,
    startDate,
    endDate,
    now,
  );
  await db.runAsync(
    `INSERT OR IGNORE INTO closing_checks (id, period_key, definition_id, is_completed)
     SELECT id || ':' || ?, ?, id, 0
     FROM check_definitions WHERE scope = 'CLOSING' AND is_active = 1`,
    periodKey,
    periodKey,
  );
}

async function ensurePeriodIsOpen(db: SQLiteDatabase, periodKey: string) {
  const closure = await db.getFirstAsync<{ status: string }>(
    "SELECT status FROM period_closures WHERE period_key = ?",
    periodKey,
  );
  if (closure?.status === "CLOSED") throw new Error("Este mes ya está cerrado.");
}

async function appendEventAndQueue(
  db: SQLiteDatabase,
  input: {
    entityType: string;
    entityId: string;
    periodKey: string;
    eventType: string;
    payload: Record<string, unknown>;
    occurredAtUtc: string;
  },
) {
  const eventId = Crypto.randomUUID();
  const syncId = Crypto.randomUUID();
  const payloadJson = JSON.stringify(input.payload);
  const event = {
    id: eventId,
    sync_id: syncId,
    entity_type: input.entityType,
    entity_id: input.entityId,
    period_key: input.periodKey,
    event_type: input.eventType,
    occurred_at_utc: input.occurredAtUtc,
    payload_json: payloadJson,
  };
  await db.runAsync(
    `INSERT INTO invoice_events
      (id, sync_id, entity_type, entity_id, period_key, event_type, occurred_at_utc, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    event.id,
    event.sync_id,
    event.entity_type,
    event.entity_id,
    event.period_key,
    event.event_type,
    event.occurred_at_utc,
    event.payload_json,
  );
  await db.runAsync(
    `INSERT INTO sync_queue
      (id, idempotency_key, entity_type, entity_id, operation, payload_json, status, created_at_utc, updated_at_utc)
     VALUES (?, ?, 'invoice_event', ?, 'UPSERT', ?, 'PENDIENTE', ?, ?)`,
    Crypto.randomUUID(),
    `event:${eventId}`,
    eventId,
    JSON.stringify(event),
    input.occurredAtUtc,
    input.occurredAtUtc,
  );
}

export async function ensureClosingChecklist(db: SQLiteDatabase, periodKey: string): Promise<void> {
  const now = new Date().toISOString();
  await withWriteTransaction(db, async () => ensurePeriodInTransaction(db, periodKey, now));
}

export async function getClosingChecklist(db: SQLiteDatabase, periodKey: string): Promise<ClosingCheck[]> {
  return db.getAllAsync<ClosingCheck>(
    `SELECT cc.id, cc.definition_id, cc.period_key, cd.label, cc.is_completed, cd.is_system
     FROM closing_checks cc
     JOIN check_definitions cd ON cd.id = cc.definition_id
     WHERE cc.period_key = ? AND cd.is_active = 1
     ORDER BY cd.sort_order, cd.created_at_utc, cd.id`,
    periodKey,
  );
}

export async function countPendingClosingChecks(db: SQLiteDatabase, periodKey: string) {
  const result = await db.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) AS count FROM check_definitions cd
     LEFT JOIN closing_checks cc ON cc.definition_id = cd.id AND cc.period_key = ?
     WHERE cd.scope = 'CLOSING' AND cd.is_active = 1 AND COALESCE(cc.is_completed, 0) = 0`,
    periodKey,
  );
  return result?.count ?? 0;
}

export async function isPeriodClosed(db: SQLiteDatabase, periodKey: string): Promise<boolean> {
  const row = await db.getFirstAsync<{ status: string }>(
    "SELECT status FROM period_closures WHERE period_key = ?",
    periodKey,
  );
  return row?.status === "CLOSED";
}

export type ClosingPeriodState = {
  status: "OPEN" | "CLOSED";
  closed_at_utc: string | null;
  latest_reopened_at_utc: string | null;
};

export async function getClosingPeriodState(db: SQLiteDatabase, periodKey: string): Promise<ClosingPeriodState> {
  const row = await db.getFirstAsync<ClosingPeriodState>(
    `SELECT COALESCE(pc.status, 'OPEN') AS status,
            pc.closed_at_utc,
            (SELECT occurred_at_utc FROM invoice_events
             WHERE entity_type = 'period' AND entity_id = ? AND event_type = 'PERIOD_REOPENED'
             ORDER BY occurred_at_utc DESC LIMIT 1) AS latest_reopened_at_utc
     FROM (SELECT 1) AS seed
     LEFT JOIN period_closures pc ON pc.period_key = ?`,
    periodKey,
    periodKey,
  );
  return row ?? { status: "OPEN", closed_at_utc: null, latest_reopened_at_utc: null };
}

export async function setClosingCheckCompleted(
  db: SQLiteDatabase,
  check: ClosingCheck,
  completed: boolean,
): Promise<void> {
  const now = new Date().toISOString();
  await withWriteTransaction(db, async () => {
    await ensurePeriodIsOpen(db, check.period_key);
    const previous = await db.getFirstAsync<{ is_completed: number }>(
      "SELECT is_completed FROM closing_checks WHERE id = ? AND period_key = ?",
      check.id,
      check.period_key,
    );
    if (!previous) throw new Error("No se encontró este check para el periodo seleccionado.");
    if (Boolean(previous.is_completed) === completed) return;
    await db.runAsync(
      "UPDATE closing_checks SET is_completed = ?, completed_at_utc = ? WHERE id = ? AND period_key = ?",
      completed ? 1 : 0,
      completed ? now : null,
      check.id,
      check.period_key,
    );
    await appendEventAndQueue(db, {
      entityType: "closing_check",
      entityId: check.id,
      periodKey: check.period_key,
      eventType: completed ? "CLOSING_CHECK_COMPLETED" : "CLOSING_CHECK_REOPENED",
      payload: { checkId: check.id, definitionId: check.definition_id, completed },
      occurredAtUtc: now,
    });
  });
}

export async function addClosingCheck(
  db: SQLiteDatabase,
  periodKey: string,
  label: string,
): Promise<void> {
  const cleanLabel = label.trim();
  if (!cleanLabel || cleanLabel.length > 120) throw new Error("Escribe un check de hasta 120 caracteres.");
  const now = new Date().toISOString();
  const definitionId = Crypto.randomUUID();
  const checkId = `${definitionId}:${periodKey}`;
  await withWriteTransaction(db, async () => {
    await ensurePeriodIsOpen(db, periodKey);
    await db.runAsync(
      `INSERT INTO check_definitions (id, scope, label, is_required, is_active, is_system, sort_order, created_at_utc)
       VALUES (?, 'CLOSING', ?, 1, 1, 0, COALESCE((SELECT MAX(sort_order) + 10 FROM check_definitions WHERE scope = 'CLOSING'), 50), ?)`,
      definitionId,
      cleanLabel,
      now,
    );
    await db.runAsync(
      "INSERT INTO closing_checks (id, period_key, definition_id, is_completed) VALUES (?, ?, ?, 0)",
      checkId,
      periodKey,
      definitionId,
    );
    await appendEventAndQueue(db, {
      entityType: "closing_check",
      entityId: checkId,
      periodKey,
      eventType: "CLOSING_CHECK_ADDED",
      payload: { checkId, definitionId, label: cleanLabel },
      occurredAtUtc: now,
    });
  });
}

export async function closeMonthlyPeriod(db: SQLiteDatabase, periodKey: string): Promise<void> {
  const now = new Date().toISOString();
  await withWriteTransaction(db, async () => {
    await ensurePeriodInTransaction(db, periodKey, now);
    if (await isPeriodClosed(db, periodKey)) return;
    const counts = await db.getFirstAsync<{ total: number; pending: number }>(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN cc.is_completed = 0 THEN 1 ELSE 0 END), 0) AS pending
       FROM closing_checks cc
       JOIN check_definitions cd ON cd.id = cc.definition_id
       WHERE cc.period_key = ? AND cd.is_active = 1`,
      periodKey,
    );
    if (!counts || counts.total === 0 || counts.pending > 0) {
      throw new Error("Completa todos los checks activos antes de cerrar el mes.");
    }
    const snapshot = await getClosingChecklist(db, periodKey);
    await db.runAsync(
      `INSERT INTO period_closures (period_key, status, closed_at_utc, snapshot_json)
       VALUES (?, 'CLOSED', ?, ?)
       ON CONFLICT(period_key) DO UPDATE SET status = 'CLOSED', closed_at_utc = excluded.closed_at_utc, snapshot_json = excluded.snapshot_json`,
      periodKey,
      now,
      JSON.stringify(snapshot),
    );
    await db.runAsync(
      "UPDATE periods SET status = 'CLOSED', closed_at_utc = ? WHERE period_key = ?",
      now,
      periodKey,
    );
    await appendEventAndQueue(db, {
      entityType: "period",
      entityId: periodKey,
      periodKey,
      eventType: "PERIOD_CLOSED",
      payload: { periodKey, closedAtUtc: now, checks: snapshot },
      occurredAtUtc: now,
    });
  });
}

export async function reopenMonthlyPeriod(db: SQLiteDatabase, periodKey: string): Promise<void> {
  const now = new Date().toISOString();
  await withWriteTransaction(db, async () => {
    const closure = await db.getFirstAsync<{ status: string }>(
      "SELECT status FROM period_closures WHERE period_key = ?",
      periodKey,
    );
    if (closure?.status !== "CLOSED") throw new Error("Este mes no está cerrado.");
    await db.runAsync("UPDATE period_closures SET status = 'OPEN' WHERE period_key = ?", periodKey);
    await db.runAsync("UPDATE periods SET status = 'OPEN', closed_at_utc = NULL WHERE period_key = ?", periodKey);
    await appendEventAndQueue(db, {
      entityType: "period",
      entityId: periodKey,
      periodKey,
      eventType: "PERIOD_REOPENED",
      payload: { periodKey, reopenedAtUtc: now },
      occurredAtUtc: now,
    });
  });
}
