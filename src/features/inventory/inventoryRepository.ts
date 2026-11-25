import * as Crypto from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";

export type InventoryUnit = {
  vin: string;
  make: string | null;
  model: string | null;
  modelYear: number | null;
  color: string | null;
  plates: string | null;
};

export type InventorySession = {
  id: string;
  name: string;
  source_type: "SYNTHETIC_DEMO" | "ORDERS_IMPORT";
  status: "OPEN" | "CLOSED";
  started_at_utc: string;
  closed_at_utc: string | null;
};

export type InventoryExpectedUnit = InventoryUnit & {
  id: string;
  vin_normalized: string;
};

export type InventoryScan = {
  id: string;
  vin_normalized: string;
  result: "MATCHED" | "DISCREPANCY" | "SURPLUS";
  observed_make: string | null;
  observed_model: string | null;
  observed_year: number | null;
  observed_color: string | null;
  observed_plates: string | null;
  location: string | null;
  notes: string | null;
  scanned_at_utc: string;
};

export type InventorySessionDetails = {
  session: InventorySession;
  expectedUnits: InventoryExpectedUnit[];
  scans: InventoryScan[];
  summary: {
    matched: number;
    discrepancy: number;
    missing: number;
    surplus: number;
  };
};

export const syntheticExpectedUnits: InventoryUnit[] = [
  { vin: "SYNTH000000000001", make: "Demo Motors", model: "Sedán Norte", modelYear: 2024, color: "Azul", plates: "TEST-001" },
  { vin: "SYNTH000000000002", make: "Demo Motors", model: "Camioneta Valle", modelYear: 2025, color: "Blanco", plates: "TEST-002" },
  { vin: "SYNTH000000000003", make: "Marca Demo", model: "Compacto Centro", modelYear: 2023, color: "Gris", plates: null },
];

const vinPattern = /^[A-HJ-NPR-Z0-9]{17}$/;
let writeTail: Promise<void> = Promise.resolve();

export function normalizeVin(value: string) {
  return value.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

export function isValidVin(value: string) {
  return vinPattern.test(normalizeVin(value));
}

function validateUnits(units: InventoryUnit[]) {
  if (!units.length) throw new Error("La jornada necesita al menos una unidad esperada.");
  const seen = new Set<string>();
  const normalized = units.map((unit) => {
    const vin = normalizeVin(unit.vin);
    if (!vinPattern.test(vin)) throw new Error("Cada unidad esperada debe tener un VIN completo de 17 caracteres.");
    if (seen.has(vin)) throw new Error("La fuente contiene VIN duplicados; corrige la lista antes de crear la jornada.");
    seen.add(vin);
    return { ...unit, vin, vin_normalized: vin };
  });
  return normalized.sort((a, b) => a.vin.localeCompare(b.vin));
}

function withWriteTransaction<T>(db: SQLiteDatabase, operation: () => Promise<T>): Promise<T> {
  let result: T;
  const current = writeTail.then(() => db.withTransactionAsync(async () => { result = await operation(); }));
  writeTail = current.then(() => undefined, () => undefined);
  return current.then(() => result);
}

async function appendEventAndQueue(
  db: SQLiteDatabase,
  entityType: string,
  entityId: string,
  eventType: string,
  payload: Record<string, unknown>,
  occurredAtUtc: string,
) {
  const eventId = Crypto.randomUUID();
  const eventSyncId = Crypto.randomUUID();
  const event = {
    id: eventId,
    sync_id: eventSyncId,
    entity_type: entityType,
    entity_id: entityId,
    event_type: eventType,
    occurred_at_utc: occurredAtUtc,
    payload_json: JSON.stringify(payload),
  };
  await db.runAsync(
    `INSERT INTO invoice_events (id, sync_id, entity_type, entity_id, event_type, occurred_at_utc, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    event.id, event.sync_id, event.entity_type, event.entity_id, event.event_type, event.occurred_at_utc, event.payload_json,
  );
  await db.runAsync(
    `INSERT INTO sync_queue (id, idempotency_key, entity_type, entity_id, operation, payload_json, status, created_at_utc, updated_at_utc)
     VALUES (?, ?, ?, ?, 'UPSERT', ?, 'PENDIENTE', ?, ?)`,
    Crypto.randomUUID(), `event:${eventId}`, "invoice_event", eventId, JSON.stringify(event), occurredAtUtc, occurredAtUtc,
  );
}

export async function listInventorySessions(db: SQLiteDatabase) {
  return db.getAllAsync<InventorySession>(
    `SELECT id, name, source_type, status, started_at_utc, closed_at_utc
     FROM inventory_sessions ORDER BY started_at_utc DESC LIMIT 20`,
  );
}

export async function createInventorySession(
  db: SQLiteDatabase,
  name: string,
  inputUnits: InventoryUnit[],
  sourceType: InventorySession["source_type"],
) {
  const cleanName = name.trim();
  if (!cleanName || cleanName.length > 80) throw new Error("Escribe el nombre de la jornada (hasta 80 caracteres).");
  const units = validateUnits(inputUnits);
  const snapshotJson = JSON.stringify(units.map(({ vin, make, model, modelYear, color, plates }) => ({ vin, make, model, modelYear, color, plates })));
  const snapshotHash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, snapshotJson);
  const sessionId = Crypto.randomUUID();
  const now = new Date().toISOString();

  await withWriteTransaction(db, async () => {
    await db.runAsync(
      `INSERT INTO inventory_sessions
        (id, sync_id, name, source_type, status, expected_snapshot_json, expected_snapshot_sha256, started_at_utc)
       VALUES (?, ?, ?, ?, 'OPEN', ?, ?, ?)`,
      sessionId, Crypto.randomUUID(), cleanName, sourceType, snapshotJson, snapshotHash, now,
    );
    for (const unit of units) {
      await db.runAsync(
        `INSERT INTO inventory_expected_units (id, session_id, vin_normalized, make, model, model_year, color, plates)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        Crypto.randomUUID(), sessionId, unit.vin_normalized, unit.make, unit.model, unit.modelYear, unit.color, unit.plates,
      );
    }
    await db.runAsync("UPDATE inventory_sessions SET snapshot_sealed = 1 WHERE id = ?", sessionId);
    await appendEventAndQueue(db, "inventory_session", sessionId, "INVENTORY_SESSION_STARTED", {
      sessionId, name: cleanName, sourceType, expectedCount: units.length, snapshotSha256: snapshotHash,
    }, now);
  });
  return sessionId;
}

