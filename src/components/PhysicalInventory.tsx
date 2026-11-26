import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, Modal, Pressable, ScrollView, Text, TextInput, View } from "react-native";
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
import {
  departments, latestVehicleReference, listPhysicalCaptures, listPhysicalRounds, lookupPhysicalVin, reconcilePhysicalRound, referenceNotes,
  savePhysicalCapture, startPhysicalRound, storeVehicleReference,
  type CapturedVehicle, type Department, type PhysicalRound, type ReferenceStatus, type VehicleInput, type VehicleReferenceSource,
} from "../features/inventory/physicalInventoryRepository";
import { buildPhysicalInventoryExcel, inventoryFileLimit, readInventoryWorkbook } from "../features/inventory/physicalInventoryWorkbook";

const card = { padding: 16, gap: 10, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 16 } as const;
const input = { padding: 12, minHeight: 44, borderColor: colors.border, borderWidth: 1, borderRadius: 10, color: colors.text } as const;
const editableFields = [["model", "Modelo"], ["color", "Color"], ["plate", "Placa"], ["observation", "Observación"]] as const;
type Draft = VehicleInput & { reference: ReferenceStatus };

function Button({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={{ minHeight: 44, justifyContent: "center", opacity: disabled ? 0.45 : 1 }}>
    <Text style={{ color: colors.accent, fontWeight: "600" }}>{label}</Text>
  </Pressable>;
}

function roundLabel(round: PhysicalRound) {
  return round.department + " · " + new Date(round.started_at_utc).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" });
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const gate = useRef(false);
  const acceptedScan = useRef(false);

  useEffect(() => {
    if (!scanner) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") setScanner(false);
    });
    return () => subscription.remove();
  }, [scanner]);

  useEffect(() => {
    let active = true;
    if (round) void reconcilePhysicalRound(db, round, captures).then((result) => {
      if (active) setReview({ round, captures, result });
    }).catch(() => { if (active) setReview({ round, captures, result: null }); });
    return () => { active = false; };
  }, [db, round, captures]);

  const applyRound = useCallback(async (selected: PhysicalRound | null) => {
    const rows = selected ? await listPhysicalCaptures(db, selected.id) : [];
    setRound(selected);
    setCaptures(rows);
    setVin("");
    setDraft(null);
  }, [db]);

  useFocusEffect(useCallback(() => {
    let active = true;
    void Promise.all([latestVehicleReference(db), listPhysicalRounds(db)]).then(async ([latest, saved]) => {
      const selected = saved.find((item) => item.id === round?.id) ?? saved[0] ?? null;
      const rows = selected ? await listPhysicalCaptures(db, selected.id) : [];
      if (active) {
        setSource(latest);
        setRounds(saved);
        setRound(selected);
        setCaptures(rows);
      }
    }).catch(() => { if (active) setError("No se pudo cargar el inventario local."); });
    return () => { active = false; setScanner(false); };
  }, [db, round?.id]));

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

  const createRound = (sourceId: string | null, selectedDepartment: Department) => void run(async () => {
    const id = await startPhysicalRound(db, sourceId, selectedDepartment);
    const saved = await listPhysicalRounds(db);
    setRounds(saved);
    await applyRound(saved.find((item) => item.id === id) ?? null);
    setDepartment(null);
  });

  const startRound = (sourceId: string | null) => {
    if (!department || gate.current) return;
    if (sourceId) {
      createRound(sourceId, department);
      return;
    }
    Alert.alert("¿Estás seguro de empezar el inventario sin base de datos?",
      "Podrás capturar los vehículos y exportar el Excel. Esta jornada no tendrá conciliación.",
      [
        { text: "Cancelar", style: "cancel" },
        { text: "Empezar sin base", onPress: () => createRound(null, department) },
      ]);
  };

  const search = (raw: string) => void run(async () => {
    if (!round) return;
    const normalized = normalizeVin(raw);
    setVin(normalized);
    setDraft(null);
    if (!isValidVin(normalized)) throw new Error("Escribe o escanea un VIN completo de 17 caracteres.");
    if (captures.some((item) => item.vin === normalized)) throw new Error("Este VIN ya fue capturado en la jornada.");
    const found = round.source_id ? await lookupPhysicalVin(db, round.id, normalized) : null;
    setDraft({
      vin: normalized, model: found?.model ?? "", color: found?.color ?? "", plate: found?.plate ?? "", observation: "",
      reference: !round.source_id ? "NO_REFERENCE" : found?.conflicted ? "CONFLICT" : found ? "FOUND" : "UNLISTED",
    });
  });

  const openScanner = () => void run(async () => {
    const current = await getPermission();
    const permission = current.granted ? current : await requestPermission();
    if (!permission.granted) throw new Error("Activa el permiso de cámara o escribe el VIN.");
    acceptedScan.current = false;
    setScanner(true);
  });

  const save = () => void run(async () => {
    if (!round || !draft) return;
    await savePhysicalCapture(db, round.id, draft);
    setCaptures(await listPhysicalCaptures(db, round.id));
    setDraft(null);
    setVin("");
    setNotice("Unidad guardada.");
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

  return <Screen>
    <Heading title="Inventario físico" />
    {onDemo ? <Button label="Abrir pruebas de escáner" onPress={onDemo} disabled={busy} /> : null}
    <View style={card}>
      <Text style={{ color: colors.text, fontWeight: "700" }}>Nueva jornada</Text>
      <Text style={{ color: colors.muted }}>{source ? source.filename + " · " + source.vehicle_count + " VIN de referencia" : "Puedes empezar el conteo sin cargar un Excel."}</Text>
      {source && source.invalid_rows > 0 ? <Text style={{ color: colors.pending }}>{source.invalid_rows} filas omitidas por VIN incompleto o inválido.</Text> : null}
      <Button label={source ? "Actualizar base de vehículos" : "Seleccionar base de vehículos"} onPress={importBase} disabled={busy} />
      <Text style={{ color: colors.secondary }}>Departamento</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {departments.map((item) => <Pressable key={item} accessibilityRole="button"
          accessibilityState={{ selected: department === item }} disabled={busy} onPress={() => setDepartment(item)}
          style={{ borderWidth: 1, borderColor: department === item ? colors.accent : colors.border, borderRadius: 12, paddingHorizontal: 12, minHeight: 44, justifyContent: "center" }}>
          <Text style={{ color: department === item ? colors.accent : colors.text }}>{item}</Text>
        </Pressable>)}
      </View>
      <Button label="Iniciar jornada" onPress={() => startRound(source?.id ?? null)} disabled={busy || !department} />
      {source ? <Button label="Iniciar sin base de datos" onPress={() => startRound(null)} disabled={busy || !department} /> : null}
    </View>
    {rounds.length ? <Button label="Elegir jornada guardada" onPress={() => setRoundPicker(true)} disabled={busy} /> : null}
    {round ? <>
      <View style={card}>
        <Text style={{ color: colors.text, fontWeight: "700" }}>{roundLabel(round)}</Text>
        <Text style={{ color: colors.muted }}>{round.filename ?? referenceNotes.NO_REFERENCE} · {captures.length} unidades capturadas</Text>
        <Button label="Escanear VIN" onPress={openScanner} disabled={busy} />
        <TextInput accessibilityLabel="VIN" value={vin} onChangeText={(value) => { setVin(normalizeVin(value)); setDraft(null); }}
          placeholder="VIN completo" placeholderTextColor={colors.muted} maxLength={17} autoCapitalize="characters" autoCorrect={false} editable={!busy} style={input} />
        <Button label={round.source_id ? "Buscar VIN en la base" : "Capturar VIN"} onPress={() => search(vin)} disabled={busy || !vin} />
        {draft ? <>
          <Text style={{ color: draft.reference === "FOUND" ? colors.success : colors.pending }}>
            {draft.reference === "NO_REFERENCE" ? "Sin base de referencia. Captura lo que observes en el vehículo."
              : draft.reference === "UNLISTED" ? "Sin registro en la base. Captura lo que observes en el vehículo."
              : draft.reference === "CONFLICT" ? "Hay datos distintos en la base. Completa lo que observes en el vehículo."
                : "VIN encontrado. Confirma los datos del vehículo."}
          </Text>
          {editableFields.map(([key, label]) => <View key={key} style={{ gap: 4 }}>
            <Text style={{ color: colors.secondary }}>{label}</Text>
            <TextInput accessibilityLabel={label} value={draft[key]} editable={!busy} multiline={key === "observation"}
              maxLength={key === "observation" ? 500 : 120} style={input}
              onChangeText={(value) => setDraft((current) => current ? { ...current, [key]: value } : null)} />
          </View>)}
          <Button label="Confirmar unidad física" onPress={save} disabled={busy} />
        </> : null}
        {error ? <Text accessibilityRole="alert" style={{ color: colors.attention }}>{error}</Text> : null}
        {notice ? <Text accessibilityLiveRegion="polite" style={{ color: colors.success }}>{notice}</Text> : null}
      </View>
      <View style={card}>
        <Text style={{ color: colors.text, fontWeight: "700" }}>Conciliación por departamento</Text>
        {counts ? <>
          <Text style={{ color: colors.secondary }}>
            {counts.Coincide} coinciden · {counts.Faltante} faltantes · {counts.Sobrante} sobrantes · {counts.Discrepancia} discrepancias
          </Text>
          {reconciliation?.rows?.filter((item) => item.status !== "Coincide").slice(0, 5).map((item) =>
            <Text key={item.vin} style={{ color: colors.muted }}>{item.status} · {item.vin} · {item.observation}</Text>)}
          <Text style={{ color: colors.muted }}>El Excel incluye el detalle de la conciliación en otra hoja.</Text>
        </> : <Text style={{ color: colors.muted }}>
          {!round.source_id ? "Esta jornada no tiene base de referencia para conciliar."
            : currentReview && !reconciliation ? "No se pudo consultar la conciliación."
            : reconciliation ? "Falta un Departamento válido por VIN en la base. Puedes capturar y exportar las unidades observadas."
              : "Calculando conciliación…"}
        </Text>}
      </View>
      {captures.length > 0 || Boolean(reconciliation?.rows?.length) ? <View style={card}>
        <Button label="Compartir o enviar Excel" onPress={share} disabled={busy} />
        {captures.slice(-5).reverse().map((item) => <View key={item.vin} style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 8 }}>
          <Text style={{ color: colors.text }}>{item.vin}{item.model ? " · " + item.model : ""}</Text>
          {item.reference_status !== "FOUND" ? <Text style={{ color: colors.pending }}>{referenceNotes[item.reference_status]}</Text> : null}
        </View>)}
      </View> : null}
    </> : error ? <Text accessibilityRole="alert" style={{ color: colors.attention }}>{error}</Text> : null}
    {busy ? <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>Procesando…</Text> : null}
    <Modal visible={roundPicker} onRequestClose={() => setRoundPicker(false)} animationType="slide">
      <View style={{ flex: 1, paddingHorizontal: 20, paddingVertical: 36, backgroundColor: colors.background }}>
        <Heading title="Jornadas guardadas" />
        <ScrollView>{rounds.map((item) => <Button key={item.id} label={roundLabel(item)} onPress={() => {
          setRoundPicker(false);
          void run(() => applyRound(item));
        }} />)}</ScrollView>
        <Button label="Cerrar" onPress={() => setRoundPicker(false)} />
      </View>
    </Modal>
    <Modal visible={scanner} onRequestClose={() => setScanner(false)} animationType="slide">
      <View style={{ flex: 1, padding: 20, paddingTop: 36, gap: 14, backgroundColor: colors.background }}>
        <Heading title="Escanear VIN" />
        {scanner ? <CameraView facing="back" style={{ height: 380 }} barcodeScannerSettings={{ barcodeTypes: ["qr", "code39", "code128", "pdf417"] }}
          onMountError={() => { setScanner(false); setError("No se pudo abrir la cámara. Puedes escribir el VIN."); }}
          onBarcodeScanned={({ data }) => {
            if (acceptedScan.current) return;
            acceptedScan.current = true;
            setScanner(false);
            search(data);
          }} /> : null}
        <Button label="Cerrar escáner" onPress={() => setScanner(false)} />
      </View>
    </Modal>
  </Screen>;
}
