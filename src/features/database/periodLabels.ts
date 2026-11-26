export function validPeriodKey(value: unknown) {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value >= "1900-01" ? value : undefined;
}

export function periodLabel(periodKey: string) {
  const [year, month] = periodKey.split("-").map(Number);
  const label = new Date(year, month - 1, 1).toLocaleDateString("es-MX", { month: "long", year: "numeric" });
  return label.charAt(0).toLocaleUpperCase("es-MX") + label.slice(1);
}
