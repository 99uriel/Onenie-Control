import { read, utils, type WorkBook } from "xlsx";
import type { XlsxRow, XlsxSheet } from "./xlsxReader";

const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const MAX_BYTES = 15 * 1024 * 1024;
const MAX_ROWS = 30_000;
const CONTROL_COLUMNS = 12; // A–L in the SAT control export.

export function readLegacyWorksheet(bytes: Uint8Array): XlsxSheet {
  if (bytes.length > MAX_BYTES) throw new Error("El archivo Excel supera el límite local de 15 MB.");
  if (bytes.length < 512 || !OLE_SIGNATURE.every((byte, i) => bytes[i] === byte)) {
    throw new Error("El archivo no contiene un libro Excel binario (.xls) válido.");
  }

  let book: WorkBook;
  try {
    book = read(bytes, {
      type: "array", dense: true, sheetRows: MAX_ROWS + 1, cellText: false,
      cellHTML: false, cellFormula: false, cellDates: false, bookVBA: false,
    });
  } catch (error) {
    if (error instanceof Error && /password|encrypt/i.test(error.message)) {
      throw new Error("El libro Excel está cifrado. Selecciona una copia sin contraseña.");
    }
    throw new Error("No se pudo leer el libro Excel binario (.xls). Comprueba que se abra correctamente en Excel.");
  }

  const name = book.Workbook?.Sheets?.find(({ name: sheetName, Hidden }) => {
    if (!sheetName || Hidden) return false;
    const sheet = book.Sheets[sheetName];
    return sheet && (!sheet["!type"] || sheet["!type"] === "sheet");
  })?.name;
  if (!name) throw new Error("El libro .xls no contiene una hoja de cálculo visible.");

  const sheet = book.Sheets[name]!;
  const range = sheet["!fullref"] ?? sheet["!ref"];
  const data = sheet["!data"] ?? [];
  if (data.length > MAX_ROWS || (range && utils.decode_range(range).e.r >= MAX_ROWS)) {
    throw new Error("La hoja Excel supera el límite de 30 000 filas.");
  }
  const uses1904Dates = book.Workbook?.WBProps?.date1904 === true;
  const rows: XlsxRow[] = [];
  data.forEach((sourceRow, rowIndex) => {
    const cells: Record<number, string> = {};
    for (let col = 0; col < CONTROL_COLUMNS; col++) {
      const cell = sourceRow?.[col];
      if (!cell || cell.v == null || cell.t === "z") continue;
      // Date columns use serials measured from 1899-12-30 in the shared parser.
      if (uses1904Dates && cell.t === "n" && (col === 6 || col === 7 || col === 11)) {
        cells[col] = String(Number(cell.v) + 1462);
      } else {
        cells[col] = cell.t === "e" ? "#ERROR!" : String(cell.v);
      }
    }
    if (Object.keys(cells).length) rows.push({ rowNumber: rowIndex + 1, cells });
  });
  return { name, rows };
}
