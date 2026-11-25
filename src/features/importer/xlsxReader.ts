import { unzipSync } from "fflate";
import { XMLParser, XMLValidator } from "fast-xml-parser";

export type XlsxRow = { rowNumber: number; cells: Record<number, string> };
export type XlsxSheet = { name: string; rows: XlsxRow[] };

const MAX_ZIP_ENTRIES = 500;
const MAX_UNCOMPRESSED_BYTES = 32 * 1024 * 1024;
const MAX_XML_PART_BYTES = 16 * 1024 * 1024;
const MAX_ROWS = 30000;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  processEntities: true,
  trimValues: true,
  parseAttributeValue: false,
});

function asRecord(value: unknown): Record<string, unknown> | null {
  if (Array.isArray(value)) return asRecord(value[0]);
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : null;
}

function asArray(value: unknown): unknown[] {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function textValue(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  const record = asRecord(value);
  if (!record) return "";
  if (typeof record["#text"] === "string") return record["#text"];
  if (typeof record.t === "string") return record.t;
  const richText = asArray(record.r).map((run) => {
    const text = asRecord(run)?.t;
    return typeof text === "string" ? text : "";
  }).join("");
  return richText;
}

function parsePart(files: Record<string, Uint8Array>, path: string): Record<string, unknown> {
  const bytes = files[path];
  if (!bytes) throw new Error(`El libro Excel no contiene ${path}.`);
  if (bytes.byteLength > MAX_XML_PART_BYTES) throw new Error("Una sección del libro Excel supera el límite admitido.");
  const xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(xml) || XMLValidator.validate(xml) !== true) throw new Error("El archivo Excel contiene una sección XML inválida.");
  const result = asRecord(parser.parse(xml));
  if (!result) throw new Error("No se pudo leer la estructura del libro Excel.");
  return result;
}

function validateZipBounds(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lowerBound = Math.max(0, bytes.byteLength - 65557);
  let eocd = -1;
  for (let offset = bytes.byteLength - 22; offset >= lowerBound; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) { eocd = offset; break; }
  }
  if (eocd < 0) throw new Error("El archivo no es un libro .xlsx válido.");
  const entries = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (entries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) throw new Error("No se admiten libros Excel con ZIP64.");
  if (entries > MAX_ZIP_ENTRIES || centralOffset + centralSize > eocd) throw new Error("El libro Excel tiene demasiadas secciones o un índice ZIP inválido.");

  let offset = centralOffset;
  let expanded = 0;
  for (let index = 0; index < entries; index += 1) {
    if (offset + 46 > bytes.byteLength || view.getUint32(offset, true) !== 0x02014b50) throw new Error("El índice interno del libro Excel está dañado.");
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const uncompressed = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    if ((flags & 1) !== 0 || (method !== 0 && method !== 8)) throw new Error("El libro Excel está cifrado o usa una compresión no admitida.");
    if (uncompressed === 0xffffffff) throw new Error("No se admiten libros Excel con ZIP64.");
    if (offset + 46 + nameLength + extraLength + commentLength > bytes.byteLength) throw new Error("El índice interno del libro Excel está incompleto.");
    const name = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    if (name.includes("..") || name.includes("\\")) throw new Error("El libro contiene una ruta interna no admitida.");
    expanded += uncompressed;
    if (uncompressed > MAX_XML_PART_BYTES || expanded > MAX_UNCOMPRESSED_BYTES) throw new Error("El contenido expandido del Excel supera el límite local de 32 MB.");
    offset += 46 + nameLength + extraLength + commentLength;
  }
}

function columnIndex(reference: string): number {
  const match = /^([A-Z]+)/i.exec(reference);
  if (!match) return -1;
  let column = 0;
  for (const character of match[1]!.toUpperCase()) column = column * 26 + character.charCodeAt(0) - 64;
  return column - 1;
}

export function readFirstWorksheet(bytes: Uint8Array): XlsxSheet {
  validateZipBounds(bytes);
  const files = unzipSync(bytes);
  const workbook = parsePart(files, "xl/workbook.xml");
  const relationships = parsePart(files, "xl/_rels/workbook.xml.rels");
  const workbookRoot = asRecord(workbook.workbook);
  const sheets = asArray(asRecord(workbookRoot?.sheets)?.sheet).map(asRecord).filter((item): item is Record<string, unknown> => item !== null);
  const selectedSheet = sheets.find((sheet) => !["hidden", "veryHidden"].includes(String(sheet["@_state"])));
  if (!selectedSheet) throw new Error("El libro Excel no contiene hojas visibles.");
  const relationshipId = String(selectedSheet["@_id"] ?? selectedSheet["@_r:id"] ?? "");
  const sheetName = String(selectedSheet["@_name"] ?? "Hoja 1");
  const relationRoot = asRecord(relationships.Relationships);
  const relation = asArray(relationRoot?.Relationship).map(asRecord).find((item) => item && item["@_Id"] === relationshipId);
  const target = String(relation?.["@_Target"] ?? "");
  if (!target || target.startsWith("/") || target.split("/").some((segment) => segment === "..")) throw new Error("No se pudo resolver la primera hoja del Excel.");
  const sheetPath = target.startsWith("xl/") ? target : `xl/${target}`;
  const worksheet = parsePart(files, sheetPath);

  const sharedStrings: string[] = [];
  if (files["xl/sharedStrings.xml"]) {
    const sharedXml = parsePart(files, "xl/sharedStrings.xml");
    const sharedRoot = asRecord(sharedXml.sst);
    for (const item of asArray(sharedRoot?.si)) sharedStrings.push(textValue(item));
  }

  const sheetRoot = asRecord(worksheet.worksheet);
  const data = asRecord(sheetRoot?.sheetData);
  const worksheetRows = asArray(data?.row);
  if (worksheetRows.length > MAX_ROWS) throw new Error("La hoja supera el límite local de 30 000 filas. Divide el reporte antes de importarlo.");
  const rows = worksheetRows.map((rawRow, index) => {
    const row = asRecord(rawRow);
    const rowNumber = Number(row?.["@_r"] ?? index + 1);
    const cells: Record<number, string> = {};
    for (const rawCell of asArray(row?.c)) {
      const cell = asRecord(rawCell);
      if (!cell) continue;
      const column = columnIndex(String(cell["@_r"] ?? ""));
      if (column < 0) continue;
      const type = String(cell["@_t"] ?? "");
      const value = cell.v;
      if (type === "s") {
        const sharedIndex = Number(textValue(value));
        cells[column] = sharedStrings[sharedIndex] ?? "";
      } else if (type === "inlineStr") {
        cells[column] = textValue(cell.is);
      } else {
        cells[column] = textValue(value);
      }
    }
    return { rowNumber, cells };
  });
  return { name: sheetName, rows };
}
