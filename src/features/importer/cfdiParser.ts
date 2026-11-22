import { XMLParser, XMLValidator } from "fast-xml-parser";

export type ParsedCfdiConcept = {
  productServiceCode: string | null;
  identificationNumber: string | null;
  quantity: number | null;
  unit: string | null;
  description: string;
  unitPriceMinor: number | null;
  amountMinor: number | null;
};

export type ParsedCfdi = {
  uuid: string;
  issuerRfc: string;
  issuerName: string;
  series: string | null;
  folio: string | null;
  invoiceDate: string;
  certificationDate: string | null;
  paymentForm: string | null;
  currency: string;
  subtotalMinor: number | null;
  taxMinor: number | null;
  totalMinor: number;
  issuePeriod: string;
  concepts: ParsedCfdiConcept[];
};

export class CfdiImportError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "CfdiImportError";
  }
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  processEntities: true,
  trimValues: true,
  parseAttributeValue: false,
});

function record(value: unknown): Record<string, unknown> | null {
  if (Array.isArray(value)) return record(value[0]);
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : null;
}

function child(parent: Record<string, unknown> | null, name: string): Record<string, unknown> | null {
  return record(parent?.[name]);
}

function attr(node: Record<string, unknown> | null, name: string): string | null {
  const value = node?.[`@_${name}`];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function requiredAttr(node: Record<string, unknown> | null, name: string, label: string): string {
  const value = attr(node, name);
  if (!value) throw new CfdiImportError("CAMPO_REQUERIDO", `Falta ${label} en el XML.`);
  return value;
}

function decimalToMinor(value: string | null, label: string, required: boolean): number | null {
  if (value === null) {
    if (required) throw new CfdiImportError("IMPORTE_INVALIDO", `Falta ${label} en el XML.`);
    return null;
  }
  const match = /^(\d{1,13})(?:\.(\d{1,8}))?$/.exec(value);
  if (!match || (match[2]?.length ?? 0) > 2 && !/^0*$/.test(match[2]!.slice(2))) {
    throw new CfdiImportError("PRECISION_NO_SOPORTADA", `${label} no tiene una precisión monetaria compatible.`);
  }
  const whole = BigInt(match[1]!);
  const decimals = (match[2] ?? "").slice(0, 2).padEnd(2, "0");
  const result = whole * 100n + BigInt(decimals || "0");
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new CfdiImportError("IMPORTE_FUERA_DE_RANGO", `${label} excede el rango admitido.`);
  return Number(result);
}

function datePeriod(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(value);
  if (!match) throw new CfdiImportError("FECHA_INVALIDA", "La fecha fiscal del comprobante no es válida.");
  const [, year, month, day, hour, minute, second] = match;
  const check = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)));
  if (check.getUTCFullYear() !== Number(year) || check.getUTCMonth() + 1 !== Number(month) || check.getUTCDate() !== Number(day) || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) {
    throw new CfdiImportError("FECHA_INVALIDA", "La fecha fiscal del comprobante no es válida.");
  }
  return `${year}-${month}`;
}

export function parseCfdiXml(xml: string): ParsedCfdi {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new CfdiImportError("XML_NO_ADMITIDO", "El XML contiene declaraciones no admitidas.");
  const validation = XMLValidator.validate(xml);
  if (validation !== true) throw new CfdiImportError("XML_MALFORMADO", "El archivo no contiene XML bien formado.");

  let parsed: Record<string, unknown>;
  try {
    parsed = record(parser.parse(xml)) ?? {};
  } catch {
    throw new CfdiImportError("XML_MALFORMADO", "No se pudo leer la estructura del XML.");
  }
  const comprobante = child(parsed, "Comprobante");
  if (!comprobante) throw new CfdiImportError("NO_ES_CFDI", "No se encontró un comprobante CFDI.");
  if (attr(comprobante, "Version") !== "4.0") throw new CfdiImportError("VERSION_NO_SOPORTADA", "Por ahora solo se admite CFDI versión 4.0.");
  if (attr(comprobante, "TipoDeComprobante") !== "I") throw new CfdiImportError("TIPO_NO_ADMITIDO", "Por ahora solo se importan CFDI de ingreso (tipo I).");

  const emisor = child(comprobante, "Emisor");
  const issuerRfc = requiredAttr(emisor, "Rfc", "el RFC del emisor").toUpperCase();
  const issuerName = requiredAttr(emisor, "Nombre", "el nombre del emisor");
  const invoiceDate = requiredAttr(comprobante, "Fecha", "la fecha fiscal");
  const issuePeriod = datePeriod(invoiceDate);
  const complemento = child(comprobante, "Complemento");
  const stamp = child(complemento, "TimbreFiscalDigital");
  const uuid = requiredAttr(stamp, "UUID", "el UUID del timbre fiscal").toUpperCase();
  if (!/^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/.test(uuid)) {
    throw new CfdiImportError("UUID_INVALIDO", "El UUID no tiene el formato esperado.");
  }
  const currency = requiredAttr(comprobante, "Moneda", "la moneda").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new CfdiImportError("MONEDA_INVALIDA", "La clave de moneda no es válida.");

  const conceptsNode = child(comprobante, "Conceptos");
  const rawConcepts = conceptsNode?.Concepto;
  const conceptNodes = (Array.isArray(rawConcepts) ? rawConcepts : rawConcepts ? [rawConcepts] : []).map(record).filter((item): item is Record<string, unknown> => item !== null);
  const concepts = conceptNodes.map((node) => ({
    productServiceCode: attr(node, "ClaveProdServ"),
    identificationNumber: attr(node, "NoIdentificacion"),
    quantity: attr(node, "Cantidad") !== null && Number.isFinite(Number(attr(node, "Cantidad"))) ? Number(attr(node, "Cantidad")) : null,
    unit: attr(node, "ClaveUnidad") ?? attr(node, "Unidad"),
    description: requiredAttr(node, "Descripcion", "la descripción de un concepto"),
    unitPriceMinor: decimalToMinor(attr(node, "ValorUnitario"), "el valor unitario", false),
    amountMinor: decimalToMinor(attr(node, "Importe"), "el importe del concepto", false),
  }));

  return {
    uuid,
    issuerRfc,
    issuerName,
    series: attr(comprobante, "Serie"),
    folio: attr(comprobante, "Folio"),
    invoiceDate,
    certificationDate: attr(stamp, "FechaTimbrado"),
    paymentForm: attr(comprobante, "FormaPago"),
    currency,
    subtotalMinor: decimalToMinor(attr(comprobante, "SubTotal"), "el subtotal", false),
    taxMinor: decimalToMinor(attr(child(comprobante, "Impuestos"), "TotalImpuestosTrasladados"), "los impuestos trasladados", false),
    totalMinor: decimalToMinor(attr(comprobante, "Total"), "el total", true)!,
    issuePeriod,
    concepts,
  };
}
