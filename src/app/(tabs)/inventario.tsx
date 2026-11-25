import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, Modal, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { StorageAccessFramework, deleteAsync } from "expo-file-system/legacy";
import { physicalVehiclesCsv } from "../../features/inventory/physicalVehiclesCsv";
import Constants from "expo-constants";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useFocusEffect } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { Heading } from "../../components/Heading";
import { PhysicalInventory } from "../../components/PhysicalInventory";
import { Screen } from "../../components/Screen";
import { colors } from "../../theme/tokens";
import {
  closeInventorySession,
  createInventorySession,
  getInventorySessionDetails,
  isValidVin,
  listInventorySessions,
  normalizeVin,
  recordInventoryScan,
  syntheticExpectedUnits,
  type InventorySession,
  type InventorySessionDetails,
} from "../../features/inventory/inventoryRepository";

const card = { padding: 16, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 12 } as const;
const field = { minHeight: 44, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, color: colors.text, fontSize: 13 } as const;

function localDate(value: string) {
  return new Date(value).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" });
}

function Label({ children }: { children: string }) {
  return <Text style={{ color: colors.muted, fontSize: 11, letterSpacing: 1.2 }}>{children}</Text>;
}

function Field({ label, value, onChangeText, placeholder, keyboardType }: {
  label: string; value: string; onChangeText: (value: string) => void; placeholder?: string; keyboardType?: "default" | "numeric" | "visible-password";
}) {
  return <View style={{ gap: 6 }}><Text style={{ color: colors.secondary, fontSize: 12 }}>{label}</Text><TextInput value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={colors.muted} keyboardType={keyboardType} autoCapitalize="characters" style={field} /></View>;
}

export default function Inventario() {
  const [showDemo, setShowDemo] = useState(false);
  const synthetic = Constants.expoConfig?.extra?.onenieSyntheticTest === true;
  if (synthetic && showDemo) return <InventarioSintetico onExit={() => setShowDemo(false)} />;
  return <PhysicalInventory onDemo={synthetic ? () => setShowDemo(true) : undefined} />;
}

