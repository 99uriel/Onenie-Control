import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { Screen } from "../components/Screen";
import { Heading } from "../components/Heading";
import { colors } from "../theme/tokens";
import {
  getImportResults, importResultPageSize, listImportBatches, reverseImportBatch,
  type ImportBatch, type ResultFilter, type ResultKind, type ReviewRow,
} from "../features/importer/importReviewRepository";

const labels: Record<ResultKind, string> = {
  CREATED: "Alta", MATCHED: "Ya registrada", UPDATED: "Cancelación actualizada",
  ATTACHED: "XML asociado", DUPLICATE: "Duplicado", SKIPPED: "Omitido", ERROR: "Por revisar",
};

const filterLabels: Record<ResultFilter, string> = { ...labels, XML_SAVED: "Facturas guardadas localmente", EXCEL_EXISTING: "UUID que ya estaban registrados" };

const guidance: Record<string, string> = {
  FUERA_DE_RETENCION_LOCAL: "Consulta el histórico cuando esté disponible el resguardo remoto.",
  UUID_YA_REGISTRADO: "Abre la factura y compara el XML guardado con el archivo de origen.",
  EXCEL_XML_DIFIERE: "Compara la fila con la ficha y corrige el reporte de origen antes de volver a importarlo.",
  UUID_DUPLICADO_EN_EXCEL: "Compara las dos filas del mismo UUID y corrige la que tenga datos incorrectos.",
  UUID_DUPLICADO_CON_CONTENIDO_DISTINTO: "Compara los dos XML del UUID y elige el archivo correcto.",
};

function Action({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled}
    style={{ minHeight: 44, justifyContent: "center", opacity: disabled ? 0.5 : 1 }}>
    <Text style={{ color: colors.accent }}>{label}</Text>
  </Pressable>;
}

export default function ImportHistory() {
  const db = useSQLiteContext();
  const params = useLocalSearchParams<{ batch?: string; result?: string }>();
  const batchId = params.batch;
  const filter = Object.hasOwn(filterLabels, params.result ?? "") ? params.result as ResultFilter : null;
  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [request, setRequest] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const savingLock = useRef(false);
  const batch = batches.find((entry) => entry.id === batchId);

  useEffect(() => {
    let active = true;
    void Promise.all([
      listImportBatches(db),
      batchId ? getImportResults(db, batchId, filter, page) : Promise.resolve([]),
    ]).then(([nextBatches, nextRows]) => {
      if (active) { setBatches(nextBatches); setRows(nextRows); }
    }).catch(() => { if (active) setError("No se pudo leer el historial local."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [db, batchId, filter, page, request]);

  const reverse = async () => {
    if (!batchId || savingLock.current) return;
    savingLock.current = true;
    setSaving(true);
    setError("");
    try {
      await reverseImportBatch(db, batchId, reason);
      setConfirming(false);
      setReason("");
      setRequest((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo revertir el lote.");
    } finally {
      savingLock.current = false;
      setSaving(false);
    }
  };

  return <Screen>
    <Action label="‹ Volver" onPress={() => router.back()} />
    <Heading title={batchId ? (filter ? filterLabels[filter] : "Detalle del lote") : "Historial de importación"} />
    {loading ? <ActivityIndicator color={colors.accent} /> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: colors.attention }}>{error}</Text> : null}
    {!loading && !batchId && batches.length === 0 ? <Text style={{ color: colors.muted }}>Todavía no hay lotes locales.</Text> : null}
    {!batchId ? batches.map((item) => (
      <View key={item.id} style={{ borderBottomWidth: 1, borderBottomColor: colors.border }}>
        <Action label={item.source_name ?? item.source_type}
          onPress={() => router.push({ pathname: "/import-history", params: { batch: item.id } })} />
        <Text style={{ color: item.reversed_at_utc ? colors.muted : item.status === "COMPLETED" ? colors.success : colors.pending }}>
          {new Date(item.started_at_utc).toLocaleString("es-MX")} · {item.reversed_at_utc ? "Revertido" : item.status === "COMPLETED" ? "Completado" : "Revisar lote"}
        </Text>
      </View>
    )) : null}
    {batch ? <>
      <Text style={{ color: colors.secondary }}>{batch.source_name ?? batch.source_type}</Text>
      {batch.reversed_at_utc ? <Text style={{ color: colors.pending }}>
        Lote revertido el {new Date(batch.reversed_at_utc).toLocaleString("es-MX")} · {batch.reversal_reason}
      </Text> : null}
      {!batch.detailed ? <Text style={{ color: colors.muted }}>Lote anterior al historial por fila. Aquí se muestran las incidencias que ya se habían guardado.</Text> : null}
      {!loading && !rows.length ? <Text style={{ color: colors.muted }}>No hay resultados guardados para esta vista.</Text> : null}
      {rows.slice(0, importResultPageSize).map((row) => <View key={row.id} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border, gap: 4 }}>
        <Text style={{ color: row.kind === "ERROR" ? colors.attention : row.kind === "CREATED" ? colors.success : colors.secondary }}>
          {labels[row.kind]}{row.sourceRow !== null ? ` · Fila ${row.sourceRow}` : ""}{row.sourceName ? ` · ${row.sourceName}` : ""}
        </Text>
        {row.uuid ? <Text selectable style={{ color: colors.muted }}>{row.uuid}</Text> : null}
        {row.details ? <Text style={{ color: colors.text }}>{row.details}</Text> : null}
        {row.errorCode ? <Text style={{ color: colors.muted }}>
          {guidance[row.errorCode] ?? "Corrige el archivo de origen y selecciónalo de nuevo en Importar."}
        </Text> : null}
        {row.invoiceId ? <Action label="Abrir factura" onPress={() => router.push({ pathname: "/invoice/[id]", params: { id: row.invoiceId! } })} /> : null}
      </View>)}
      {page > 0 || rows.length > importResultPageSize ? <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Action label="Anterior" disabled={loading || page === 0} onPress={() => { setLoading(true); setPage(page - 1); }} />
        <Text style={{ color: colors.secondary }}>Página {page + 1}</Text>
        <Action label="Siguiente" disabled={loading || rows.length <= importResultPageSize} onPress={() => { setLoading(true); setPage(page + 1); }} />
      </View> : null}
      {batch.detailed && !batch.reversed_at_utc && !filter ? (
        confirming ? <>
          <Text style={{ color: colors.pending }}>La reversión retira las altas del lote de las vistas activas y conserva su historial.</Text>
          <TextInput accessibilityLabel="Motivo de reversión" placeholder="Motivo de reversión" placeholderTextColor={colors.muted}
            value={reason} onChangeText={setReason} maxLength={500} editable={!saving}
            style={{ color: colors.text, borderWidth: 1, borderColor: colors.border, padding: 10 }} />
          <Action label="Confirmar reversión de lote" disabled={saving || !reason.trim()} onPress={() => void reverse()} />
          <Action label="Cancelar" disabled={saving} onPress={() => { setConfirming(false); setReason(""); setError(""); }} />
        </> : <Action label="Revertir lote" onPress={() => setConfirming(true)} />
      ) : null}
    </> : null}
  </Screen>;
}
