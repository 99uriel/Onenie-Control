const labels = {
  base: "sub\\s*total|base(?: imponible)?",
  taxes: "iva|impuestos(?: trasladados)?",
  withholdings: "retenciones|impuestos retenidos|iva retenido",
  total: "total(?: a pagar| general| de la orden)?|importe total",
};

export function parseMxnAmount(raw: string) {
  const value = raw.trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{2})?$/.test(value)) {
    throw new Error("Usa importes como 1250.00, con punto decimal y dos centavos.");
  }
  const [units, cents = "00"] = value.replace(/,/g, "").split(".");
  const minor = Number(units + cents);
  if (!Number.isSafeInteger(minor)) throw new Error("El importe está fuera del rango admitido.");
  return minor;
}

export function extractOrderAmounts(pages: string[]) {
  const text = pages.join("\n\f\n").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u00a0\u202f]/g, " ");
  const find = (label: string) => {
    const pattern = new RegExp(
      `^[ \\t]*(?:${label})[ \\t]*:?[ \\t]*\\n?[ \\t]*(?:MXN[ \\t]*)?\\$?[ \\t]*([0-9][0-9,.]*)(?:[ \\t]*MXN)?[ \\t]*$`, "gim",
    );
    const matches = [...new Set([...text.matchAll(pattern)].map((match) => {
      try { return parseMxnAmount(match[1]); } catch { return null; }
    }))];
    return matches.length === 1 ? matches[0] : null;
  };
  return { base: find(labels.base), taxes: find(labels.taxes), withholdings: find(labels.withholdings), total: find(labels.total) };
}
