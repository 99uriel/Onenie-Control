import * as Crypto from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";
import { isValidVin, normalizeVin } from "./inventoryRepository";

export const departments = ["AUTOS NUEVOS", "SEMINUEVOS", "HYP", "SERVICIO"] as const;
export type Department = typeof departments[number];

export type ReferencedVehicle = { vin: string; model: string; color: string; plate: string; conflicted: boolean; department: Department | null };
export type VehicleReferenceSource = {
  id: string; filename: string; imported_at_utc: string; vehicle_count: number; invalid_rows: number;
};
export type PhysicalRound = {
  id: string; source_id: string | null; department: Department; started_at_utc: string;
  closed_at_utc: string | null; filename: string | null;
};
export type VehicleInput = { vin: string; model: string; color: string; plate: string; observation: string };
export type ReferenceStatus = "FOUND" | "UNLISTED" | "CONFLICT" | "NO_REFERENCE";
export type CapturedVehicle = VehicleInput & { reference_status: ReferenceStatus; captured_at_utc: string };
export const referenceNotes = {
  FOUND: "",
  UNLISTED: "Sin registro en la base",
  CONFLICT: "Datos distintos en la base",
  NO_REFERENCE: "Sin base de referencia",
} satisfies Record<ReferenceStatus, string>;
export type ReconciliationStatus = "Coincide" | "Faltante" | "Sobrante" | "Discrepancia";
export type ReconciliationRow = VehicleInput & { status: ReconciliationStatus };

export function latestVehicleReference(db: SQLiteDatabase) {
  return db.getFirstAsync<VehicleReferenceSource>("SELECT * FROM vehicle_reference_sources ORDER BY rowid DESC LIMIT 1");
}

export async function storeVehicleReference(
  db: SQLiteDatabase, filename: string, vehicles: ReferencedVehicle[], invalidRows: number,
) {
  const source: VehicleReferenceSource = {
    id: Crypto.randomUUID(), filename: filename.slice(0, 255), imported_at_utc: new Date().toISOString(),
    vehicle_count: vehicles.length, invalid_rows: invalidRows,
  };
  await db.withExclusiveTransactionAsync(async (tx) => {
    await tx.runAsync(
      "INSERT INTO vehicle_reference_sources (id, filename, imported_at_utc, vehicle_count, invalid_rows) VALUES (?, ?, ?, ?, ?)",
      source.id, source.filename, source.imported_at_utc, source.vehicle_count, source.invalid_rows,
    );
    const insert = await tx.prepareAsync(
      "INSERT INTO vehicle_reference_units (source_id, vin, model, color, plate, conflicted, department) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    try {
      for (const unit of vehicles) await insert.executeAsync(source.id, unit.vin, unit.model, unit.color, unit.plate, Number(unit.conflicted), unit.department);
    } finally {
      await insert.finalizeAsync();
    }
  });
  return source;
}

export function listPhysicalRounds(db: SQLiteDatabase) {
  return db.getAllAsync<PhysicalRound>(
    "SELECT r.*, s.filename FROM physical_inventory_rounds r LEFT JOIN vehicle_reference_sources s ON s.id = r.source_id ORDER BY r.rowid DESC",
  );
}

export async function startPhysicalRound(db: SQLiteDatabase, sourceId: string | null, department: Department) {
  const result = { id: Crypto.randomUUID(), department, source_id: sourceId, started_at_utc: new Date().toISOString() };
  const inserted = await db.runAsync(
    `INSERT INTO physical_inventory_rounds (id, source_id, department, started_at_utc)
     SELECT ?, ?, ?, ? WHERE ? IS NULL OR EXISTS (SELECT 1 FROM vehicle_reference_sources WHERE id = ?)`,
    result.id, sourceId, department, result.started_at_utc, sourceId, sourceId,
  );
  if (inserted.changes !== 1) throw new Error("Selecciona una base de vehículos antes de iniciar la jornada.");
  return result.id;
}

export async function closePhysicalRound(db: SQLiteDatabase, roundId: string) {
  await db.runAsync(
    "UPDATE physical_inventory_rounds SET closed_at_utc = ? WHERE id = ? AND closed_at_utc IS NULL",
    new Date().toISOString(), roundId,
  );
}

export function lookupPhysicalVin(db: SQLiteDatabase, roundId: string, vin: string) {
  return db.getFirstAsync<Omit<ReferencedVehicle, "conflicted"> & { conflicted: number }>(
    "SELECT u.vin, u.model, u.color, u.plate, u.conflicted, u.department FROM vehicle_reference_units u JOIN physical_inventory_rounds r ON r.source_id = u.source_id WHERE r.id = ? AND u.vin = ?",
    roundId, normalizeVin(vin),
  );
}