export async function getInventorySessionDetails(db: SQLiteDatabase, sessionId: string): Promise<InventorySessionDetails> {
  const session = await db.getFirstAsync<InventorySession>(
    `SELECT id, name, source_type, status, started_at_utc, closed_at_utc FROM inventory_sessions WHERE id = ?`,
    sessionId,
  );
  if (!session) throw new Error("No se encontró la jornada de inventario.");
  const expectedUnits = await db.getAllAsync<InventoryExpectedUnit>(
    `SELECT id, vin_normalized AS vin, vin_normalized, make, model, model_year AS modelYear, color, plates
     FROM inventory_expected_units WHERE session_id = ? ORDER BY vin_normalized`, sessionId,
  );
  const scans = await db.getAllAsync<InventoryScan>(
    `SELECT id, vin_normalized, result, observed_make, observed_model, observed_year, observed_color,
            observed_plates, location, notes, scanned_at_utc
     FROM inventory_scans WHERE session_id = ? ORDER BY scanned_at_utc DESC`, sessionId,
  );
  const matched = scans.filter((scan) => scan.result === "MATCHED").length;
  const discrepancy = scans.filter((scan) => scan.result === "DISCREPANCY").length;
  const surplus = scans.filter((scan) => scan.result === "SURPLUS").length;
  const scannedExpected = matched + discrepancy;
  return { session, expectedUnits, scans, summary: { matched, discrepancy, missing: expectedUnits.length - scannedExpected, surplus } };
}

export async function recordInventoryScan(
  db: SQLiteDatabase,
  input: {
    sessionId: string;
    vin: string;
    observed: InventoryUnit;
    location: string;
    notes: string;
    markDiscrepancy: boolean;
  },
) {
  const vin = normalizeVin(input.vin);
  if (!vinPattern.test(vin)) throw new Error("Confirma el VIN completo de 17 caracteres antes de guardar.");
  const now = new Date().toISOString();
  const scanId = Crypto.randomUUID();
  return withWriteTransaction(db, async () => {
    let result: InventoryScan["result"] = "SURPLUS";
    let expectedUnitId: string | null = null;
    const session = await db.getFirstAsync<{ status: string }>("SELECT status FROM inventory_sessions WHERE id = ?", input.sessionId);
    if (session?.status !== "OPEN") throw new Error("La jornada no está abierta.");
    const expected = await db.getFirstAsync<{ id: string; make: string | null; model: string | null; model_year: number | null; color: string | null; plates: string | null }>(
      "SELECT id, make, model, model_year, color, plates FROM inventory_expected_units WHERE session_id = ? AND vin_normalized = ?",
      input.sessionId, vin,
    );
    expectedUnitId = expected?.id ?? null;
    if (expected) {
      const differs = input.markDiscrepancy
        || (input.observed.make?.trim() || null) !== expected.make
        || (input.observed.model?.trim() || null) !== expected.model
        || (input.observed.modelYear ?? null) !== expected.model_year
        || (input.observed.color?.trim() || null) !== expected.color
        || (input.observed.plates?.trim() || null) !== expected.plates;
      result = differs ? "DISCREPANCY" : "MATCHED";
    }
    await db.runAsync(
      `INSERT INTO inventory_scans
        (id, sync_id, session_id, expected_unit_id, vin_normalized, result, observed_make, observed_model, observed_year,
         observed_color, observed_plates, location, notes, scanned_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      scanId, Crypto.randomUUID(), input.sessionId, expectedUnitId, vin, result,
      input.observed.make?.trim() || null, input.observed.model?.trim() || null, input.observed.modelYear,
      input.observed.color?.trim() || null, input.observed.plates?.trim() || null,
      input.location.trim() || null, input.notes.trim() || null, now,
    );
    await appendEventAndQueue(db, "inventory_scan", scanId, "INVENTORY_UNIT_SCANNED", {
      sessionId: input.sessionId, vin, result, expectedUnitId, observed: input.observed,
      location: input.location.trim() || null, notes: input.notes.trim() || null,
    }, now);
    return { id: scanId, result };
  });
}

export async function closeInventorySession(db: SQLiteDatabase, sessionId: string) {
  const now = new Date().toISOString();
  await withWriteTransaction(db, async () => {
    const session = await db.getFirstAsync<{ status: string }>("SELECT status FROM inventory_sessions WHERE id = ?", sessionId);
    if (session?.status !== "OPEN") throw new Error("La jornada ya está cerrada.");
    await db.runAsync("UPDATE inventory_sessions SET status = 'CLOSED', closed_at_utc = ? WHERE id = ?", now, sessionId);
    await appendEventAndQueue(db, "inventory_session", sessionId, "INVENTORY_SESSION_CLOSED", { sessionId, closedAtUtc: now }, now);
  });
}
