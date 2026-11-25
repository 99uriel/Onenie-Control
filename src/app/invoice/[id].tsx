import { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { Screen } from "../../components/Screen";
import { Heading } from "../../components/Heading";
import { InvoiceDetailSkeleton, useDelayedLoading } from "../../components/LoadingSkeleton";
import { colors } from "../../theme/tokens";
import {
  assignInvoiceResponsible,
  getResponsibleChanges,
  listActiveResponsibles,
  type ResponsibleChangeEvent,
  type ResponsibleOption,
} from "../../features/database/responsibleAssignmentRepository";

import { InvoiceDocuments, type InvoiceDocument } from "../../components/InvoiceDocuments";
import { InvoiceWorkflow } from "../../components/InvoiceWorkflow";
import { InvoicePayments } from "../../components/InvoicePayments";
import { getPurchaseOrder } from "../../features/database/invoiceWorkflowRepository";

type InvoiceDetails = {
  returned_reason: string | null;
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
  responsible_name: string | null;
  responsible_id: string | null;
};
type Concept = { id: string; description: string; quantity: number | null; unit: string | null; amount_minor: number | null };

function money(minor: number | null, currency: string) {
  if (minor === null) return "Sin dato";
  return (minor / 100).toLocaleString("es-MX", { style: "currency", currency });
}

function Info({ label, value }: { label: string; value: string }) {
  return <View style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.border, gap: 4 }}><Text style={{ color: colors.muted, fontSize: 11 }}>{label}</Text><Text selectable style={{ color: colors.text, fontSize: 14 }}>{value}</Text></View>;
}

function localDateTime(value: string) {
  return new Date(value).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" });
}

function changeDescription(event: ResponsibleChangeEvent) {
  try {
    const payload = JSON.parse(event.payload_json) as { previousResponsibleName?: string | null; responsibleName?: string | null };
    return `${payload.previousResponsibleName ?? "Por clasificar"} → ${payload.responsibleName ?? "Por clasificar"}`;
  } catch {
    return "Cambio de responsable";
  }
}

