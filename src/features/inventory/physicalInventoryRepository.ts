import * as Crypto from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";
import { isValidVin, normalizeVin } from "./inventoryRepository";

export const departments = ["AUTOS NUEVOS", "SEMINUEVOS", "HYP", "SERVICIO"] as const;
export type Department = typeof departments[number];

export type ReferencedVehicle = { vin: string; model: string; color: string; plate: string; conflicted: boolean };
export type VehicleReferenceSource = {
  id: string; filename: string; imported_at_utc: string; vehicle_count: number; invalid_rows: number;
};
export type PhysicalRound = { id: string; source_id: string; department: Department; started_at_utc: string; filename: string };
export type VehicleInput = { vin: string; model: string; color: string; plate: string; observation: string };
export type CapturedVehicle = VehicleInput & { reference_status: "FOUND" | "UNLISTED" | "CONFLICT"; captured_at_utc: string };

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
      "INSERT INTO vehicle_reference_units (source_id, vin, model, color, plate, conflicted) VALUES (?, ?, ?, ?, ?, ?)",
    );
    try {
      for (const unit of vehicles) await insert.executeAsync(source.id, unit.vin, unit.model, unit.color, unit.plate, Number(unit.conflicted));
    } finally {
      await insert.finalizeAsync();
    }
  });
  return source;
}

export function listPhysicalRounds(db: SQLiteDatabase) {
  return db.getAllAsync<PhysicalRound>(
    "SELECT r.*, s.filename FROM physical_inventory_rounds r JOIN vehicle_reference_sources s ON s.id = r.source_id ORDER BY r.rowid DESC",
  );
}

export async function startPhysicalRound(db: SQLiteDatabase, sourceId: string, department: Department) {
  const result = { id: Crypto.randomUUID(), department, source_id: sourceId, started_at_utc: new Date().toISOString() };
  const inserted = await db.runAsync(
    "INSERT INTO physical_inventory_rounds (id, source_id, department, started_at_utc) SELECT ?, id, ?, ? FROM vehicle_reference_sources WHERE id = ?",
    result.id, department, result.started_at_utc, sourceId,
  );
  if (inserted.changes !== 1) throw new Error("Selecciona una base de vehículos antes de iniciar la jornada.");
  return result.id;
}

export function lookupPhysicalVin(db: SQLiteDatabase, roundId: string, vin: string) {
  return db.getFirstAsync<Omit<ReferencedVehicle, "conflicted"> & { conflicted: number }>(
    "SELECT u.vin, u.model, u.color, u.plate, u.conflicted FROM vehicle_reference_units u JOIN physical_inventory_rounds r ON r.source_id = u.source_id WHERE r.id = ? AND u.vin = ?",
    roundId, normalizeVin(vin),
  );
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
       CASE WHEN u.vin IS NULL THEN 'UNLISTED' WHEN u.conflicted = 1 THEN 'CONFLICT' ELSE 'FOUND' END, ?
     FROM physical_inventory_rounds r LEFT JOIN vehicle_reference_units u ON u.source_id = r.source_id AND u.vin = ?
     WHERE r.id = ? ON CONFLICT(round_id, vin) DO NOTHING`,
    vin, input.model.trim(), input.color.trim(), input.plate.trim(), input.observation.trim(), new Date().toISOString(), vin, roundId,
  );
  if (result.changes !== 1) throw new Error("Este VIN ya fue capturado en la jornada o la jornada ya no está disponible.");
}
