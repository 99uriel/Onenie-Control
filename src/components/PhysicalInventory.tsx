import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Crypto from "expo-crypto";
import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import { requireOptionalNativeModule } from "expo";
import { useFocusEffect } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { Heading } from "./Heading";
import { Screen } from "./Screen";
import { colors } from "../theme/tokens";
import { isValidVin, normalizeVin } from "../features/inventory/inventoryRepository";
import { InventoryCamera, type FocusPoint, type FocusStatus, type InventoryCameraCapabilities } from "../features/inventory/inventoryCamera";
import {
  closePhysicalRound, departments, latestVehicleReference, listPhysicalCaptures, listPhysicalRounds, lookupPhysicalVin,
  reconcilePhysicalRound, referenceNotes, resolvePhysicalVin, savePhysicalCapture, startPhysicalRound, storeVehicleReference,
  type CapturedVehicle, type Department, type PhysicalRound, type ReferenceStatus, type VehicleInput, type VehicleReferenceSource,
} from "../features/inventory/physicalInventoryRepository";
import { buildPhysicalInventoryExcel, inventoryFileLimit, readInventoryWorkbook } from "../features/inventory/physicalInventoryWorkbook";

const card = { padding: 16, gap: 10, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 16 } as const;
const input = { padding: 12, minHeight: 44, borderColor: colors.border, borderWidth: 1, borderRadius: 10, color: colors.text } as const;
const editableFields = [["model", "Modelo"], ["color", "Color"], ["plate", "Placa"], ["observation", "Observación"]] as const;
type Draft = VehicleInput & { reference: ReferenceStatus };
const zoomLevels = [0, 0.12, 0.25, 0.4, 0.6];
const zoomRatios = [1, 1.5, 2, 2.5, 3];

