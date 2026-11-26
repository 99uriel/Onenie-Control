import { read, utils, write, type CellObject } from "xlsx";
import { isValidVin, normalizeVin } from "./inventoryRepository";
import { departments, type CapturedVehicle, type Department, type ReconciliationRow, type ReferencedVehicle } from "./physicalInventoryRepository";

export const inventoryFileLimit = 15 * 1024 * 1024;
const rowLimit = 30_000;
const fields = ["model", "color", "plate"] as const;

const headers = {
  model: ["MODELO"],
  color: ["COLOR1", "COLOR", "COLORPRINCIPAL"],
  plate: ["PLACAS", "PLACA"],
  vin: ["NUMERODESERIE", "NUMEROSERIE", "VIN", "SERIE"],
};

function normalizeHeader(text: string) {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function cellText(cell: CellObject | undefined) {
  const value = cell?.t === "s" || cell?.t === "n" ? String(cell.w ?? cell.v ?? "").trim() : "";
  return /^[.\-]+$/.test(value) ? "" : value;
}

export function readInventoryWorkbook(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > inventoryFileLimit) throw new Error("Selecciona un Excel de hasta 15 MB.");
  const biff = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((value, index) => bytes[index] === value);
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!biff && !zip) throw new Error("El archivo debe ser un libro Excel .xls o .xlsx.");

  const book = read(bytes, { type: "array", dense: true, sheetRows: rowLimit + 1, cellHTML: false, cellFormula: false });
  for (const [index, name] of book.SheetNames.entries()) {
    if (book.Workbook?.Sheets?.[index]?.Hidden) continue;
    const sheet = book.Sheets[name];
    const rows = sheet?.["!data"] ?? [];
    const headerRow = rows.slice(0, 30).findIndex((row) => {
      const names = row?.map((cell) => normalizeHeader(cellText(cell))) ?? [];
      return Object.values(headers).every((options) => options.some((option) => names.includes(option)));
    });
    if (headerRow < 0) continue;
    const range = sheet["!fullref"] ?? sheet["!ref"];
    if (rows.length > rowLimit || (range && utils.decode_range(range).e.r >= rowLimit)) {
      throw new Error("La hoja supera el límite de 30 000 filas.");
    }

    const names = rows[headerRow].map((cell) => normalizeHeader(cellText(cell)));
    const column = (field: keyof typeof headers) => {
      for (const alias of headers[field]) {
        const match = names.indexOf(alias);
        if (match >= 0) return match;
      }
      throw new Error("Falta una columna de inventario.");
    };
    const positions = { vin: column("vin"), model: column("model"), color: column("color"), plate: column("plate") };
    const departmentColumn = names.indexOf("DEPARTAMENTO");

    const grouped = new Map<string, Record<typeof fields[number], Map<string, string>> & { departments: Set<Department | null> }>();
    let invalidRows = 0;
    for (const row of rows.slice(headerRow + 1)) {
      if (!row) continue;
      const rawVin = cellText(row[positions.vin]);
      const values = { model: cellText(row[positions.model]), color: cellText(row[positions.color]), plate: cellText(row[positions.plate]) };
      if (!rawVin && fields.every((field) => !values[field])) continue;
      if (!isValidVin(rawVin)) {
        invalidRows += 1;
        continue;
      }
      const vin = normalizeVin(rawVin);
      const previous = grouped.get(vin) ?? { model: new Map(), color: new Map(), plate: new Map(), departments: new Set<Department | null>() };
      const rawDepartment = normalizeHeader(cellText(row[departmentColumn]));
      const department = departments.find((name) => normalizeHeader(name) === rawDepartment) ?? null;
      previous.departments.add(department);
      for (const field of fields) {
        const value = values[field];
        if (value && !previous[field].has(value.toUpperCase())) previous[field].set(value.toUpperCase(), value);
      }
      grouped.set(vin, previous);
    }

    const vehicles: ReferencedVehicle[] = Array.from(grouped, ([vin, values]) => {
      const single = (field: typeof fields[number]) => values[field].size === 1 ? values[field].values().next().value ?? "" : "";
      return { vin, model: single("model"), color: single("color"), plate: single("plate"),
        conflicted: fields.some((field) => values[field].size > 1),
        department: values.departments.size === 1 ? values.departments.values().next().value ?? null : null };
    });
    if (!vehicles.length) throw new Error("La hoja no contiene VIN completos de 17 caracteres.");
    return { vehicles, invalidRows };
  }
  throw new Error("No encontré una hoja con Modelo, Color1, Placas y Número de Serie (VIN).");
}

export function buildPhysicalInventoryExcel(department: Department, vehicles: CapturedVehicle[], reconciliation?: ReconciliationRow[]) {
  const data = [["MODELO", "COLOR", "PLACA", "VIN", "OBSERVACIÓN"]];
  for (const vehicle of vehicles) {
    const referenceNote = vehicle.reference_status === "UNLISTED" ? "Sin registro en la base"
      : vehicle.reference_status === "CONFLICT" ? "Datos distintos en la base" : "";
    data.push([vehicle.model, vehicle.color, vehicle.plate, vehicle.vin, [referenceNote, vehicle.observation].filter(Boolean).join(" · ")]);
  }
  const sheet = utils.aoa_to_sheet(data);
  sheet["!cols"] = [30, 20, 17, 23, 68].map((wch) => ({ wch }));
  sheet["!autofilter"] = { ref: "A1:E" + data.length };
  const book = utils.book_new();
  utils.book_append_sheet(book, sheet, department);
  if (reconciliation) {
    const rows = [["ESTADO", ...data[0]], ...reconciliation.map((item) =>
      [item.status, item.model, item.color, item.plate, item.vin, item.observation])];
    const review = utils.aoa_to_sheet(rows);
    review["!cols"] = [17, 30, 20, 17, 23, 68].map((wch) => ({ wch }));
    review["!autofilter"] = { ref: "A1:F" + rows.length };
    utils.book_append_sheet(book, review, "Conciliación");
  }
  return new Uint8Array(write(book, { bookType: "xlsx", type: "array", compression: true }) as ArrayBuffer);
}