export async function resolvePhysicalVin(db: SQLiteDatabase, round: PhysicalRound, raw: string) {
  const vin = normalizeVin(raw);
  if (isValidVin(vin)) return vin;
  if (!/^[A-HJ-NPR-Z0-9]{8}$/.test(vin)) {
    throw new Error("Escribe el VIN completo de 17 caracteres o sus últimos 8.");
  }
  if (!round.source_id) {
    throw new Error("Esta jornada no tiene base de referencia. Escribe el VIN completo de 17 caracteres.");
  }
  const matches = await db.getAllAsync<{ vin: string }>(
    "SELECT vin FROM vehicle_reference_units WHERE source_id = ? AND substr(vin, -8) = ? LIMIT 2",
    round.source_id, vin,
  );
  if (matches.length === 1) return matches[0].vin;
  throw new Error(matches.length
    ? "Hay varios VIN con esos últimos 8 caracteres. Escribe el VIN completo."
    : "No encontramos esos últimos 8 caracteres en la base. Escribe el VIN completo.");
}

export async function reconcilePhysicalRound(db: SQLiteDatabase, round: PhysicalRound, captures: CapturedVehicle[]) {
  if (round.source_id === null) return { unassigned: 0, rows: null };
  const unassigned = await db.getFirstAsync<{ count: number }>(
    "SELECT COUNT(*) AS count FROM vehicle_reference_units WHERE source_id = ? AND department IS NULL", round.source_id,
  );
  if (unassigned?.count) return { unassigned: unassigned.count, rows: null };
  const expected = await db.getAllAsync<Omit<ReferencedVehicle, "conflicted"> & { conflicted: number }>(
    `SELECT vin, model, color, plate, conflicted, department FROM vehicle_reference_units
     WHERE source_id = ? AND department = ? ORDER BY vin`, round.source_id, round.department,
  );
  const captured = new Map(captures.map((vehicle) => [vehicle.vin, vehicle]));
  const rows: ReconciliationRow[] = expected.map((unit) => {
    const observed = captured.get(unit.vin);
    if (!observed) return { ...unit, status: "Faltante", observation: "VIN esperado sin captura en esta jornada" };
    captured.delete(unit.vin);
    const normalize = (value: string) => value.normalize("NFC").trim().replace(/\s+/g, " ").toUpperCase();
    const differences = ([["model", "Modelo"], ["color", "Color"], ["plate", "Placa"]] as const)
      .filter(([field]) => unit[field] && normalize(observed[field]) !== normalize(unit[field]))
      .map(([field, label]) => `${label} esperado: ${unit[field]}`);
    const notes = [unit.conflicted ? "Datos distintos en la base" : "", ...differences, observed.observation].filter(Boolean);
    return { ...observed, status: unit.conflicted || differences.length ? "Discrepancia" : "Coincide", observation: notes.join(" · ") };
  });
  for (const unit of captured.values()) {
    const detail = unit.reference_status === "UNLISTED" ? "Sin registro en la base" : "VIN asignado a otro departamento";
    rows.push({ ...unit, status: "Sobrante", observation: [detail, unit.observation].filter(Boolean).join(" · ") });
  }
  return { unassigned: 0, rows };
}

export function listPhysicalCaptures(db: SQLiteDatabase, roundId: string) {
  return db.getAllAsync<CapturedVehicle>(
    `SELECT vin, model, color, plate, observation, reference_status, captured_at_utc
     FROM physical_inventory_captures WHERE round_id = ? ORDER BY captured_at_utc, vin`, roundId,
  );
}

export async function savePhysicalCapture(db: SQLiteDatabase, roundId: string, input: VehicleInput) {
  const vin = normalizeVin(input.vin);
  if (!isValidVin(vin)) throw new Error("Escribe o escanea un VIN completo de 17 caracteres.");
  const result = await db.runAsync(
    `INSERT INTO physical_inventory_captures (round_id, vin, model, color, plate, observation, reference_status, captured_at_utc)
     SELECT r.id, ?, ?, ?, ?, ?,
       CASE WHEN r.source_id IS NULL THEN 'NO_REFERENCE' WHEN u.vin IS NULL THEN 'UNLISTED'
         WHEN u.conflicted = 1 THEN 'CONFLICT' ELSE 'FOUND' END, ?
     FROM physical_inventory_rounds r LEFT JOIN vehicle_reference_units u ON u.source_id = r.source_id AND u.vin = ?
     WHERE r.id = ? AND r.closed_at_utc IS NULL ON CONFLICT(round_id, vin) DO NOTHING`,
    vin, input.model.trim(), input.color.trim(), input.plate.trim(), input.observation.trim(), new Date().toISOString(), vin, roundId,
  );
  if (result.changes !== 1) {
    const round = await db.getFirstAsync<{ closed_at_utc: string | null }>(
      "SELECT closed_at_utc FROM physical_inventory_rounds WHERE id = ?", roundId,
    );
    if (!round) throw new Error("La jornada ya no está disponible.");
    if (round.closed_at_utc) throw new Error("La jornada está cerrada.");
    throw new Error("Este VIN ya fue capturado en la jornada.");
  }
}
