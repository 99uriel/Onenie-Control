import { useCallback, useState } from "react";
import { ActivityIndicator, Modal, Pressable, Text, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { useFocusEffect } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { Screen } from "../../components/Screen";
import { Heading } from "../../components/Heading";
import { colors } from "../../theme/tokens";
import { importCfdiXmlFiles, type XmlImportSummary } from "../../features/importer/invoiceImportRepository";
import { ExcelInputError, importExcelControl, type ExcelImportSummary } from "../../features/importer/excelImportRepository";
import { importResponsibleRulesCsv, type ResponsibleRulesImportSummary } from "../../features/importer/responsibleRulesRepository";

const card = { padding: 16, borderRadius: 18, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: 12 } as const;
type LocalReviewItem = { id: string; title: string; subtitle: string };
type ReviewState = { title: string; description: string; items: LocalReviewItem[] };

function Label({ children }: { children: string }) {
  return <Text style={{ fontSize: 11, letterSpacing: 1.5, color: colors.muted, fontWeight: "500" }}>{children}</Text>;
}

function Stat({ label, value = "—" }: { label: string; value?: string }) {
  return <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 7, borderTopWidth: 1, borderTopColor: colors.border }}><Text style={{ color: colors.secondary, fontSize: 13 }}>{label}</Text><Text style={{ color: colors.muted, fontSize: 13 }}>{value}</Text></View>;
}

function ImportCard({ title, description, button, primary = false, onPress, busy }: { title: string; description: string; button: string; primary?: boolean; onPress: () => void; busy: boolean }) {
  return <View style={card}><Text style={{ color: colors.text, fontSize: 16, fontWeight: "600" }}>{title}</Text><Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>{description}</Text><Pressable accessibilityRole="button" disabled={busy} onPress={onPress} style={{ height: 46, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: primary ? colors.accent : "transparent", borderWidth: primary ? 0 : 1, borderColor: colors.accent, opacity: busy ? 0.65 : 1 }}><Text style={{ color: primary ? colors.background : colors.accent, fontWeight: "600", fontSize: 13 }}>{busy ? "Procesando…" : button}</Text></Pressable></View>;
}

function formatCurrency(minor: number, currency: string) {
  return (minor / 100).toLocaleString("es-MX", { style: "currency", currency });
}

