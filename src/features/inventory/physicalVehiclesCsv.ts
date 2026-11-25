import type { InventorySessionDetails } from "./inventoryRepository";

function escapeCell(value: string | number | null) {
  const text = value === null ? "" : String(value);
  const safeText = /^[\s\uFEFF]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safeText.replace(/"/g, '""') + '"';
}

export function physicalVehiclesCsv(details: InventorySessionDetails) {
  const headers = ["Jornada", "VIN", "Resultado", "Marca observada", "Modelo observado", "Año observado",
    "Color observado", "Placas observadas", "Ubicación", "Notas", "Captura UTC"];
  const labels = { MATCHED: "Conciliada", DISCREPANCY: "Discrepancia", SURPLUS: "Sobrante" } as const;
  const rows = details.scans.map((scan) => [
    details.session.name, scan.vin_normalized, labels[scan.result], scan.observed_make, scan.observed_model,
    scan.observed_year, scan.observed_color, scan.observed_plates, scan.location, scan.notes, scan.scanned_at_utc,
  ]);
  return "\uFEFF" + [headers, ...rows].map((row) => row.map(escapeCell).join(",")).join("\r\n") + "\r\n";
}
