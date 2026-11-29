import { useLayoutEffect, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CameraView } from "expo-camera";
import { useSQLiteContext } from "expo-sqlite";
import { Button } from "./Button";
import { Heading } from "./Heading";
import { colors, inventoryCard, inventoryInput, inventoryLayout } from "../theme/tokens";
import { isValidVin, normalizeVin } from "../features/inventory/inventoryRepository";
import { InventoryCamera, type FocusPoint, type FocusStatus, type InventoryCameraCapabilities } from "../features/inventory/inventoryCamera";
import {
  listPhysicalCaptures, lookupPhysicalVin, referenceNotes, resolvePhysicalVin, savePhysicalCapture,
  type CapturedVehicle, type PhysicalRound, type ReferenceStatus, type VehicleInput,
} from "../features/inventory/physicalInventoryRepository";

const editableFields = [["model", "Modelo"], ["color", "Color"], ["plate", "Placa"], ["observation", "Observación"]] as const;
type Draft = VehicleInput & { reference: ReferenceStatus };
const zoomLevels = [0, 0.12, 0.25, 0.4, 0.6];
const zoomRatios = [1, 1.5, 2, 2.5, 3];

type ScannerProps = {
  round: PhysicalRound;
  captures: CapturedVehicle[];
  cameraGranted: boolean;
  requestCameraAccess: () => Promise<boolean>;
  onClose: () => void;
  onCapturesChange: (captures: CapturedVehicle[]) => void;
  run: (operation: () => Promise<void>) => Promise<void>;
  busy: boolean;
  error: string;
  notice: string;
  setError: (error: string) => void;
  setNotice: (notice: string) => void;
};

export function VinScannerModal({
  round, captures, cameraGranted, requestCameraAccess, onClose, onCapturesChange,
  run, busy, error, notice, setError, setNotice,
}: ScannerProps) {
  const db = useSQLiteContext();
  const [vin, setVin] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [manual, setManual] = useState(!cameraGranted);
  const [editing, setEditing] = useState(false);
  const [torch, setTorch] = useState(false);
  const [zoomStep, setZoomStep] = useState(0);
  const [cameraCapabilities, setCameraCapabilities] = useState<InventoryCameraCapabilities | null>(null);
  const [exposureIndex, setExposureIndex] = useState(0);
  const [focusPoint, setFocusPoint] = useState<FocusPoint | null>(null);
  const [focusStatus, setFocusStatus] = useState<FocusStatus | "focusing" | null>(null);
  const [previewSize, setPreviewSize] = useState({ width: 0, height: 0 });
  const [cameraAttempt, setCameraAttempt] = useState(0);
  const acceptingScan = useRef(cameraGranted);
  const scannerSession = useRef(0);
  const mounted = useRef(false);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const closeScanner = () => {
    scannerSession.current += 1;
    acceptingScan.current = false;
    onClose();
  };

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
    const granted = await requestCameraAccess();
    if (!mounted.current || scannerSession.current !== session) return;
    setCameraAttempt(session);
    acceptingScan.current = granted;
    setManual(!granted);
    if (!granted) setError("Cámara no disponible. Puedes teclear el VIN.");
  };

  const search = (raw: string, fromCamera = false) => void run(async () => {
    if (round.closed_at_utc) return;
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
    if (!mounted.current || scannerSession.current !== session) return;
    setDraft({
      vin: normalized, model: found?.model ?? "", color: found?.color ?? "", plate: found?.plate ?? "", observation: "",
      reference: !round.source_id ? "NO_REFERENCE" : found?.conflicted ? "CONFLICT" : found ? "FOUND" : "UNLISTED",
    });
  });

  const save = () => void run(async () => {
    if (round.closed_at_utc || !draft) return;
    const session = scannerSession.current;
    await savePhysicalCapture(db, round.id, draft);
    onCapturesChange(await listPhysicalCaptures(db, round.id));
    setNotice("Unidad guardada.");
    if (!mounted.current || scannerSession.current !== session) return;
    setDraft(null);
    setVin("");
    acceptingScan.current = !manual;
    setFocusPoint(null);
    setFocusStatus(null);
  });

  const cameraVisible = !manual && !draft;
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
    if (!mounted.current || scannerSession.current !== cameraAttempt) return;
    acceptingScan.current = false;
    setManual(true);
    setCameraCapabilities(null);
    setError("No se pudo abrir la cámara. Puedes teclear el VIN.");
  };

  const scanBarcode = (data: string) => {
    if (!mounted.current || busy || !acceptingScan.current || scannerSession.current !== cameraAttempt) return;
    acceptingScan.current = false;
    search(data, true);
  };

  return <Modal visible onRequestClose={closeScanner} animationType="slide">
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
                  if (mounted.current && scannerSession.current === cameraAttempt) setCameraCapabilities(nativeEvent);
                }}
                onCameraError={cameraError} onBarcode={({ nativeEvent }) => scanBarcode(nativeEvent.data)}
                onFocusResult={({ nativeEvent }) => {
                  if (mounted.current && scannerSession.current === cameraAttempt) setFocusStatus(nativeEvent.status);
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
          {manual && !draft ? <View style={inventoryCard}>
            <Text style={styles.sectionTitle}>Teclear VIN</Text>
            <Text style={{ color: colors.muted }}>{round.source_id
              ? "Escribe el VIN completo o sus últimos 8 caracteres."
              : "Escribe el VIN completo de 17 caracteres."}</Text>
            <TextInput accessibilityLabel="VIN" value={vin} onChangeText={(value) => setVin(normalizeVin(value))}
              placeholder={round.source_id ? "17 o últimos 8 caracteres" : "VIN completo"} placeholderTextColor={colors.muted}
              maxLength={64} autoCapitalize="characters" autoCorrect={false} editable={!busy} returnKeyType="search" onSubmitEditing={() => search(vin)} style={inventoryInput} />
            <Button label={round.source_id ? "Buscar VIN" : "Continuar"} tone="accent" onPress={() => search(vin)} disabled={busy || !vin} />
            <Button label="Volver a escanear" onPress={() => void run(openScanner)} disabled={busy} />
          </View> : null}
          {draft ? <View style={inventoryCard}>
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
                  maxLength={key === "observation" ? 500 : 120} style={inventoryInput}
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
    </Modal>;
}

const styles = StyleSheet.create({
  ...inventoryLayout,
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
