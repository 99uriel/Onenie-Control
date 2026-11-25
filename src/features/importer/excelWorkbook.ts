import { readLegacyWorksheet } from "./legacyXlsReader";
import { readFirstWorksheet, type XlsxSheet } from "./xlsxReader";

const oleSignature = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const zipSignature = [0x50, 0x4b, 0x03, 0x04];

/** El reporte puede conservar la extensión .xls incluso si cambió el formato al guardarlo. */
export function readControlWorkbook(bytes: Uint8Array): XlsxSheet {
  if (oleSignature.every((value, i) => bytes[i] === value)) return readLegacyWorksheet(bytes);
  if (zipSignature.every((value, i) => bytes[i] === value)) return readFirstWorksheet(bytes);
  throw new Error("El contenido no es un libro Excel binario (.xls) ni un libro .xlsx. Ábrelo en Excel y usa Guardar como .xlsx.");
}