export default function Invoice() {
  const params = useLocalSearchParams<{ id: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const db = useSQLiteContext();
  const [invoice, setInvoice] = useState<InvoiceDetails | null>(null);
  const [order, setOrder] = useState<Awaited<ReturnType<typeof getPurchaseOrder>>>(null);
  const [documents, setDocuments] = useState<InvoiceDocument[]>([]);
  const [concepts, setConcepts] = useState<Concept[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const showLoadingSkeleton = useDelayedLoading(loading);
  const [responsiblePickerVisible, setResponsiblePickerVisible] = useState(false);
  const [responsibleOptions, setResponsibleOptions] = useState<ResponsibleOption[]>([]);
  const [responsibleHistory, setResponsibleHistory] = useState<ResponsibleChangeEvent[]>([]);
  const [assignmentBusy, setAssignmentBusy] = useState(false);
  const [assignmentError, setAssignmentError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const result = await db.getFirstAsync<InvoiceDetails>(
          `SELECT i.uuid, i.issuer_rfc, i.issuer_name, i.series, i.folio, i.invoice_date, i.certification_date,
                  i.management_period, i.currency, i.subtotal_minor, i.tax_minor, i.total_minor, i.cfdi_status,
                  i.administrative_status, i.returned_reason, i.responsible_id, r.name AS responsible_name
           FROM invoices i LEFT JOIN responsibles r ON r.id = i.responsible_id
           WHERE i.id = ? AND i.reversed_at_utc IS NULL`,
          id ?? "",
        );
        const conceptRows = result && id ? await db.getAllAsync<Concept>("SELECT id, description, quantity, unit, amount_minor FROM invoice_concepts WHERE invoice_id = (SELECT id FROM invoices WHERE id = ?) ORDER BY line_number", id) : [];
        const documentRows = result && id ? await db.getAllAsync<InvoiceDocument>(
          `SELECT d.id, f.file_kind AS kind, d.original_name, d.local_uri, d.sha256, d.backup_status
           FROM invoice_files f JOIN documents d ON d.id = f.document_id WHERE f.invoice_id = ?
           UNION ALL
           SELECT d.id, 'OC', d.original_name, d.local_uri, d.sha256, d.backup_status
           FROM invoice_purchase_orders o JOIN documents d ON d.id = o.document_id WHERE o.invoice_id = ?
           ORDER BY kind, original_name`,
          id, id,
        ) : [];
        const changes = result && id ? await getResponsibleChanges(db, id) : [];
        const savedOrder = result && id ? await getPurchaseOrder(db, id) : null;
        if (active) {
          setOrder(savedOrder);
          setInvoice(result ?? null);
          setConcepts(conceptRows);
          setDocuments(documentRows);
          setResponsibleHistory(changes);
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
  }, [db, id, refreshKey]);

  const openResponsiblePicker = async () => {
    setAssignmentBusy(true);
    setAssignmentError("");
    try {
      setResponsibleOptions(await listActiveResponsibles(db));
      setResponsiblePickerVisible(true);
    } catch {
      setAssignmentError("No se pudo leer el catálogo local de responsables.");
    } finally {
      setAssignmentBusy(false);
    }
  };

  const saveResponsible = async (responsibleId: string | null) => {
    if (!id || assignmentBusy) return;
    setAssignmentBusy(true);
    setAssignmentError("");
    try {
      await assignInvoiceResponsible(db, id, responsibleId);
      setResponsiblePickerVisible(false);
      setRefreshKey((value) => value + 1);
    } catch (reason) {
      setAssignmentError(reason instanceof Error ? reason.message : "No se guardó el responsable.");
    } finally {
      setAssignmentBusy(false);
    }
  };

  return <Screen><Pressable accessibilityRole="button" onPress={() => router.back()}><Text style={{ color: colors.accent }}>‹ Volver a facturas</Text></Pressable><Heading title="Ficha de factura" />{loading && showLoadingSkeleton && !invoice ? <InvoiceDetailSkeleton /> : null}{error ? <Text accessibilityRole="alert" style={{ color: colors.pending }}>{error}</Text> : null}{invoice ? <>
    <View style={{ padding: 16, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 2 }}><Text style={{ color: colors.text, fontSize: 17, fontWeight: "700" }}>{invoice.issuer_name}</Text><Info label="RFC emisor" value={invoice.issuer_rfc} /><Info label="UUID" value={invoice.uuid} /><Info label="Folio" value={[invoice.series, invoice.folio].filter(Boolean).join("-") || "Sin folio"} /><Info label="Fecha de emisión fiscal" value={invoice.invoice_date} /><Info label="Fecha de certificación" value={invoice.certification_date ?? "Sin dato"} /><Info label="Periodo de gestión" value={invoice.management_period} /></View>
    <View style={{ padding: 16, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 2 }}><Heading title="Importes" /><Info label="Subtotal" value={money(invoice.subtotal_minor, invoice.currency)} /><Info label="Impuestos trasladados" value={money(invoice.tax_minor, invoice.currency)} /><Info label="Total CFDI" value={money(invoice.total_minor, invoice.currency)} /></View>
    <InvoiceDocuments documents={documents} />
    {id ? <InvoiceWorkflow key={id} id={id} total={invoice.total_minor} currency={invoice.currency}
      returnedReason={invoice.returned_reason} order={order}
      canReturn={!invoice.returned_reason && invoice.cfdi_status !== "CANCELLED" && !["CLOSED", "CANCELLED_BY_SUPPLIER", "CANCELLED_VERIFIED"].includes(invoice.administrative_status)}
      onSaved={() => setRefreshKey((value) => value + 1)} /> : null}
    {id ? <InvoicePayments key={id} id={id} invoiceRefresh={refreshKey} /> : null}
    {concepts.length ? <View style={{ padding: 16, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 8 }}><Heading title="Conceptos" />{concepts.map((concept) => <Info key={concept.id} label={`${concept.quantity ?? ""} ${concept.unit ?? ""}`.trim() || "Concepto"} value={`${concept.description} · ${money(concept.amount_minor, invoice.currency)}`} />)}</View> : null}
    <View style={{ padding: 16, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 2 }}><Heading title="Estado de la factura" /><Info label="Estado CFDI" value={invoice.cfdi_status} /><Info label="Estado administrativo" value={invoice.administrative_status} /></View>
    <View style={{ padding: 16, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 10 }}><Heading title="Responsable" /><Text style={{ color: colors.text, fontSize: 14 }}>{invoice.responsible_name ?? "Por clasificar"}</Text><Pressable accessibilityRole="button" disabled={assignmentBusy} onPress={() => void openResponsiblePicker()} style={{ minHeight: 42, alignItems: "center", justifyContent: "center", borderRadius: 12, borderWidth: 1, borderColor: colors.accent, opacity: assignmentBusy ? 0.6 : 1 }}><Text style={{ color: colors.accent }}>{assignmentBusy ? "Abriendo catálogo…" : "Asignar o corregir responsable"}</Text></Pressable>{assignmentError ? <Text accessibilityRole="alert" style={{ color: colors.pending, fontSize: 12 }}>{assignmentError}</Text> : null}</View>
    {responsibleHistory.length ? <View style={{ padding: 16, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 8 }}><Heading title="Historial de clasificación" />{responsibleHistory.map((event) => <View key={event.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border, gap: 4 }}><Text style={{ color: colors.secondary, fontSize: 12 }}>{changeDescription(event)}</Text><Text style={{ color: colors.muted, fontSize: 11 }}>{localDateTime(event.occurred_at_utc)}</Text></View>)}</View> : null}
    <Modal visible={responsiblePickerVisible} transparent animationType="slide" onRequestClose={() => setResponsiblePickerVisible(false)}>
      <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.58)" }}><Pressable accessibilityRole="button" accessibilityLabel="Cerrar catálogo" onPress={() => setResponsiblePickerVisible(false)} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }} /><View style={{ maxHeight: "78%", padding: 20, paddingBottom: 28, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: colors.surface, gap: 10 }}><Text style={{ color: colors.text, fontSize: 18, fontWeight: "700" }}>Asignar responsable</Text><Text style={{ color: colors.muted, fontSize: 12 }}>El cambio se guarda en el historial y la cola local de respaldo.</Text><ScrollView contentContainerStyle={{ gap: 8 }}><Pressable accessibilityRole="button" disabled={assignmentBusy} onPress={() => void saveResponsible(null)} style={{ minHeight: 48, paddingHorizontal: 12, justifyContent: "center", borderRadius: 12, borderWidth: 1, borderColor: invoice.responsible_id === null ? colors.accent : colors.border }}><Text style={{ color: invoice.responsible_id === null ? colors.accent : colors.text }}>Por clasificar · quitar asignación</Text></Pressable>{responsibleOptions.map((item) => <Pressable key={item.id} accessibilityRole="button" disabled={assignmentBusy} onPress={() => void saveResponsible(item.id)} style={{ minHeight: 48, paddingHorizontal: 12, justifyContent: "center", borderRadius: 12, borderWidth: 1, borderColor: invoice.responsible_id === item.id ? colors.accent : colors.border }}><Text style={{ color: invoice.responsible_id === item.id ? colors.accent : colors.text }}>{item.name}{item.is_mine ? " · Mía" : ` · ${item.kind === "PERSON" ? "Persona" : "Área"}`}</Text></Pressable>)}</ScrollView>{assignmentError ? <Text accessibilityRole="alert" style={{ color: colors.pending, fontSize: 12 }}>{assignmentError}</Text> : null}<Pressable accessibilityRole="button" disabled={assignmentBusy} onPress={() => setResponsiblePickerVisible(false)} style={{ minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: colors.surfaceAlt }}><Text style={{ color: colors.text }}>Cerrar</Text></Pressable></View></View>
    </Modal>
  </> : null}</Screen>;
}