export default function Importar() {
  const db = useSQLiteContext();
  const [busy, setBusy] = useState(false);
  const [excelSummary, setExcelSummary] = useState<ExcelImportSummary | null>(null);
  const [importSummary, setImportSummary] = useState<XmlImportSummary | null>(null);
  const [rulesSummary, setRulesSummary] = useState<ResponsibleRulesImportSummary | null>(null);
  const [importError, setImportError] = useState("");
  const [review, setReview] = useState<ReviewState | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const [unclassifiedCount, setUnclassifiedCount] = useState(0);

  useFocusEffect(useCallback(() => {
    let active = true;
    const loadLocalSummary = async () => {
      try {
        const latestXml = await db.getFirstAsync<{ id: string; summary_json: string }>(
          "SELECT id, summary_json FROM import_batches WHERE source_type = 'XML' ORDER BY started_at_utc DESC LIMIT 1",
        );
        const latestExcel = await db.getFirstAsync<{ id: string; summary_json: string }>(
          "SELECT id, summary_json FROM import_batches WHERE source_type = 'EXCEL' ORDER BY started_at_utc DESC LIMIT 1",
        );
        const count = await db.getFirstAsync<{ count: number }>(
          "SELECT COUNT(*) AS count FROM invoices WHERE responsible_id IS NULL",
        );
        if (active) {
          setUnclassifiedCount(count?.count ?? 0);
          if (latestXml) {
            const summary = JSON.parse(latestXml.summary_json) as Omit<XmlImportSummary, "batchId">;
            setImportSummary({ batchId: latestXml.id, ...summary });
          }
          if (latestExcel) {
            const summary = JSON.parse(latestExcel.summary_json) as Omit<ExcelImportSummary, "batchId">;
            setExcelSummary({ batchId: latestExcel.id, ...summary });
          }
        }
      } catch {
        // La consulta de estado no debe bloquear la navegación ni la importación.
      }
    };
    void loadLocalSummary();
    return () => { active = false; };
  }, [db]));

  const chooseExcel = useCallback(async () => {
    setBusy(true);
    setImportError("");
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/octet-stream"],
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets[0]) return;
      setExcelSummary(null);
      const summary = await importExcelControl(db, result.assets[0]);
      setExcelSummary(summary);
      const count = await db.getFirstAsync<{ count: number }>("SELECT COUNT(*) AS count FROM invoices WHERE responsible_id IS NULL").catch(() => null);
      if (!count) return;
      setUnclassifiedCount(count?.count ?? 0);
    } catch (error) {
      setImportError(error instanceof ExcelInputError ? error.message : "No se completó la importación del Excel. Vuelve a seleccionar el libro desde el teléfono.");
    } finally {
      setBusy(false);
    }
  }, [db]);

  const chooseAndImportXml = useCallback(async () => {
    setBusy(true);
    setImportError("");
    setImportSummary(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["application/xml", "text/xml"],
        multiple: true,
        copyToCacheDirectory: true,
      });
      if (result.canceled || result.assets.length === 0) return;
      const summary = await importCfdiXmlFiles(db, result.assets);
      setImportSummary(summary);
      const count = await db.getFirstAsync<{ count: number }>("SELECT COUNT(*) AS count FROM invoices WHERE responsible_id IS NULL");
      setUnclassifiedCount(count?.count ?? 0);
    } catch {
      setImportError("No se pudo completar la importación local. No se registraron cambios parciales; vuelve a intentarlo.");
    } finally {
      setBusy(false);
    }
  }, [db]);

  const chooseResponsibilityRules = useCallback(async () => {
    setBusy(true);
    setImportError("");
    setRulesSummary(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["text/csv", "text/comma-separated-values", "application/csv"],
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets[0]) return;
      const summary = await importResponsibleRulesCsv(db, result.assets[0]);
      setRulesSummary(summary);
      const count = await db.getFirstAsync<{ count: number }>("SELECT COUNT(*) AS count FROM invoices WHERE responsible_id IS NULL");
      setUnclassifiedCount(count?.count ?? 0);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : "No se pudieron cargar las reglas locales del CSV.");
    } finally {
      setBusy(false);
    }
  }, [db]);

  const reviewPending = useCallback(async () => {
    setReview({ title: "Archivos por revisar", description: "Errores locales de importación aún sin resolver.", items: [] });
    setReviewBusy(true);
    setReviewError("");
    try {
      const rows = await db.getAllAsync<{ id: string; error_code: string; source_name: string | null; details: string }>(
        `SELECT id, error_code, source_name, details FROM import_errors WHERE resolved_at_utc IS NULL ORDER BY created_at_utc DESC`,
      );
      setReview({
        title: "Archivos por revisar",
        description: rows.length ? `${rows.length} archivo(s) con errores de importación.` : "No hay archivos por revisar en este dispositivo.",
        items: rows.map((row) => ({ id: row.id, title: row.source_name || row.error_code, subtitle: `${row.error_code} · ${row.details}` })),
      });
    } catch {
      setReviewError("No se pudieron consultar los pendientes locales.");
    } finally {
      setReviewBusy(false);
    }
  }, [db]);

  const reviewUnclassified = useCallback(async () => {
    setReview({ title: "Por clasificar", description: "Facturas locales sin responsable asignado.", items: [] });
    setReviewBusy(true);
    setReviewError("");
    try {
      const rows = await db.getAllAsync<{ id: string; issuer_name: string; total_minor: number; currency: string; management_period: string }>(
        `SELECT id, issuer_name, total_minor, currency, management_period FROM invoices WHERE responsible_id IS NULL ORDER BY invoice_date DESC`,
      );
      setReview({
        title: "Por clasificar",
        description: rows.length ? `${rows.length} factura(s) local(es) sin responsable.` : "No hay facturas por clasificar en este dispositivo.",
        items: rows.map((row) => ({ id: row.id, title: row.issuer_name, subtitle: `${row.management_period} · ${formatCurrency(row.total_minor, row.currency)}` })),
      });
    } catch {
      setReviewError("No se pudieron consultar las facturas locales.");
    } finally {
      setReviewBusy(false);
    }
  }, [db]);

  return <Screen>
    <Heading title="Importar" />
    <ImportCard title="Excel mensual del SAT" description="Selecciona la descarga acumulada del mes (.xls o .xlsx). Las facturas se comparan por UUID y conservan su seguimiento." button="Seleccionar e importar Excel" primary onPress={() => void chooseExcel()} busy={busy} />
    <ImportCard title="Archivos XML" description="Importa CFDI 4.0 de ingreso. La copia se guarda en el espacio privado de Onenie en este dispositivo." button="Seleccionar e importar XML" onPress={() => void chooseAndImportXml()} busy={busy} />
    <ImportCard title="Responsables por RFC" description="Agrega o actualiza reglas desde CSV UTF-8 con RFC_EMISOR, RESPONSABLE y TIPO_RESPONSABLE (PERSONA o AREA). Las reglas no incluidas se conservan. Se usa una copia temporal y Onenie no conserva el archivo." button="Seleccionar reglas CSV" onPress={() => void chooseResponsibilityRules()} busy={busy} />
    {importError ? <Text accessibilityRole="alert" style={{ color: colors.pending, fontSize: 13, lineHeight: 19 }}>{importError}</Text> : null}
    {excelSummary ? <View style={card}>
      <Label>{excelSummary.alreadyImported ? "RESULTADO DE LA IMPORTACIÓN ANTERIOR" : "RESULTADO DEL EXCEL"}</Label>
      {excelSummary.alreadyImported ? <Text accessibilityRole="alert" style={{ color: colors.accent }}>Este archivo ya se había importado. En este intento hubo cero altas y cero cambios.</Text> : null}
      <Text style={{ color: colors.secondary, fontSize: 13 }}>Hoja: {excelSummary.sheetName}</Text>
      <Stat label="Facturas nuevas" value={String(excelSummary.imported)} />
      <Stat label="UUID que ya estaban registrados" value={String(excelSummary.matched)} />
      {excelSummary.updatedCancellations !== undefined ? <Stat label="Cancelaciones actualizadas" value={String(excelSummary.updatedCancellations)} /> : null}
      <Stat label="Filas duplicadas en el libro" value={String(excelSummary.duplicates)} />
      <Stat label="CFDI de otros tipos omitidos" value={String(excelSummary.skippedNonIncome)} />
      <Stat label="Filas por revisar" value={String(excelSummary.errors)} />
    </View> : null}
    {rulesSummary ? <View style={card}><Label>RESULTADO DE REGLAS LOCALES</Label><Stat label="RFC leídos" value={String(rulesSummary.rulesRead)} /><Stat label="Reglas nuevas o actualizadas" value={String(rulesSummary.rulesChanged)} /><Stat label="Responsables agregados al catálogo" value={String(rulesSummary.responsiblesAdded)} /><Stat label="Facturas reasignadas" value={String(rulesSummary.invoicesReassigned)} /><Text style={{ color: colors.muted, fontSize: 12 }}>El contenido del CSV solo se procesa en el teléfono; no se copia al proyecto ni se sube a GitHub.</Text></View> : null}
    {importSummary ? <View style={card}><Label>RESULTADO DE LA IMPORTACIÓN XML</Label><Stat label="Archivos seleccionados" value={String(importSummary.selected)} /><Stat label="Facturas guardadas localmente" value={String(importSummary.imported)} /><Stat label="Duplicados omitidos" value={String(importSummary.duplicates)} /><Stat label="Archivos por revisar" value={String(importSummary.rejected)} /><Text style={{ color: colors.muted, fontSize: 12 }}>Los XML originales no se modifican. La copia de la app queda en almacenamiento privado local; no se envía a OneDrive.</Text></View> : null}
    <Pressable accessibilityRole="button" onPress={() => void reviewPending()} style={{ height: 44, justifyContent: "center", alignItems: "center", borderRadius: 14, borderWidth: 1, borderColor: colors.border }}><Text style={{ color: colors.accent }}>Revisar pendientes de importación</Text></Pressable>
    <View style={card}><Label>CLASIFICACIÓN POR RESPONSABLE</Label><Stat label="Nuevas en última importación" value={String(importSummary?.imported ?? 0)} /><Stat label="Por clasificar" value={String(unclassifiedCount)} /><Label>FUERA DE REGISTRO</Label><Stat label="Complementos de pago · egresos · canceladas" value="No se importan en este flujo" /><Pressable accessibilityRole="button" onPress={() => void reviewUnclassified()} style={{ height: 44, justifyContent: "center", alignItems: "center", borderRadius: 14, borderWidth: 1, borderColor: colors.border }}><Text style={{ color: colors.accent }}>Revisar por clasificar</Text></Pressable></View>

    <Modal visible={review !== null} animationType="slide" transparent onRequestClose={() => setReview(null)}>
      <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.58)" }}><Pressable accessibilityRole="button" accessibilityLabel="Cerrar revisión" onPress={() => setReview(null)} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }} /><View style={{ maxHeight: "78%", padding: 20, paddingBottom: 28, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: colors.surface, gap: 12 }}><Text style={{ color: colors.text, fontSize: 18, fontWeight: "700" }}>{review?.title}</Text>{reviewBusy ? <ActivityIndicator color={colors.accent} /> : null}<Text style={{ color: colors.muted, fontSize: 13 }}>{reviewError || review?.description}</Text>{review?.items.map((item) => <View key={item.id} style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.border, gap: 4 }}><Text style={{ color: colors.text, fontSize: 14, fontWeight: "600" }}>{item.title}</Text><Text style={{ color: colors.muted, fontSize: 12 }}>{item.subtitle}</Text></View>)}<Pressable accessibilityRole="button" onPress={() => setReview(null)} style={{ height: 44, alignItems: "center", justifyContent: "center", borderRadius: 14, backgroundColor: colors.surfaceAlt }}><Text style={{ color: colors.accent, fontWeight: "600" }}>Cerrar</Text></Pressable></View></View>
    </Modal>
  </Screen>;
}
