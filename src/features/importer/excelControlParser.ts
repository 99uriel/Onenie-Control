import type { XlsxRow } from "./xlsxReader";

export type ExcelControlRow = {
  rowNumber: number;
  uuid: string;
  issuerRfc: string;
  issuerName: string;
  invoiceDate: string;
  certificationDate: string | null;
  totalMinor: number;
  cfdiType: string;
  isCancelled: boolean;
  cancellationDate: string | null;
};
export type ExcelRowIssue = { rowNumber: number; code: string; details: string; uuid?: string };
export type ParsedExcelControl = { rows: ExcelControlRow[]; issues: ExcelRowIssue[]; skippedTypes: number; duplicates: number; sheetName: string; omitted: { rowNumber: number; kind: "SKIPPED" | "DUPLICATE"; uuid?: string; details?: string }[] };

function normalizeHeader(value: string) {
  return value.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/gi, " ").trim().toLowerCase();
}

function findHeaderRow(rows: XlsxRow[]) {
  const max = Math.min(rows.length, 50);
  for (let index = 0; index < max; index += 1) {
    const cells = rows[index]!.cells;
    const values = [0, 1, 2, 6, 8, 9, 10].map((column) => normalizeHeader(cells[column] ?? ""));
    if (values[0] === "uuid" && values[1].includes("rfc") && values[2].includes("nombre") && values[3].includes("fecha") && values[4].includes("total") && values[5].includes("tipo") && values[6].includes("estatus")) {
      return index;
    }
  }
  return -1;
}

function dateCell(value: string | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?))?$/.exec(raw);
  if (iso) {
    const [year, month, day] = iso.slice(1, 4).map(Number);
    const check = new Date(Date.UTC(year!, month! - 1, day!));
    if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day) return null;
    return iso[4] ? `${raw.slice(0, 10)}T${iso[4]}` : raw;
  }
  const serial = Number(raw);
  if (Number.isFinite(serial) && serial >= 1 && serial <= 2958465) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000);
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
  }
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(raw);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === day) {
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }
  return null;
}

function moneyToMinor(value: string | undefined): number | null {
  if (!value?.trim()) return null;
  let raw = value.trim().replace(/[\s$]/g, "");
  if (raw.includes(",") && raw.includes(".")) raw = raw.replace(/,/g, "");
  else if (raw.includes(",")) raw = /,\d{1,2}$/.test(raw) ? raw.replace(",", ".") : raw.replace(/,/g, "");
  const match = /^(\d{1,13})(?:\.(\d{1,8}))?$/.exec(raw);
  if (!match || ((match[2]?.length ?? 0) > 2 && !/^0*$/.test(match[2]!.slice(2)))) return null;
  const result = BigInt(match[1]!) * 100n + BigInt((match[2] ?? "").slice(0, 2).padEnd(2, "0") || "0");
  return result <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(result) : null;
}

function parseRow(row: XlsxRow): ExcelControlRow {
  const uuid = (row.cells[0] ?? "").trim().toUpperCase();
  const issuerRfc = (row.cells[1] ?? "").trim().toUpperCase();
  const issuerName = (row.cells[2] ?? "").trim();
  const invoiceDate = dateCell(row.cells[6]);
  const totalMinor = moneyToMinor(row.cells[8]);
  if (!/^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/.test(uuid)) throw new Error("UUID vacío o con formato inválido.");
  if (!/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(issuerRfc)) throw new Error("RFC emisor vacío o con formato inválido.");
  if (!issuerName) throw new Error("Falta el nombre del emisor.");
  if (!invoiceDate) throw new Error("La fecha de emisión está vacía o no se reconoce.");
  if (totalMinor === null) throw new Error("El total está vacío o no tiene una precisión monetaria admitida.");
  const status = (row.cells[10] ?? "").trim();
  return {
    rowNumber: row.rowNumber,
    uuid,
    issuerRfc,
    issuerName,
    invoiceDate,
    certificationDate: dateCell(row.cells[7]),
    totalMinor,
    cfdiType: "I",
    isCancelled: status === "0",
    cancellationDate: dateCell(row.cells[11]),
  };
}

function comparisonKey(row: ExcelControlRow) {
  return JSON.stringify([row.issuerRfc, normalizeHeader(row.issuerName), row.invoiceDate.slice(0, 10), row.totalMinor, row.isCancelled, row.cancellationDate]);
}

export function parseExcelControl(rows: XlsxRow[], sheetName: string): ParsedExcelControl {
  const headerIndex = findHeaderRow(rows);
  if (headerIndex < 0) throw new Error("No se encontró la fila de encabezados esperada (UUID, RFC Emisor, Nombre Emisor, Fecha emisión, Total, Tipo CFDI y Estatus en A, B, C, G, I, J y K).");
  const issues: ExcelRowIssue[] = [];
  const parsedRows: ExcelControlRow[] = [];
  const seen = new Map<string, string>();
  const omitted: ParsedExcelControl["omitted"] = [];
  let skippedTypes = 0;
  let duplicates = 0;

  for (const row of rows.slice(headerIndex + 1)) {
    const hasData = Object.values(row.cells).some((value) => value.trim() !== "");
    if (!hasData) continue;
    const type = normalizeHeader(row.cells[9] ?? "");
    if (!type) { issues.push({ rowNumber: row.rowNumber, code: "TIPO_CFDI_VACIO", details: "Falta el tipo CFDI en la columna J." }); continue; }
    if (["p", "pago", "e", "egreso", "t", "traslado", "n", "nomina"].includes(type)) {
      skippedTypes += 1;
      omitted.push({ rowNumber: row.rowNumber, kind: "SKIPPED", details: `Tipo CFDI: ${type}` });
      continue;
    }
    if (type !== "i" && type !== "ingreso") {
      issues.push({ rowNumber: row.rowNumber, code: "TIPO_CFDI_DESCONOCIDO", details: "El tipo de CFDI de la columna J no se reconoce." });
      continue;
    }
    try {
      const parsed = parseRow(row);
      const previous = seen.get(parsed.uuid);
      if (previous !== undefined) {
        if (previous === comparisonKey(parsed)) {
          duplicates += 1;
          omitted.push({ rowNumber: row.rowNumber, kind: "DUPLICATE", uuid: parsed.uuid });
          continue;
        }
        issues.push({ rowNumber: row.rowNumber, code: "UUID_DUPLICADO_EN_EXCEL", details: "El UUID aparece más de una vez con datos distintos; la fila requiere revisión.", uuid: parsed.uuid });
        continue;
      }
      seen.set(parsed.uuid, comparisonKey(parsed));
      parsedRows.push(parsed);
    } catch (error) {
      issues.push({ rowNumber: row.rowNumber, code: "FILA_EXCEL_INVALIDA", details: error instanceof Error ? error.message : "La fila no cumple el formato esperado." });
    }
  }

  return { rows: parsedRows, issues, skippedTypes, duplicates, sheetName, omitted };
}
