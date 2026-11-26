import { useCallback, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { Screen } from "../../components/Screen";
import { Heading } from "../../components/Heading";
import { InvoiceListSkeleton, useDelayedLoading } from "../../components/LoadingSkeleton";
import { colors } from "../../theme/tokens";
import { invoicePaidSql, invoiceReadyForPaymentSql } from "../../features/database/invoicePaymentRepository";
import { pendingInvoiceFilter, pendingInvoiceFilters, type PendingInvoiceFilter } from "../../features/database/invoicePendingFilters";
import { periodLabel, validPeriodKey } from "../../features/database/periodLabels";

const segments = ["Mías", "Otras áreas", "Por clasificar"];
const filters = ["Todas", "Para enviar a pago", "Esperando pago", "Pagadas", "Sin póliza", "Sin OC", "Sin XML", "Canceladas"];
const segmentSql: Record<string, string> = {
  "Mías": "i.responsible_id IN (SELECT id FROM responsibles WHERE is_mine = 1 AND is_active = 1)",
  "Otras áreas": "i.responsible_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM responsibles mine WHERE mine.id = i.responsible_id AND mine.is_mine = 1)",
  "Por clasificar": "i.responsible_id IS NULL",
};
type InvoiceRow = {
  id: string;
  uuid: string;
  issuer_name: string;
  folio: string | null;
  invoice_date: string;
  management_period: string;
  total_minor: number;
  currency: string;
  administrative_status: string;
  has_accounting_entry: number;
  sent_to_payment: number;
  has_xml: number;
  paid_minor: number;
};

const filterSql: Record<string, string> = {
  "Para enviar a pago": invoiceReadyForPaymentSql,
  "Esperando pago": pendingInvoiceFilters.pago.sql,
  Pagadas: invoicePaidSql,
  "Sin póliza": "COALESCE(t.has_accounting_entry, 0) = 0",
  "Sin OC": pendingInvoiceFilters.oc.sql,
  "Sin XML": "NOT EXISTS (SELECT 1 FROM invoice_files f WHERE f.invoice_id = i.id AND f.file_kind = 'XML')",
  Canceladas: "i.cfdi_status = 'CANCELLED' OR i.administrative_status IN ('CANCELLED_BY_SUPPLIER', 'CANCELLED_VERIFIED')",
};

function money(minor: number, currency: string) {
  return (minor / 100).toLocaleString("es-MX", { style: "currency", currency });
}

function statusLabel(status: string) {
  const labels: Record<string, string> = { RETURNED: "Devuelta", RECEIVED: "Recibida", PENDING_REGISTRATION: "Pendiente de registro", REGISTERED: "Registrada", IN_PROCESS: "En proceso", CLOSED: "Cerrada", CANCELLED_BY_SUPPLIER: "Cancelada por proveedor", CANCELLED_VERIFIED: "Cancelación verificada" };
  return labels[status] ?? status;
}

export default function Facturas() {
  const params = useLocalSearchParams<{ pendiente?: string; periodo?: string; acceso?: string }>();
  const pending = pendingInvoiceFilter(params.pendiente);
  const period = validPeriodKey(params.periodo);
  const shortcut = pending && period ? { pending, period } : undefined;
  return <InvoiceList key={shortcut ? `${pending}:${period}:${params.acceso ?? ""}` : "general"} shortcut={shortcut} />;
}

function InvoiceList({ shortcut }: { shortcut?: { pending: PendingInvoiceFilter; period: string } }) {
  const db = useSQLiteContext();
  const pending = shortcut?.pending;
  const period = shortcut?.period;
  const [segment, setSegment] = useState("Mías");
  const [filter, setFilter] = useState("Todas");
  const [search, setSearch] = useState("");
  const [filtersVisible, setFiltersVisible] = useState(false);
  const [rows, setRows] = useState<InvoiceRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const showLoadingSkeleton = useDelayedLoading(loading);

  useFocusEffect(useCallback(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setLoadError("");
      try {
        const conditions = ["i.reversed_at_utc IS NULL"];
        const values: (string | number)[] = [];
        if (pending && period) {
          conditions.push("i.management_period = ?", `(${pendingInvoiceFilters[pending].sql})`);
          values.push(period);
        } else {
          conditions.push(`(${segmentSql[segment]})`);
          if (filter !== "Todas") conditions.push(`(${filterSql[filter]})`);
        }
        const term = search.trim();
        if (term) {
          conditions.push("(i.issuer_name_normalized LIKE ? OR i.issuer_rfc LIKE ? OR i.uuid LIKE ? OR COALESCE(i.folio, '') LIKE ? OR EXISTS (SELECT 1 FROM invoice_concepts c WHERE c.invoice_id = i.id AND c.description_normalized LIKE ?))");
          const like = `%${term}%`;
          values.push(like, like, like.toUpperCase(), like, like);
        }
        const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
        const result = await db.getAllAsync<InvoiceRow>(
          `SELECT i.id, i.uuid, i.issuer_name, i.folio, i.invoice_date, i.management_period, i.total_minor,
                  i.currency, CASE WHEN i.returned_at_utc IS NOT NULL AND i.cfdi_status <> 'CANCELLED' THEN 'RETURNED' ELSE i.administrative_status END AS administrative_status, COALESCE(t.has_accounting_entry, 0) AS has_accounting_entry,
                  COALESCE(t.sent_to_payment, 0) AS sent_to_payment,
                  EXISTS (SELECT 1 FROM invoice_files f WHERE f.invoice_id = i.id AND f.file_kind = 'XML') AS has_xml,
                  COALESCE(p.paid_minor, 0) AS paid_minor
           FROM invoices i
           LEFT JOIN invoice_tracking t ON t.invoice_id = i.id
           LEFT JOIN invoice_payment_summary p ON p.invoice_id = i.id
           ${where}
           ORDER BY i.invoice_date DESC, i.created_at_utc DESC`,
          ...values,
        );
        if (active) setRows(result);
      } catch {
        if (active) setLoadError("No se pudieron leer las facturas locales.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [db, filter, pending, period, search, segment]));

  return <Screen>
    <Heading title="Facturas" />
    {pending && period ? <View style={{ padding: 12, gap: 4, borderRadius: 14, backgroundColor: colors.surface }}>
      <Text style={{ color: colors.text, fontWeight: "600" }}>{pendingInvoiceFilters[pending].label}</Text>
      <Text style={{ color: colors.muted }}>{periodLabel(period)} · Todas las áreas</Text>
      <Pressable accessibilityRole="button" onPress={() => router.setParams({ pendiente: "", periodo: "" })} style={{ minHeight: 44, justifyContent: "center" }}>
        <Text style={{ color: colors.accent }}>Volver a la lista general</Text>
      </Pressable>
    </View> : <View style={{ flexDirection: "row", padding: 4, borderRadius: 14, backgroundColor: colors.surface, gap: 4 }}>
      {segments.map((item) => <Pressable key={item} onPress={() => setSegment(item)} style={{ flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 11, backgroundColor: segment === item ? colors.surfaceAlt : "transparent" }}><Text style={{ color: segment === item ? colors.accent : colors.muted, fontSize: 12, fontWeight: segment === item ? "600" : "500" }}>{item}</Text></Pressable>)}
    </View>}
    <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}><View style={{ flex: 1, height: 48, paddingHorizontal: 14, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, flexDirection: "row", alignItems: "center", gap: 8 }}><Text style={{ color: colors.muted, fontSize: 18 }}>⌕</Text><TextInput value={search} onChangeText={setSearch} placeholder="Buscar proveedor, concepto, UUID…" placeholderTextColor={colors.muted} style={{ flex: 1, color: colors.text, fontSize: 13 }} /></View>{!shortcut ? <Pressable accessibilityRole="button" accessibilityLabel="Filtros" onPress={() => setFiltersVisible(true)} style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center", borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }}><Text style={{ color: colors.secondary, fontSize: 20 }}>☷</Text></Pressable> : null}</View>
    {!shortcut ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>{filters.map((item) => <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: filter === item }} onPress={() => setFilter(item)} style={{ minHeight: 44, paddingHorizontal: 14, justifyContent: "center", borderRadius: 22, borderWidth: 1, borderColor: filter === item ? colors.accent : colors.border, backgroundColor: filter === item ? colors.surfaceAlt : colors.surface }}><Text style={{ color: filter === item ? colors.accent : colors.secondary, fontSize: 12 }}>{item}</Text></Pressable>)}</ScrollView> : null}
    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 4 }}><Text style={{ color: colors.secondary, fontSize: 13 }}>{rows.length} {rows.length === 1 ? "factura" : "facturas"} locales</Text><Text style={{ color: colors.muted, fontSize: 12 }}>Periodo y datos locales</Text></View>
    {loading && showLoadingSkeleton && rows.length === 0 ? <InvoiceListSkeleton /> : null}
    {loading && rows.length > 0 ? <ActivityIndicator color={colors.accent} /> : null}
    {loadError ? <Text accessibilityRole="alert" style={{ color: colors.pending, fontSize: 13 }}>{loadError}</Text> : null}
    {!loading && !loadError && rows.length === 0 ? <View style={{ minHeight: 190, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", padding: 22, gap: 10 }}><Text style={{ fontSize: 24, color: colors.muted }}>▤</Text><Text style={{ color: colors.text, fontSize: 15, fontWeight: "600" }}>{filter === "Sin OC" ? "No hay facturas sin OC" : "Sin coincidencias locales"}</Text><Text style={{ color: colors.muted, fontSize: 13, textAlign: "center", lineHeight: 19 }}>{!shortcut && filter === "Todas" && !search ? "Importa XML CFDI para consultar tus facturas sin conexión." : "No hay facturas para este filtro o búsqueda."}</Text></View> : null}
    {rows.map((row) => <Pressable key={row.id} accessibilityRole="button" onPress={() => router.push({ pathname: "/invoice/[id]", params: { id: row.id } })} style={{ padding: 16, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 8 }}><View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}><Text style={{ flex: 1, color: colors.text, fontSize: 15, fontWeight: "600" }}>{row.issuer_name}</Text><Text style={{ color: colors.accent, fontSize: 14, fontWeight: "600" }}>{money(row.total_minor, row.currency)}</Text></View><Text style={{ color: colors.secondary, fontSize: 12 }}>{row.folio ? `Folio ${row.folio} · ` : ""}{row.invoice_date.slice(0, 10)} · {row.management_period}</Text><View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}><Text style={{ color: colors.muted, fontSize: 12 }}>{statusLabel(row.administrative_status)} · {row.has_xml ? "XML guardado" : "Sin XML"}</Text><Text style={{ color: colors.muted, fontSize: 12 }}>{money(row.paid_minor, row.currency)} pagado</Text></View></Pressable>)}
    <Modal visible={filtersVisible} animationType="slide" transparent onRequestClose={() => setFiltersVisible(false)}>
      <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.58)" }}><Pressable accessibilityRole="button" accessibilityLabel="Cerrar filtros" onPress={() => setFiltersVisible(false)} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }} /><View style={{ padding: 20, paddingBottom: 28, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: colors.surface, gap: 14 }}><View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}><View style={{ gap: 4 }}><Text style={{ color: colors.text, fontSize: 18, fontWeight: "700" }}>Filtrar facturas</Text><Text style={{ color: colors.muted, fontSize: 12 }}>Estado de gestión y documentos</Text></View><Pressable accessibilityRole="button" accessibilityLabel="Cerrar" onPress={() => setFiltersVisible(false)} style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center", borderRadius: 20, backgroundColor: colors.surfaceAlt }}><Text style={{ color: colors.text, fontSize: 20 }}>×</Text></Pressable></View>{filters.map((item) => <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: filter === item }} onPress={() => { setFilter(item); setFiltersVisible(false); }} style={{ minHeight: 48, paddingHorizontal: 14, borderRadius: 13, borderWidth: 1, borderColor: filter === item ? colors.accent : colors.border, backgroundColor: filter === item ? colors.surfaceAlt : "transparent", flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}><Text style={{ color: filter === item ? colors.accent : colors.text, fontSize: 14 }}>{item}</Text><Text style={{ color: colors.accent }}>{filter === item ? "✓" : ""}</Text></Pressable>)}</View></View>
    </Modal>
  </Screen>;
}
