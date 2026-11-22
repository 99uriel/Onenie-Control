import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { Screen } from "../../components/Screen";
import { Heading } from "../../components/Heading";
import { colors } from "../../theme/tokens";

type InvoiceDetails = {
  uuid: string;
  issuer_rfc: string;
  issuer_name: string;
  series: string | null;
  folio: string | null;
  invoice_date: string;
  certification_date: string | null;
  management_period: string;
  currency: string;
  subtotal_minor: number | null;
  tax_minor: number | null;
  total_minor: number;
  cfdi_status: string;
  administrative_status: string;
  responsible_code: string;
  sha256: string | null;
  original_name: string | null;
  backup_status: string | null;
};
type Concept = { id: string; description: string; quantity: number | null; unit: string | null; amount_minor: number | null };

function money(minor: number | null, currency: string) {
  if (minor === null) return "Sin dato";
  return (minor / 100).toLocaleString("es-MX", { style: "currency", currency });
}

function Info({ label, value }: { label: string; value: string }) {
  return <View style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.border, gap: 4 }}><Text style={{ color: colors.muted, fontSize: 11 }}>{label}</Text><Text selectable style={{ color: colors.text, fontSize: 14 }}>{value}</Text></View>;
}

export default function Invoice() {
  const params = useLocalSearchParams<{ id: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const db = useSQLiteContext();
  const [invoice, setInvoice] = useState<InvoiceDetails | null>(null);
  const [concepts, setConcepts] = useState<Concept[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const result = await db.getFirstAsync<InvoiceDetails>(
          `SELECT i.uuid, i.issuer_rfc, i.issuer_name, i.series, i.folio, i.invoice_date, i.certification_date,
                  i.management_period, i.currency, i.subtotal_minor, i.tax_minor, i.total_minor, i.cfdi_status,
                  i.administrative_status, i.responsible_code, d.sha256, d.original_name, d.backup_status
           FROM invoices i LEFT JOIN invoice_files f ON f.invoice_id = i.id AND f.file_kind = 'XML'
           LEFT JOIN documents d ON d.id = f.document_id WHERE i.id = ? LIMIT 1`,
          id ?? "",
        );
        const conceptRows = result && id ? await db.getAllAsync<Concept>("SELECT id, description, quantity, unit, amount_minor FROM invoice_concepts WHERE invoice_id = (SELECT id FROM invoices WHERE id = ?) ORDER BY line_number", id) : [];
        if (active) {
          setInvoice(result ?? null);
          setConcepts(conceptRows);
          if (!result) setError("No se encontró esta factura en la base local.");
        }
      } catch {
        if (active) setError("No se pudo consultar la ficha local.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [db, id]);

  return <Screen><Pressable accessibilityRole="button" onPress={() => router.back()}><Text style={{ color: colors.accent }}>‹ Volver a facturas</Text></Pressable><Heading title="Ficha de factura" />{loading ? <ActivityIndicator color={colors.accent} /> : null}{error ? <Text accessibilityRole="alert" style={{ color: colors.pending }}>{error}</Text> : null}{invoice ? <>
    <View style={{ padding: 16, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 2 }}><Text style={{ color: colors.text, fontSize: 17, fontWeight: "700" }}>{invoice.issuer_name}</Text><Info label="RFC emisor" value={invoice.issuer_rfc} /><Info label="UUID" value={invoice.uuid} /><Info label="Folio" value={[invoice.series, invoice.folio].filter(Boolean).join("-") || "Sin folio"} /><Info label="Fecha fiscal (sin conversión de zona horaria)" value={invoice.invoice_date} /><Info label="Fecha de certificación" value={invoice.certification_date ?? "Sin dato"} /><Info label="Periodo de gestión" value={invoice.management_period} /></View>
    <View style={{ padding: 16, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 2 }}><Heading title="Importes" /><Info label="Subtotal" value={money(invoice.subtotal_minor, invoice.currency)} /><Info label="Impuestos trasladados" value={money(invoice.tax_minor, invoice.currency)} /><Info label="Total CFDI" value={money(invoice.total_minor, invoice.currency)} /></View>
    {concepts.length ? <View style={{ padding: 16, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 8 }}><Heading title="Conceptos" />{concepts.map((concept) => <Info key={concept.id} label={`${concept.quantity ?? ""} ${concept.unit ?? ""}`.trim() || "Concepto"} value={`${concept.description} · ${money(concept.amount_minor, invoice.currency)}`} />)}</View> : null}
    <View style={{ padding: 16, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 2 }}><Heading title="Archivo local" /><Info label="Nombre original" value={invoice.original_name ?? "No disponible"} /><Info label="SHA-256" value={invoice.sha256 ?? "No disponible"} /><Info label="Estado de respaldo" value={invoice.backup_status ?? "No disponible"} /><Info label="Estado CFDI" value={invoice.cfdi_status} /><Info label="Estado administrativo" value={invoice.administrative_status} /><Info label="Responsable" value={invoice.responsible_code} /></View>
  </> : null}</Screen>;
}
