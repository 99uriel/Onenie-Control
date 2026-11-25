export type ResponsibleKind = "PERSON" | "AREA";

export type ResponsibleRuleRow = {
  issuerRfc: string;
  responsibleName: string;
  responsibleKind: ResponsibleKind;
  responsibleCode: string;
};

function normalizeHeader(value: string) {
  return value.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\s-]+/g, "_").toUpperCase();
}

function normalizeName(value: string) {
  return value.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").toUpperCase();
}

function parseRows(source: string, delimiter: "," | ";") {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const text = source.replace(/^\uFEFF/, "");

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field.length === 0) quoted = true;
    else if (char === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (quoted) throw new Error("El CSV contiene una comilla sin cerrar.");
  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}

function delimiterFor(header: string): "," | ";" {
  let commas = 0;
  let semicolons = 0;
  let quoted = false;
  for (let index = 0; index < header.length; index += 1) {
    const char = header[index];
    if (char === '"' && header[index + 1] === '"' && quoted) index += 1;
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === ",") commas += 1;
    else if (!quoted && char === ";") semicolons += 1;
  }
  return semicolons > commas ? ";" : ",";
}

function slug(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function parseKind(value: string, line: number): ResponsibleKind {
  const kind = normalizeHeader(value);
  if (["PERSONA", "PERSON"].includes(kind)) return "PERSON";
  if (["AREA", "DEPARTAMENTO"].includes(kind)) return "AREA";
  throw new Error(`Fila ${line}: TIPO_RESPONSABLE debe ser PERSONA o AREA.`);
}

export function parseResponsibleRulesCsv(source: string): ResponsibleRuleRow[] {
  const firstLine = source.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "";
  const rows = parseRows(source, delimiterFor(firstLine));
  if (rows.length < 2) throw new Error("El CSV debe tener encabezados y al menos una regla.");
  const headers = rows[0].map(normalizeHeader);
  const expected = ["RFC_EMISOR", "RESPONSABLE", "TIPO_RESPONSABLE"];
  const indexes = expected.map((name) => headers.indexOf(name));
  if (indexes.some((index) => index < 0)) {
    throw new Error("Encabezados requeridos: RFC_EMISOR, RESPONSABLE, TIPO_RESPONSABLE.");
  }

  const rules: ResponsibleRuleRow[] = [];
  const seenRfc = new Set<string>();
  const seenResponsible = new Map<string, { name: string; kind: ResponsibleKind }>();
  for (const [index, cells] of rows.slice(1).entries()) {
    const line = index + 2;
    if (cells.length < headers.length) throw new Error(`Fila ${line}: faltan columnas.`);
    const issuerRfc = (cells[indexes[0]] ?? "").replace(/\s+/g, "").toUpperCase();
    const responsibleName = (cells[indexes[1]] ?? "").trim().replace(/\s+/g, " ");
    const responsibleKind = parseKind(cells[indexes[2]] ?? "", line);
    if (!/^[A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3}$/.test(issuerRfc)) {
      throw new Error(`Fila ${line}: RFC_EMISOR no tiene un formato RFC válido.`);
    }
    if (!responsibleName || responsibleName.length > 100) {
      throw new Error(`Fila ${line}: RESPONSABLE debe tener entre 1 y 100 caracteres.`);
    }
    if (seenRfc.has(issuerRfc)) throw new Error(`Fila ${line}: RFC_EMISOR duplicado en el CSV.`);
    seenRfc.add(issuerRfc);
    const responsibleCode = `${responsibleKind.toLowerCase()}:${slug(responsibleName)}`;
    if (responsibleCode.endsWith(":")) throw new Error(`Fila ${line}: RESPONSABLE no genera una clave válida.`);
    const prior = seenResponsible.get(responsibleCode);
    if (prior && (prior.kind !== responsibleKind || normalizeName(prior.name) !== normalizeName(responsibleName))) {
      throw new Error(`Fila ${line}: dos responsables distintos generan la misma clave local.`);
    }
    seenResponsible.set(responsibleCode, { name: responsibleName, kind: responsibleKind });
    rules.push({ issuerRfc, responsibleName, responsibleKind, responsibleCode });
  }
  if (!rules.length) throw new Error("El CSV no contiene reglas válidas.");
  return rules;
}