function InventarioSintetico({ onExit }: { onExit: () => void }) {
  const db = useSQLiteContext();
  const [, requestPermission, getPermission] = useCameraPermissions();
  const [sessions, setSessions] = useState<InventorySession[]>([]);
  const [details, setDetails] = useState<InventorySessionDetails | null>(null);
  const [sessionName, setSessionName] = useState("Inventario Patio Norte — jornada sintética");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [scannerId, setScannerId] = useState<number | null>(null);
  const [scannerError, setScannerError] = useState("");
  const [vin, setVin] = useState("");
  const [lastSix, setLastSix] = useState("");
  const [observedMake, setObservedMake] = useState("");
  const [observedModel, setObservedModel] = useState("");
  const [observedYear, setObservedYear] = useState("");
  const [observedColor, setObservedColor] = useState("");
  const [observedPlates, setObservedPlates] = useState("");
  const [location, setLocation] = useState("");
  const [notes, setNotes] = useState("");
  const [markDiscrepancy, setMarkDiscrepancy] = useState(false);
  const scannerGeneration = useRef(0);
  const requestingCamera = useRef(false);
  const saving = useRef(false);

  const closeScanner = useCallback(() => {
    scannerGeneration.current++;
    setScannerId(null);
  }, []);

  useEffect(() => {
    if (scannerId === null) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") closeScanner();
    });
    return () => subscription.remove();
  }, [closeScanner, scannerId]);

  const loadSession = useCallback(async (sessionId: string) => {
    const value = await getInventorySessionDetails(db, sessionId);
    setDetails(value);
  }, [db]);

  useFocusEffect(useCallback(() => {
    let active = true;
    void (async () => {
      try {
        const rows = await listInventorySessions(db);
        if (!active) return;
        setSessions(rows);
        const selected = rows.find((item) => item.status === "OPEN") ?? rows[0];
        if (selected) {
          const value = await getInventorySessionDetails(db, selected.id);
          if (active) setDetails(value);
        } else if (active) setDetails(null);
      } catch {
        if (active) setError("No se pudieron consultar las jornadas locales.");
      }
    })();
    return () => {
      active = false;
      closeScanner();
    };
  }, [closeScanner, db]));

  const refreshSessions = useCallback(async (selectedId?: string) => {
    const rows = await listInventorySessions(db);
    setSessions(rows);
    const selected = selectedId ? rows.find((item) => item.id === selectedId) : rows.find((item) => item.status === "OPEN") ?? rows[0];
    if (selected) await loadSession(selected.id);
    else setDetails(null);
  }, [db, loadSession]);

  const createDemoSession = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const id = await createInventorySession(db, sessionName, syntheticExpectedUnits, "SYNTHETIC_DEMO");
      await refreshSessions(id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo iniciar la jornada sintética.");
    } finally {
      setBusy(false);
    }
  }, [busy, db, refreshSessions, sessionName]);

  const openScanner = useCallback(async () => {
    if (requestingCamera.current) return;
    requestingCamera.current = true;
    const id = ++scannerGeneration.current;
    setError("");
    setScannerError("");
    setMessage("");
    try {
      let currentPermission = await getPermission();
      if (id !== scannerGeneration.current) return;
      if (!currentPermission.granted && currentPermission.canAskAgain) {
        currentPermission = await requestPermission();
      }
      if (id !== scannerGeneration.current) return;
      if (!currentPermission.granted) {
        setScannerError(currentPermission.canAskAgain
          ? "Para escanear, permite el uso de la cámara. También puedes escribir el VIN."
          : "Activa Cámara en los permisos de Onenie en Ajustes de Android o escribe el VIN.");
        return;
      }
      setScannerId(id);
    } catch {
      if (id === scannerGeneration.current) setScannerError("No se pudo abrir la cámara. Puedes escribir el VIN.");
    } finally {
      requestingCamera.current = false;
    }
  }, [getPermission, requestPermission]);

  const selectVin = useCallback((value: string) => {
    const normalized = normalizeVin(value);
    if (normalized === vin) return;
    setError("");
    setMessage("");
    setScannerError("");
    setVin(normalized);
    setLastSix(normalized.slice(-6));
    setLocation("");
    setNotes("");
    const expected = details?.expectedUnits.find((unit) => unit.vin_normalized === normalized);
    setObservedMake(expected?.make ?? "");
    setObservedModel(expected?.model ?? "");
    setObservedYear(expected?.modelYear?.toString() ?? "");
    setObservedColor(expected?.color ?? "");
    setObservedPlates(expected?.plates ?? "");
    setMarkDiscrepancy(false);
  }, [details, vin]);

  const saveScan = useCallback(async () => {
    if (!details || busy || saving.current) return;
    if (!isValidVin(vin)) {
      setError("El VIN debe estar completo y tener 17 caracteres válidos.");
      return;
    }
    const year = observedYear.trim() ? Number(observedYear) : null;
    if (year !== null && (!Number.isInteger(year) || year < 1900 || year > 2100)) {
      setError("Revisa el año observado.");
      return;
    }
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      const saved = await recordInventoryScan(db, {
        sessionId: details.session.id,
        vin,
        observed: { vin, make: observedMake || null, model: observedModel || null, modelYear: year, color: observedColor || null, plates: observedPlates || null },
        location,
        notes,
        markDiscrepancy,
      });
      await refreshSessions(details.session.id);
      setMessage(saved.result === "MATCHED" ? "Unidad conciliada." : saved.result === "DISCREPANCY" ? "Discrepancia registrada." : "Unidad sobrante registrada.");
      setVin("");
      setLastSix("");
      setObservedMake("");
      setObservedModel("");
      setObservedYear("");
      setObservedColor("");
      setObservedPlates("");
      setLocation("");
      setNotes("");
      setMarkDiscrepancy(false);
    } catch (reason) {
      const text = reason instanceof Error ? reason.message : "No se pudo guardar el escaneo.";
      setError(text.includes("UNIQUE") ? "Este VIN ya tiene un registro en esta jornada. Revisa la lista de escaneos." : text);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }, [busy, db, details, location, markDiscrepancy, notes, observedColor, observedMake, observedModel, observedPlates, observedYear, refreshSessions, vin]);

  const exporting = useRef(false);
  const exportVehicles = async () => {
    if (!details?.scans.length || exporting.current || busy) return;
    exporting.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    let uri: string | undefined;
    try {
      const folder = await StorageAccessFramework.requestDirectoryPermissionsAsync();
      if (!folder.granted) return;
      const name = `autos-fisicos-${Date.now()}`;
      uri = await StorageAccessFramework.createFileAsync(folder.directoryUri, name, "text/csv");
      await StorageAccessFramework.writeAsStringAsync(uri, physicalVehiclesCsv(details));
      setMessage(`Exportación guardada. ${details.scans.length} autos físicos.`);
    } catch {
      if (uri) await deleteAsync(uri, { idempotent: true }).catch(() => undefined);
      setError("No se pudo guardar el CSV de la jornada.");
    } finally {
      exporting.current = false;
      setBusy(false);
    }
  };

  const finishSession = useCallback(() => {
    if (!details || details.session.status !== "OPEN" || busy) return;
    Alert.alert("Cerrar jornada", "La conciliación quedará guardada y no se podrán agregar más escaneos.", [
      { text: "Cancelar", style: "cancel" },
      { text: "Cerrar jornada", onPress: () => {
        setBusy(true);
        void closeInventorySession(db, details.session.id)
          .then(() => refreshSessions(details.session.id))
          .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "No se pudo cerrar la jornada."))
          .finally(() => setBusy(false));
      } },
    ]);
  }, [busy, db, details, refreshSessions]);

  const suffixCandidates = lastSix.length === 6 && details
    ? details.expectedUnits.filter((unit) => unit.vin_normalized.endsWith(normalizeVin(lastSix)))
    : [];
  const expectedForVin = details?.expectedUnits.find((unit) => unit.vin_normalized === normalizeVin(vin));
  const scannedVins = new Set(details?.scans.map((scan) => scan.vin_normalized) ?? []);
  const alreadyRegistered = scannedVins.has(vin);
  const missingUnits = details?.expectedUnits.filter((unit) => !scannedVins.has(unit.vin_normalized)) ?? [];

  return <Screen>
    <Heading title="Inventario" />
    <Pressable accessibilityRole="button" onPress={onExit} style={{ minHeight: 44, justifyContent: "center" }}>
      <Text style={{ color: colors.accent }}>Volver al inventario físico</Text>
    </Pressable>
    <View style={card}>
      <Label>MODO SINTÉTICO AISLADO</Label>
      <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>La fuente real de órdenes no existe en este checkout. Estos VIN y vehículos son ficticios; esta jornada no se mezcla con facturas ni pagos.</Text>
      {!details ? <>
        <Field label="Nombre de la jornada" value={sessionName} onChangeText={setSessionName} />
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void createDemoSession()} style={{ minHeight: 46, alignItems: "center", justifyContent: "center", borderRadius: 13, backgroundColor: colors.accent, opacity: busy ? 0.6 : 1 }}><Text style={{ color: colors.background, fontWeight: "700" }}>{busy ? "Iniciando…" : "Iniciar jornada de demostración"}</Text></Pressable>
      </> : <>
        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}><View style={{ flex: 1, gap: 4 }}><Text style={{ color: colors.text, fontSize: 15, fontWeight: "600" }}>{details.session.name}</Text><Text style={{ color: colors.muted, fontSize: 11 }}>{localDate(details.session.started_at_utc)} · {details.session.status === "OPEN" ? "Abierta" : "Cerrada"}</Text></View><Text style={{ color: colors.accent, fontSize: 12 }}>{details.expectedUnits.length} esperadas</Text></View>
        {details.session.status === "CLOSED" ? <><Field label="Nueva jornada sintética" value={sessionName} onChangeText={setSessionName} /><Pressable accessibilityRole="button" disabled={busy} onPress={() => void createDemoSession()} style={{ minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: colors.accent, opacity: busy ? 0.6 : 1 }}><Text style={{ color: colors.background, fontWeight: "700" }}>{busy ? "Iniciando…" : "Iniciar otra jornada de demostración"}</Text></Pressable></> : null}
        {sessions.length > 1 ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>{sessions.map((item) => <Pressable key={item.id} accessibilityRole="button" onPress={() => void loadSession(item.id)} style={{ paddingHorizontal: 12, minHeight: 38, justifyContent: "center", borderRadius: 18, borderWidth: 1, borderColor: item.id === details.session.id ? colors.accent : colors.border }}><Text style={{ color: item.id === details.session.id ? colors.accent : colors.secondary, fontSize: 11 }}>{item.name}</Text></Pressable>)}</ScrollView> : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <View style={{ flexGrow: 1, padding: 10, borderRadius: 12, backgroundColor: colors.background }}><Text style={{ color: colors.muted, fontSize: 10 }}>CONCILIADOS</Text><Text style={{ color: colors.success, fontSize: 18, fontWeight: "700" }}>{details.summary.matched}</Text></View>
          <View style={{ flexGrow: 1, padding: 10, borderRadius: 12, backgroundColor: colors.background }}><Text style={{ color: colors.muted, fontSize: 10 }}>DISCREPANCIA</Text><Text style={{ color: colors.pending, fontSize: 18, fontWeight: "700" }}>{details.summary.discrepancy}</Text></View>
          <View style={{ flexGrow: 1, padding: 10, borderRadius: 12, backgroundColor: colors.background }}><Text style={{ color: colors.muted, fontSize: 10 }}>FALTANTES</Text><Text style={{ color: colors.attention, fontSize: 18, fontWeight: "700" }}>{details.summary.missing}</Text></View>
          <View style={{ flexGrow: 1, padding: 10, borderRadius: 12, backgroundColor: colors.background }}><Text style={{ color: colors.muted, fontSize: 10 }}>SOBRANTES</Text><Text style={{ color: colors.secondary, fontSize: 18, fontWeight: "700" }}>{details.summary.surplus}</Text></View>
        </View>
      </>}
    </View>

    {details?.session.status === "OPEN" ? <View style={card}>
      <Label>REGISTRAR UNIDAD FÍSICA</Label>
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => void openScanner()} style={{ minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 12, borderWidth: 1, borderColor: colors.accent }}><Text style={{ color: colors.accent, fontWeight: "600" }}>▣  Leer QR o código de barras</Text></Pressable>
      {scannerError && scannerId === null ? <Text accessibilityRole="alert" style={{ color: colors.attention }}>{scannerError}</Text> : null}
      <Field label="VIN completo (17 caracteres)" value={vin} onChangeText={selectVin} placeholder="Confirma el VIN completo" keyboardType="visible-password" />
      {alreadyRegistered ? <Text accessibilityRole="alert" style={{ color: colors.attention }}>Este VIN ya está registrado en la jornada.</Text> : null}
      <Field label="Buscar unidad esperada por últimos 6 caracteres" value={lastSix} onChangeText={(value) => setLastSix(normalizeVin(value).slice(-6))} placeholder="Últimos seis" />
      {suffixCandidates.length ? <View style={{ gap: 6 }}><Text style={{ color: colors.secondary, fontSize: 12 }}>{suffixCandidates.length === 1 ? "Coincidencia esperada" : `${suffixCandidates.length} coincidencias; selecciona el VIN completo`}</Text>{suffixCandidates.map((unit) => <Pressable key={unit.id} accessibilityRole="button" onPress={() => selectVin(unit.vin)} style={{ padding: 10, borderRadius: 10, backgroundColor: colors.background, gap: 4 }}><Text style={{ color: colors.accent, fontSize: 12 }}>{unit.vin_normalized}</Text><Text style={{ color: colors.text, fontSize: 12 }}>{unit.make} {unit.model} · {unit.color ?? "Sin color"} · {unit.plates ?? "Sin placas"}</Text></Pressable>)}</View> : null}
      {vin && isValidVin(vin) ? <View style={{ padding: 10, borderRadius: 10, backgroundColor: colors.background, gap: 4 }}><Text style={{ color: expectedForVin ? colors.success : colors.pending, fontSize: 12, fontWeight: "600" }}>{expectedForVin ? "VIN dentro de la copia esperada" : "VIN fuera de la copia esperada"}</Text>{expectedForVin ? <Text style={{ color: colors.secondary, fontSize: 12 }}>{expectedForVin.make} {expectedForVin.model} · {expectedForVin.modelYear} · {expectedForVin.color ?? "Sin color"} · {expectedForVin.plates ?? "Sin placas"}</Text> : null}</View> : null}
      <Field label="Marca observada" value={observedMake} onChangeText={setObservedMake} placeholder="Marca" />
      <Field label="Modelo observado" value={observedModel} onChangeText={setObservedModel} placeholder="Modelo" />
      <Field label="Año observado" value={observedYear} onChangeText={setObservedYear} placeholder="Año" keyboardType="numeric" />
      <Field label="Color observado" value={observedColor} onChangeText={setObservedColor} placeholder="Color" />
      <Field label="Placas observadas" value={observedPlates} onChangeText={setObservedPlates} placeholder="Placas" />
      <Field label="Ubicación / cajón" value={location} onChangeText={setLocation} placeholder="Patio y espacio" />
      <Field label="Observaciones" value={notes} onChangeText={setNotes} placeholder="Notas de la unidad" />
      {expectedForVin ? <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: markDiscrepancy }} onPress={() => setMarkDiscrepancy((value) => !value)} style={{ minHeight: 40, flexDirection: "row", alignItems: "center", gap: 9 }}><View style={{ width: 22, height: 22, borderWidth: 1, borderColor: colors.checkbox, borderRadius: 6, alignItems: "center", justifyContent: "center", backgroundColor: markDiscrepancy ? colors.accent : "transparent" }}><Text style={{ color: colors.background }}>{markDiscrepancy ? "✓" : ""}</Text></View><Text style={{ color: colors.secondary, fontSize: 12 }}>Marcar discrepancia aunque los campos coincidan</Text></Pressable> : null}
      {error ? <Text accessibilityRole="alert" style={{ color: colors.attention, fontSize: 12, lineHeight: 18 }}>{error}</Text> : null}
      {message ? <Text style={{ color: colors.success, fontSize: 12 }}>{message}</Text> : null}
      <Pressable accessibilityRole="button" disabled={busy || alreadyRegistered || !isValidVin(vin)} onPress={() => void saveScan()} style={{ minHeight: 46, alignItems: "center", justifyContent: "center", borderRadius: 13, backgroundColor: colors.accent, opacity: busy || alreadyRegistered || !isValidVin(vin) ? 0.5 : 1 }}><Text style={{ color: colors.background, fontWeight: "700" }}>{busy ? "Guardando…" : "Confirmar y guardar registro"}</Text></Pressable>
    </View> : null}

    {details ? <View style={card}>
      <Label>CONCILIACIÓN</Label>
      {details.scans.length ? details.scans.map((scan) => <View key={scan.id} style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.border, gap: 4 }}><Text style={{ color: scan.result === "MATCHED" ? colors.success : scan.result === "DISCREPANCY" ? colors.pending : colors.secondary, fontSize: 12, fontWeight: "600" }}>{scan.result === "MATCHED" ? "Conciliado" : scan.result === "DISCREPANCY" ? "Con discrepancia" : "Sobrante"} · {scan.vin_normalized}</Text><Text style={{ color: colors.muted, fontSize: 11 }}>{[scan.observed_make, scan.observed_model, scan.observed_color, scan.observed_plates, scan.location].filter(Boolean).join(" · ") || "Sin observaciones adicionales"}</Text><Text style={{ color: colors.muted, fontSize: 10 }}>{localDate(scan.scanned_at_utc)}</Text></View>) : <Text style={{ color: colors.muted, fontSize: 12 }}>Aún no hay unidades registradas.</Text>}
      {details.summary.missing > 0 ? <View style={{ gap: 6, paddingTop: 8 }}><Label>UNIDADES FALTANTES</Label>{missingUnits.map((unit) => <Text key={unit.id} style={{ color: colors.attention, fontSize: 11 }}>{unit.vin_normalized} · {unit.make} {unit.model}</Text>)}</View> : null}
      {details.scans.length > 0 ? <Pressable accessibilityRole="button" disabled={busy} onPress={() => void exportVehicles()}
        style={{ minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: colors.surfaceAlt }}>
        <Text style={{ color: colors.accent }}>Exportar autos físicos (CSV)</Text>
      </Pressable> : null}
      {details.session.status === "OPEN" ? <Pressable accessibilityRole="button" disabled={busy} onPress={finishSession} style={{ minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: colors.surfaceAlt }}><Text style={{ color: colors.text, fontWeight: "600" }}>Finalizar y cerrar jornada</Text></Pressable> : null}
    </View> : null}

    {error && !details ? <Text accessibilityRole="alert" style={{ color: colors.attention, fontSize: 12 }}>{error}</Text> : null}

    {scannerId !== null ? <Modal key={scannerId} visible animationType="slide" onRequestClose={closeScanner}>
      <View style={{ flex: 1, padding: 20, paddingTop: 48, gap: 16, backgroundColor: colors.background }}>
        <Text style={{ color: colors.text, fontSize: 18, fontWeight: "700" }}>Escanear VIN</Text>
        <CameraView style={{ height: 380, borderRadius: 18, overflow: "hidden" }} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr", "code39", "code128", "pdf417"] }} onMountError={() => {
          if (scannerId !== scannerGeneration.current) return;
          closeScanner();
          setScannerError("La cámara no pudo iniciarse. Vuelve a intentarlo o escribe el VIN.");
        }} onBarcodeScanned={({ data }) => {
          if (scannerId !== scannerGeneration.current) return;
          const scannedVin = data.trim().toUpperCase();
          if (normalizeVin(scannedVin) !== scannedVin || !isValidVin(scannedVin)) {
            setScannerError("El código debe contener un VIN de 17 caracteres. Apunta a otro código.");
            return;
          }
          closeScanner();
          setScannerError("");
          setError("");
          selectVin(scannedVin);
        }} />
        {scannerError ? <Text accessibilityRole="alert" style={{ color: colors.attention }}>{scannerError}</Text> : null}
        <Text style={{ color: colors.muted, fontSize: 12 }}>Acepta QR, Code 39, Code 128 y PDF417. El VIN se valida y debe confirmarse antes de guardar.</Text>
        <Pressable accessibilityRole="button" onPress={closeScanner} style={{ minHeight: 46, alignItems: "center", justifyContent: "center", borderRadius: 13, backgroundColor: colors.surfaceAlt }}><Text style={{ color: colors.text }}>Cerrar escáner</Text></Pressable>
      </View>
    </Modal> : null}
  </Screen>;
}