function Button({ label, onPress, disabled, tone, selected }: {
  label: string; onPress: () => void; disabled?: boolean; tone?: "accent" | "outline" | "success" | "pending"; selected?: boolean;
}) {
  const fill = tone === "accent" ? colors.accent : tone === "success" ? colors.success : tone === "pending" ? colors.pending : undefined;
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled, selected }} disabled={disabled} onPress={onPress}
    style={[styles.button, tone && styles.boxed, tone && { backgroundColor: fill ?? colors.surface, borderColor: selected ? colors.accent : fill ?? colors.border },
      disabled && { opacity: 0.45 }]}>
    <Text style={{ color: fill ? colors.background : tone === "outline" && !selected ? colors.text : colors.accent, fontWeight: "700", textAlign: tone ? "center" : "left" }}>{label}</Text>
  </Pressable>;
}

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
  const [vin, setVin] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [scanner, setScanner] = useState(false);
  const [manual, setManual] = useState(false);
  const [editing, setEditing] = useState(false);
  const [torch, setTorch] = useState(false);
  const [zoomStep, setZoomStep] = useState(0);
  const [cameraCapabilities, setCameraCapabilities] = useState<InventoryCameraCapabilities | null>(null);
  const [exposureIndex, setExposureIndex] = useState(0);
  const [focusPoint, setFocusPoint] = useState<FocusPoint | null>(null);
  const [focusStatus, setFocusStatus] = useState<FocusStatus | "focusing" | null>(null);
  const [previewSize, setPreviewSize] = useState({ width: 0, height: 0 });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const gate = useRef(false);
  const acceptingScan = useRef(false);
  const scannerSession = useRef(0);
  const selectedRoundId = useRef<string | null>(null);
  const focused = useRef(false);

  const closeScanner = useCallback(() => {
    scannerSession.current += 1;
    acceptingScan.current = false;
    setScanner(false);
    setDraft(null);
    setVin("");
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
    setVin("");
    setDraft(null);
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

  const openScanner = async () => {
    setTorch(false);
    setZoomStep(0);
    setCameraCapabilities(null);
    setExposureIndex(0);
    setFocusPoint(null);
    setFocusStatus(null);
    setEditing(false);
    setDraft(null);
    setVin("");
    const session = ++scannerSession.current;
    let granted = false;
    try {
      const current = await getPermission();
      granted = current.granted || (await requestPermission()).granted;
    } catch { /* La entrada manual sigue disponible. */ }
    if (!focused.current || scannerSession.current !== session) return;
    acceptingScan.current = granted;
    setManual(!granted);
    setScanner(true);
    if (!granted) setError("Cámara no disponible. Puedes teclear el VIN.");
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

  const search = (raw: string, fromCamera = false) => void run(async () => {
    if (!round || round.closed_at_utc) return;
    const session = scannerSession.current;
    setDraft(null);
    setEditing(false);
    const scannedVin = normalizeVin(raw);
    if (fromCamera && !isValidVin(scannedVin)) {
      setManual(true);
      setVin("");
      throw new Error("El código no contiene un VIN completo. Puedes volver a escanear o teclear el VIN.");
    }
    const normalized = await resolvePhysicalVin(db, round, raw);
    if (captures.some((item) => item.vin === normalized)) {
      if (fromCamera) setManual(true);
      throw new Error("Este VIN ya fue capturado en la jornada.");
    }
    const found = round.source_id ? await lookupPhysicalVin(db, round.id, normalized) : null;
    if (scannerSession.current !== session) return;
    setDraft({
      vin: normalized, model: found?.model ?? "", color: found?.color ?? "", plate: found?.plate ?? "", observation: "",
      reference: !round.source_id ? "NO_REFERENCE" : found?.conflicted ? "CONFLICT" : found ? "FOUND" : "UNLISTED",
    });
  });

  const save = () => void run(async () => {
    if (!round || round.closed_at_utc || !draft) return;
    const session = scannerSession.current;
    await savePhysicalCapture(db, round.id, draft);
    setCaptures(await listPhysicalCaptures(db, round.id));
    setNotice("Unidad guardada.");
    if (scannerSession.current !== session) return;
    setDraft(null);
    setVin("");
    acceptingScan.current = !manual;
    setFocusPoint(null);
    setFocusStatus(null);
  });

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

  const cameraVisible = scanner && !manual && !draft;
  const scannerVersion = scannerSession.current;
  const adjustedZoom = [...new Set(zoomRatios.map((ratio) => Math.min(ratio, cameraCapabilities?.maxZoom ?? 1)))];
  const currentZoomStep = Math.min(zoomStep, (InventoryCamera ? adjustedZoom : zoomLevels).length - 1);
  const maximumZoomStep = (InventoryCamera ? adjustedZoom : zoomLevels).length - 1;
  const exposureEv = (exposureIndex * (cameraCapabilities?.exposureStep ?? 0)).toFixed(1);
  const exposureLabel = exposureIndex === 0 ? "Brillo 0 EV" : "Brillo " + (exposureIndex > 0 ? "+" : "") + exposureEv + " EV";
  const focusLabel = ({
    focusing: "Enfocando…", focused: "Enfoque listo", retry: "Prueba mover el teléfono y vuelve a enfocar.",
    unavailable: "El enfoque puntual no está disponible.",
  } as const)[focusStatus ?? "focusing"];

  const requestFocus = (x: number, y: number) => {
    if (!cameraCapabilities) return;
    setFocusPoint((current) => ({ x, y, request: (current?.request ?? 0) + 1 }));
    setFocusStatus("focusing");
  };

  const cameraError = () => {
    if (scannerSession.current !== scannerVersion) return;
    acceptingScan.current = false;
    setManual(true);
    setCameraCapabilities(null);
    setError("No se pudo abrir la cámara. Puedes teclear el VIN.");
  };

  const scanBarcode = (data: string) => {
    if (gate.current || !acceptingScan.current || scannerSession.current !== scannerVersion) return;
    acceptingScan.current = false;
    search(data, true);
  };

  return <Screen>
    <Heading title="Inventario físico" />
    {onDemo ? <Button label="Abrir pruebas de escáner" onPress={onDemo} disabled={busy} /> : null}
    <View style={card}>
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
      <View style={card}>
        <Text style={{ color: colors.text, fontWeight: "700" }}>{roundLabel(round)}</Text>
        <Text style={{ color: colors.muted }}>{roundStatus(round)} · {captures.length} unidades capturadas</Text>
        <Text style={{ color: colors.muted }}>{round.filename ?? referenceNotes.NO_REFERENCE}</Text>
      </View>
      {captures.length > 0 || Boolean(reconciliation?.rows?.length) ? <View style={card}>
        <Button label="Compartir o enviar Excel" onPress={share} disabled={busy || loading} />
        {captures.slice(-5).reverse().map((item) => <View key={item.vin} style={styles.captureRow}>
          <Text style={{ color: colors.text }}>{item.vin}{item.model ? " · " + item.model : ""}</Text>
          {item.reference_status !== "FOUND" ? <Text style={{ color: colors.pending }}>{referenceNotes[item.reference_status]}</Text> : null}
        </View>)}
      </View> : null}
      {round.source_id ? <View style={card}>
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
    <Modal visible={scanner} onRequestClose={closeScanner} animationType="slide">
      <SafeAreaView style={styles.scannerScreen}>
        <View style={styles.scannerHeader}>
          <Heading title="Escanear VIN" />
          <Pressable accessibilityRole="button" accessibilityLabel="Cerrar escáner" onPress={closeScanner} style={[styles.button, styles.boxed]}>
            <Text style={{ color: colors.text, fontSize: 22 }}>×</Text>
          </Pressable>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scannerContent}>
          {cameraVisible ? <>
            <View style={styles.preview} onLayout={({ nativeEvent: { layout } }) => setPreviewSize({ width: layout.width, height: layout.height })}>
              {InventoryCamera ? <InventoryCamera style={StyleSheet.absoluteFill} torch={torch}
                zoomRatio={adjustedZoom[currentZoomStep]} exposureIndex={exposureIndex} focusPoint={focusPoint}
                onCameraReady={({ nativeEvent }) => {
                  if (scannerSession.current === scannerVersion) setCameraCapabilities(nativeEvent);
                }}
                onCameraError={cameraError} onBarcode={({ nativeEvent }) => scanBarcode(nativeEvent.data)}
                onFocusResult={({ nativeEvent }) => {
                  if (scannerSession.current === scannerVersion) setFocusStatus(nativeEvent.status);
                }} />
                : <CameraView facing="back" style={StyleSheet.absoluteFill} enableTorch={torch} zoom={zoomLevels[currentZoomStep]}
                  barcodeScannerSettings={{ barcodeTypes: ["qr", "code39", "code128", "pdf417"] }}
                  onMountError={cameraError} onBarcodeScanned={({ data }) => scanBarcode(data)} />}
              <View pointerEvents="none" style={styles.guide}>
                <View style={[styles.corner, styles.topLeft]} /><View style={[styles.corner, styles.topRight]} />
                <View style={[styles.corner, styles.bottomLeft]} /><View style={[styles.corner, styles.bottomRight]} />
                <View style={styles.scanLine} />
              </View>
              {InventoryCamera ? <Pressable accessibilityRole="button" accessibilityLabel="Enfocar cámara"
                disabled={!cameraCapabilities} style={StyleSheet.absoluteFill} onPress={({ nativeEvent }) => {
                  if (previewSize.width && previewSize.height) {
                    requestFocus(nativeEvent.locationX / previewSize.width, nativeEvent.locationY / previewSize.height);
                  }
                }} /> : null}
            </View>
            <Text style={styles.centeredHint}>{InventoryCamera
              ? "Apunta al código del parabrisas y toca la imagen para enfocar."
              : "Apunta al QR o al código de barras del parabrisas. Si hay reflejo, cambia el ángulo."}</Text>
            <View style={styles.zoomControls}>
              <Button label="Zoom −" tone="outline" onPress={() => setZoomStep(currentZoomStep - 1)} disabled={currentZoomStep === 0} />
              <Text accessibilityLiveRegion="polite" style={styles.centeredHint}>{InventoryCamera
                ? adjustedZoom[currentZoomStep].toLocaleString("es-MX", { maximumFractionDigits: 1 }) + "×"
                : "Nivel " + (currentZoomStep + 1) + " de " + zoomLevels.length}</Text>
              <Button label="Zoom +" tone="outline" onPress={() => setZoomStep(currentZoomStep + 1)} disabled={currentZoomStep === maximumZoomStep} />
            </View>
            {InventoryCamera ? <>
              <View style={styles.zoomControls}>
                <Button label="Brillo −" tone="outline" onPress={() => setExposureIndex(exposureIndex - 1)} disabled={exposureIndex <= (cameraCapabilities?.minExposure ?? 0)} />
                <Text accessibilityLiveRegion="polite" style={styles.centeredHint}>{exposureLabel}</Text>
                <Button label="Brillo +" tone="outline" onPress={() => setExposureIndex(exposureIndex + 1)} disabled={exposureIndex >= (cameraCapabilities?.maxExposure ?? 0)} />
              </View>
              {focusStatus ? <Text accessibilityLiveRegion="polite" style={styles.centeredHint}>{focusLabel}</Text> : null}
              <Text style={styles.centeredHint}>{cameraCapabilities?.mainLensPinned ? "Cámara principal fijada" : "Cámara trasera"}</Text>
            </> : null}
            <View style={styles.actions}>
              <View style={styles.action}><Button label={torch ? "Linterna encendida" : "Linterna"} tone="outline" selected={torch}
                onPress={() => setTorch(!torch)} disabled={Boolean(InventoryCamera && !cameraCapabilities?.torchSupported)} /></View>
              <View style={styles.action}><Button label="Teclear VIN" tone="outline" disabled={busy} onPress={() => {
                acceptingScan.current = false;
                setManual(true);
                setNotice("");
              }} /></View>
            </View>
          </> : null}
          {manual && !draft ? <View style={card}>
            <Text style={styles.sectionTitle}>Teclear VIN</Text>
            <Text style={{ color: colors.muted }}>{round?.source_id
              ? "Escribe el VIN completo o sus últimos 8 caracteres."
              : "Escribe el VIN completo de 17 caracteres."}</Text>
            <TextInput accessibilityLabel="VIN" value={vin} onChangeText={(value) => setVin(normalizeVin(value))}
              placeholder={round?.source_id ? "17 o últimos 8 caracteres" : "VIN completo"} placeholderTextColor={colors.muted}
              maxLength={64} autoCapitalize="characters" autoCorrect={false} editable={!busy} returnKeyType="search" onSubmitEditing={() => search(vin)} style={input} />
            <Button label={round?.source_id ? "Buscar VIN" : "Continuar"} tone="accent" onPress={() => search(vin)} disabled={busy || !vin} />
            <Button label="Volver a escanear" onPress={() => void run(openScanner)} disabled={busy} />
          </View> : null}
          {draft ? <View style={card}>
            <Text selectable style={styles.vin}>{draft.vin}</Text>
            <Text style={{ color: draft.reference === "FOUND" ? colors.success : colors.pending }}>
              {draft.reference === "FOUND" ? "Unidad encontrada en la base" : referenceNotes[draft.reference]}
            </Text>
            {draft.reference === "FOUND" && !editing ? <>
              <Text style={styles.vehicleTitle}>{draft.model || "Modelo sin registrar"}</Text>
              <View style={styles.actions}>
                <View style={styles.action}><Text style={{ color: colors.muted }}>Color</Text><Text style={styles.unitValue}>{draft.color || "Sin registrar"}</Text></View>
                <View style={styles.action}><Text style={{ color: colors.muted }}>Placa</Text><Text style={styles.unitValue}>{draft.plate || "Sin registrar"}</Text></View>
              </View>
              <Text style={styles.centeredHint}>¿Coincide con lo que ves?</Text>
              <View style={styles.actions}>
                <View style={styles.action}><Button label="Todo correcto" tone="success" onPress={save} disabled={busy} /></View>
                <View style={styles.action}><Button label="Hay diferencia" tone="pending" onPress={() => setEditing(true)} disabled={busy} /></View>
              </View>
            </> : <>
              {editableFields.map(([key, label]) => <View key={key} style={{ gap: 4 }}>
                <Text style={{ color: colors.secondary }}>{label}</Text>
                <TextInput accessibilityLabel={label} value={draft[key]} editable={!busy} multiline={key === "observation"}
                  maxLength={key === "observation" ? 500 : 120} style={input}
                  onChangeText={(value) => setDraft((current) => current ? { ...current, [key]: value } : null)} />
              </View>)}
              <Button label="Guardar unidad" tone="accent" onPress={save} disabled={busy} />
            </>}
            <Button label="Cambiar VIN" disabled={busy} onPress={() => {
              acceptingScan.current = false;
              setManual(true);
              setDraft(null);
              setVin("");
              setError("");
            }} />
          </View> : null}
          {error || notice ? <Text accessibilityLiveRegion="polite" style={{ color: error ? colors.attention : colors.success }}>{error || notice}</Text> : null}
          {busy ? <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>Procesando…</Text> : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  </Screen>;
}

const styles = StyleSheet.create({
  sectionTitle: { color: colors.text, fontWeight: "700", fontSize: 16 },
  button: { minHeight: 48, justifyContent: "center" },
  boxed: { borderWidth: 1, borderColor: colors.border, borderRadius: 14, paddingHorizontal: 12 },
  actions: { flexDirection: "row", gap: 10, marginTop: 4 },
  action: { flex: 1 },
  captureRow: { borderTopWidth: 1, borderTopColor: colors.border, paddingVertical: 10, gap: 3 },
  scannerScreen: { flex: 1, backgroundColor: colors.background },
  scannerHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingVertical: 12 },
  scannerContent: { paddingHorizontal: 20, paddingBottom: 24, gap: 12 },
  preview: { width: "100%", aspectRatio: 1.25, maxHeight: 380, borderRadius: 20, overflow: "hidden", backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  guide: { position: "absolute", top: "20%", bottom: "20%", left: "10%", right: "10%", justifyContent: "center" },
  corner: { position: "absolute", width: 30, height: 30, borderColor: colors.accent },
  topLeft: { top: 0, left: 0, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: 12 },
  topRight: { top: 0, right: 0, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: 12 },
  bottomLeft: { bottom: 0, left: 0, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: 12 },
  bottomRight: { bottom: 0, right: 0, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: 12 },
  scanLine: { height: 2, backgroundColor: colors.accent },
  centeredHint: { color: colors.secondary, textAlign: "center" },
  zoomControls: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12 },
  vin: { color: colors.accent, fontWeight: "700", letterSpacing: 1 },
  vehicleTitle: { color: colors.text, fontWeight: "700", fontSize: 23 },
  unitValue: { color: colors.text, fontWeight: "600", marginTop: 4 },
});
