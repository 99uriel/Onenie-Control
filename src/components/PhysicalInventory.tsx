import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useCameraPermissions } from "expo-camera";
import * as Crypto from "expo-crypto";
import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import { requireOptionalNativeModule } from "expo";
import { useFocusEffect } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { Heading } from "./Heading";
import { Screen } from "./Screen";
import { colors, inventoryCard, inventoryLayout } from "../theme/tokens";
import { Button } from "./Button";
import { VinScannerModal } from "./VinScannerModal";
import {
  closePhysicalRound, departments, latestVehicleReference, listPhysicalCaptures, listPhysicalRounds,
  reconcilePhysicalRound, referenceNotes, startPhysicalRound, storeVehicleReference,
  type CapturedVehicle, type Department, type PhysicalRound, type VehicleReferenceSource,
} from "../features/inventory/physicalInventoryRepository";
import { buildPhysicalInventoryExcel, inventoryFileLimit, readInventoryWorkbook } from "../features/inventory/physicalInventoryWorkbook";

function roundLabel(round: PhysicalRound) {
  return round.department + " · " + new Date(round.started_at_utc).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" });
}

function roundStatus(round: PhysicalRound) {
  return round.closed_at_utc ? "Jornada terminada" : "Jornada en curso";
}

export function PhysicalInventory({ onDemo }: { onDemo?: () => void }) {
  const db = useSQLiteContext();
  const [, requestPermission, getPermission] = useCameraPermissions();
  const [source, setSource] = useState<VehicleReferenceSource | null>(null);
  const [rounds, setRounds] = useState<PhysicalRound[]>([]);
  const [round, setRound] = useState<PhysicalRound | null>(null);
  const [department, setDepartment] = useState<Department | null>(null);
  const [captures, setCaptures] = useState<CapturedVehicle[]>([]);
  const [review, setReview] = useState<{
    round: PhysicalRound; captures: CapturedVehicle[]; result: Awaited<ReturnType<typeof reconcilePhysicalRound>> | null;
  } | null>(null);
  const currentReview = review?.round === round && review?.captures === captures ? review : null;
  const reconciliation = currentReview?.result;
  const [roundPicker, setRoundPicker] = useState(false);
  const [scanner, setScanner] = useState<{ cameraGranted: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const gate = useRef(false);
  const cameraRequestId = useRef(0);
  const selectedRoundId = useRef<string | null>(null);
  const focused = useRef(false);

  const closeScanner = useCallback(() => {
    cameraRequestId.current += 1;
    setScanner(null);
  }, []);

  useEffect(() => {
    if (!scanner) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") closeScanner();
    });
    return () => subscription.remove();
  }, [scanner, closeScanner]);

  useEffect(() => {
    let active = true;
    if (round) void reconcilePhysicalRound(db, round, captures).then((result) => {
      if (active) setReview({ round, captures, result });
    }).catch(() => { if (active) setReview({ round, captures, result: null }); });
    return () => { active = false; };
  }, [db, round, captures]);

  const applyRound = useCallback(async (selected: PhysicalRound | null) => {
    const rows = selected ? await listPhysicalCaptures(db, selected.id) : [];
    selectedRoundId.current = selected?.id ?? null;
    setRound(selected);
    setCaptures(rows);
  }, [db]);

  useFocusEffect(useCallback(() => {
    let active = true;
    focused.current = true;
    setLoading(true);
    void Promise.all([latestVehicleReference(db), listPhysicalRounds(db)]).then(async ([latest, saved]) => {
      const selected = saved.find((item) => item.id === selectedRoundId.current) ?? saved[0] ?? null;
      const rows = selected ? await listPhysicalCaptures(db, selected.id) : [];
      if (active) {
        selectedRoundId.current = selected?.id ?? null;
        setSource(latest);
        setRounds(saved);
        setRound(selected);
        setCaptures(rows);
      }
    }).catch(() => { if (active) setError("No se pudo cargar el inventario local."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; focused.current = false; closeScanner(); };
  }, [db, closeScanner]));

  const run = async (operation: () => Promise<void>) => {
    if (gate.current) return;
    gate.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try { await operation(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo completar la operación."); }
    finally { gate.current = false; setBusy(false); }
  };

  const importBase = () => void run(async () => {
    const result = await DocumentPicker.getDocumentAsync({
      type: ["application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/octet-stream"],
      copyToCacheDirectory: true,
    });
    if (result.canceled) return;
    const selected = result.assets[0];
    const file = new File(selected.uri);
    try {
      if (!file.size || file.size > inventoryFileLimit) throw new Error("Selecciona un Excel de hasta 15 MB.");
      const parsed = readInventoryWorkbook(await file.bytes());
      setSource(await storeVehicleReference(db, selected.name, parsed.vehicles, parsed.invalidRows));
    } finally {
      try { file.delete(); } catch { /* La copia del selector es temporal. */ }
    }
  });

  const requestCameraAccess = async () => {
    try {
      const current = await getPermission();
      return current.granted || (await requestPermission()).granted;
    } catch {
      return false;
    }
  };

  const openScanner = async () => {
    const session = ++cameraRequestId.current;
    const cameraGranted = await requestCameraAccess();
    if (!focused.current || cameraRequestId.current !== session) return;
    setScanner({ cameraGranted });
    if (!cameraGranted) setError("Cámara no disponible. Puedes teclear el VIN.");
  };

  const createRound = (sourceId: string | null, selectedDepartment: Department) => void run(async () => {
    const id = await startPhysicalRound(db, sourceId, selectedDepartment);
    const saved = await listPhysicalRounds(db);
    setRounds(saved);
    await applyRound(saved.find((item) => item.id === id) ?? null);
    setDepartment(null);
    if (focused.current) await openScanner();
  });

  const selectedDepartment = department ?? (round?.closed_at_utc === null ? round.department : null);
  const roundToResume = round?.closed_at_utc === null && round.department === selectedDepartment
    ? round : rounds.find((item) => item.department === selectedDepartment && item.closed_at_utc === null);

  const startRound = (sourceId: string | null) => {
    if (!selectedDepartment || gate.current) return;
    if (roundToResume) {
      void run(async () => {
        if (roundToResume.id !== round?.id) await applyRound(roundToResume);
        setDepartment(null);
        if (focused.current) await openScanner();
      });
      return;
    }
    if (sourceId) {
      createRound(sourceId, selectedDepartment);
      return;
    }
    Alert.alert("¿Estás seguro de empezar el inventario sin base de datos?",
      "Podrás capturar los vehículos y exportar el Excel. Esta jornada no tendrá conciliación.",
      [
        { text: "Cancelar", style: "cancel" },
        { text: "Empezar sin base", onPress: () => createRound(null, selectedDepartment) },
      ]);
  };

  const finishRound = () => {
    if (!round || round.closed_at_utc || gate.current) return;
    Alert.alert("¿Terminar jornada?", roundLabel(round) + "\n\nLas capturas se conservarán y podrás exportarlas a Excel. Se bloquearán nuevas capturas en esta jornada.", [
      { text: "Cancelar", style: "cancel" },
      { text: "Terminar", style: "destructive", onPress: () => void run(async () => {
        await closePhysicalRound(db, round.id);
        const saved = await listPhysicalRounds(db);
        setRounds(saved);
        await applyRound(saved.find((item) => item.id === round.id) ?? null);
        setDepartment(null);
        setNotice("Jornada terminada.");
      }) },
    ]);
  };

  const share = () => {
    if (!round || (!captures.length && !reconciliation?.rows?.length) || gate.current) return;
    Alert.alert("Excel de inventario", round.department + " · " + captures.length + " unidades capturadas", [
      { text: "Cancelar", style: "cancel" },
      { text: "Compartir o enviar", onPress: () => void run(async () => {
        const native = requireOptionalNativeModule<{ shareInventoryWorkbook(uri: string): Promise<void> }>("OneniePdf");
        if (!native) throw new Error("Para compartir el Excel se requiere una compilación Android de Onenie.");
        const dir = new Directory(Paths.cache, "OnenieInventoryExports", Crypto.randomUUID());
        dir.create({ intermediates: true, idempotent: true });
        const day = new Date(round.started_at_utc).toLocaleDateString("sv-SE");
        const file = new File(dir, "Inventario-" + round.department.replaceAll(" ", "-") + "-" + day + ".xlsx");
        const review = await reconcilePhysicalRound(db, round, captures);
        file.write(buildPhysicalInventoryExcel(round.department, captures, review.rows ?? undefined));
        await native.shareInventoryWorkbook(file.uri);
      }) },
    ]);
  };

  const counts = reconciliation?.rows?.reduce((result, item) => {
    result[item.status] += 1;
    return result;
  }, { Coincide: 0, Faltante: 0, Sobrante: 0, Discrepancia: 0 });

  return <Screen>
    <Heading title="Inventario físico" />
    {onDemo ? <Button label="Abrir pruebas de escáner" onPress={onDemo} disabled={busy} /> : null}
    <View style={inventoryCard}>
      <Text style={styles.sectionTitle}>{round?.closed_at_utc === null ? "Jornada en curso" : "Nueva jornada"}</Text>
      <Text style={{ color: colors.muted }}>{source ? source.filename + " · " + source.vehicle_count + " VIN de referencia" : "Puedes empezar el conteo sin cargar un Excel."}</Text>
      {source && source.invalid_rows > 0 ? <Text style={{ color: colors.pending }}>{source.invalid_rows} filas omitidas por VIN incompleto o inválido.</Text> : null}
      <Button label={source ? "Actualizar base de vehículos" : "Seleccionar base de vehículos"} onPress={importBase} disabled={busy || loading} />
      <Text style={{ color: colors.secondary }}>Departamento</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {departments.map((item) => <Pressable key={item} accessibilityRole="button"
          accessibilityState={{ selected: selectedDepartment === item, disabled: busy || loading }} disabled={busy || loading} onPress={() => setDepartment(item)}
          style={[styles.button, styles.boxed, { borderColor: selectedDepartment === item ? colors.accent : colors.border,
            backgroundColor: selectedDepartment === item ? colors.surfaceAlt : colors.surface }]}>
          <Text style={{ color: selectedDepartment === item ? colors.accent : colors.text }}>{item}</Text>
        </Pressable>)}
      </View>
      <View style={styles.actions}>
        <View style={styles.action}><Button label="Iniciar" tone="accent" onPress={() => startRound(source?.id ?? null)} disabled={busy || loading || !selectedDepartment} /></View>
        <View style={styles.action}><Button label="Terminar" tone="outline" onPress={finishRound} disabled={busy || loading || round?.closed_at_utc !== null} /></View>
      </View>
      {source && !roundToResume && selectedDepartment ? <Button label="Iniciar sin base de datos" onPress={() => startRound(null)} disabled={busy || loading} /> : null}
    </View>
    {round ? <>
      <View style={inventoryCard}>
        <Text style={{ color: colors.text, fontWeight: "700" }}>{roundLabel(round)}</Text>
        <Text style={{ color: colors.muted }}>{roundStatus(round)} · {captures.length} unidades capturadas</Text>
        <Text style={{ color: colors.muted }}>{round.filename ?? referenceNotes.NO_REFERENCE}</Text>
      </View>
      {captures.length > 0 || Boolean(reconciliation?.rows?.length) ? <View style={inventoryCard}>
        <Button label="Compartir o enviar Excel" onPress={share} disabled={busy || loading} />
        {captures.slice(-5).reverse().map((item) => <View key={item.vin} style={styles.captureRow}>
          <Text style={{ color: colors.text }}>{item.vin}{item.model ? " · " + item.model : ""}</Text>
          {item.reference_status !== "FOUND" ? <Text style={{ color: colors.pending }}>{referenceNotes[item.reference_status]}</Text> : null}
        </View>)}
      </View> : null}
      {round.source_id ? <View style={inventoryCard}>
        <Text style={{ color: colors.text, fontWeight: "700" }}>Conciliación por departamento</Text>
        {counts ? <>
          <Text style={{ color: colors.secondary }}>
            {counts.Coincide} coinciden · {counts.Faltante} faltantes · {counts.Sobrante} sobrantes · {counts.Discrepancia} discrepancias
          </Text>
          {reconciliation?.rows?.filter((item) => item.status !== "Coincide").slice(0, 5).map((item) =>
            <Text key={item.vin} style={{ color: colors.muted }}>{item.status} · {item.vin} · {item.observation}</Text>)}
          <Text style={{ color: colors.muted }}>El Excel incluye el detalle de la conciliación en otra hoja.</Text>
        </> : <Text style={{ color: colors.muted }}>
          {currentReview && !reconciliation ? "No se pudo consultar la conciliación."
            : reconciliation ? "Falta un Departamento válido por VIN en la base. Puedes capturar y exportar las unidades observadas."
              : "Calculando conciliación…"}
        </Text>}
      </View> : null}
    </> : null}
    {rounds.length > 1 ? <Button label="Elegir jornada guardada" onPress={() => setRoundPicker(true)} disabled={busy || loading} /> : null}
    {!scanner && (error || notice) ? <Text accessibilityLiveRegion="polite" style={{ color: error ? colors.attention : colors.success }}>{error || notice}</Text> : null}
    {busy ? <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>Procesando…</Text> : null}
    <Modal visible={roundPicker} onRequestClose={() => setRoundPicker(false)} animationType="slide">
      <View style={{ flex: 1, paddingHorizontal: 20, paddingVertical: 36, backgroundColor: colors.background }}>
        <Heading title="Jornadas guardadas" />
        <ScrollView>{rounds.map((item) => <Button key={item.id} label={roundLabel(item) + " · " + roundStatus(item)} onPress={() => {
          setRoundPicker(false);
          setDepartment(null);
          void run(() => applyRound(item));
        }} />)}</ScrollView>
        <Button label="Cerrar" onPress={() => setRoundPicker(false)} />
      </View>
    </Modal>
    {scanner && round && !round.closed_at_utc ? <VinScannerModal key={round.id} round={round} captures={captures}
      cameraGranted={scanner.cameraGranted} requestCameraAccess={requestCameraAccess} onClose={closeScanner}
      onCapturesChange={setCaptures} run={run} busy={busy} error={error} notice={notice} setError={setError} setNotice={setNotice} /> : null}
  </Screen>;
}

const styles = StyleSheet.create({
  ...inventoryLayout,
  captureRow: { borderTopWidth: 1, borderTopColor: colors.border, paddingVertical: 10, gap: 3 },
});
