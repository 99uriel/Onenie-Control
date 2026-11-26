import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, Text, TextInput, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import { useLocalSearchParams } from "expo-router";
import { Screen } from "../../components/Screen";
import { Heading } from "../../components/Heading";
import { ClosingChecklistSkeleton, useDelayedLoading } from "../../components/LoadingSkeleton";
import { colors } from "../../theme/tokens";
import { periodLabel, validPeriodKey } from "../../features/database/periodLabels";
import {
  addClosingCheck,
  closeMonthlyPeriod,
  ensureClosingChecklist,
  getClosingPeriodState,
  getClosingChecklist,
  reopenMonthlyPeriod,
  setClosingCheckCompleted,
  type ClosingCheck,
} from "../../features/database/closingRepository";

const card = { padding: 16, borderRadius: 18, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: 12 } as const;

function periodAtOffset(offset: number) {
  const date = new Date();
  date.setDate(1);
  date.setMonth(date.getMonth() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function offsetForPeriod(period: string | undefined) {
  if (!period) return 0;
  const [year, month] = period.split("-").map(Number);
  const now = new Date();
  return (year - now.getFullYear()) * 12 + month - 1 - now.getMonth();
}

function localTimestamp(value: string | null) {
  if (!value) return "";
  return new Date(value).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" });
}

export default function Cierre() {
  const params = useLocalSearchParams<{ periodo?: string; pendientes?: string; acceso?: string }>();
  const period = validPeriodKey(params.periodo);
  return <ClosingScreen key={`${period ?? "actual"}:${params.acceso ?? ""}`}
    initialOffset={offsetForPeriod(period)} initiallyPending={params.pendientes === "1"} />;
}

function ClosingScreen({ initialOffset, initiallyPending }: { initialOffset: number; initiallyPending: boolean }) {
  const db = useSQLiteContext();
  const [monthOffset, setMonthOffset] = useState(initialOffset);
  const [pendingOnly, setPendingOnly] = useState(initiallyPending);
  const minimumOffset = Math.min(-36, initialOffset);
  const maximumOffset = Math.max(0, initialOffset);
  const periodKey = useMemo(() => periodAtOffset(monthOffset), [monthOffset]);
  const [checks, setChecks] = useState<ClosingCheck[]>([]);
  const [closed, setClosed] = useState(false);
  const [closedAtUtc, setClosedAtUtc] = useState<string | null>(null);
  const [lastReopenedAtUtc, setLastReopenedAtUtc] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<"close" | "reopen" | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [newCheck, setNewCheck] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const showLoadingSkeleton = useDelayedLoading(loading);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      try {
        await ensureClosingChecklist(db, periodKey);
        const [rows, periodState] = await Promise.all([
          getClosingChecklist(db, periodKey),
          getClosingPeriodState(db, periodKey),
        ]);
        if (mounted) {
          setChecks(rows);
          setClosed(periodState.status === "CLOSED");
          setClosedAtUtc(periodState.closed_at_utc);
          setLastReopenedAtUtc(periodState.latest_reopened_at_utc);
          setLoadError("");
        }
      } catch {
        if (mounted) setLoadError("No se pudo abrir el checklist local. Vuelve a entrar a esta pantalla.");
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, [db, periodKey, refreshKey]);

  const complete = checks.filter((check) => check.is_completed === 1).length;
  const allComplete = checks.length > 0 && complete === checks.length;
  const visibleChecks = pendingOnly ? checks.filter((check) => check.is_completed === 0) : checks;

  const changeMonth = (offset: number) => {
    setLoading(true);
    setLoadError("");
    setMonthOffset(offset);
  };

  const onToggle = useCallback(async (check: ClosingCheck) => {
    if (busy || closed) return;
    setBusy(true);
    try {
      await setClosingCheckCompleted(db, check, check.is_completed !== 1);
      setLoading(true);
      setRefreshKey((value) => value + 1);
    } catch (error) {
      Alert.alert("No se guardó el cambio", error instanceof Error ? error.message : "Intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }, [busy, closed, db]);

  const onAdd = useCallback(async () => {
    if (busy || closed) return;
    const label = newCheck.trim();
    if (!label) {
      Alert.alert("Falta el nombre", "Escribe el check que quieres agregar.");
      return;
    }
    setBusy(true);
    try {
      await addClosingCheck(db, periodKey, label);
      setNewCheck("");
      setLoading(true);
      setRefreshKey((value) => value + 1);
    } catch (error) {
      const message = error instanceof Error && error.message.includes("UNIQUE")
        ? "Ya existe un check con ese nombre."
        : error instanceof Error ? error.message : "Intenta de nuevo.";
      Alert.alert("No se agregó el check", message);
    } finally {
      setBusy(false);
    }
  }, [busy, closed, db, newCheck, periodKey]);

  const onClose = useCallback(() => {
    if (busy || closed || !allComplete) return;
    setConfirmation("close");
  }, [allComplete, busy, closed]);

  const confirmClose = useCallback(async () => {
    if (busy || closed || !allComplete) return;
    setBusy(true);
    try {
      await closeMonthlyPeriod(db, periodKey);
      setConfirmation(null);
      setLoading(true);
      setRefreshKey((value) => value + 1);
    } catch (error) {
      Alert.alert("No se cerró el mes", error instanceof Error ? error.message : "Intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }, [allComplete, busy, closed, db, periodKey]);

  const onReopen = useCallback(async () => {
    if (busy || !closed) return;
    setBusy(true);
    try {
      await reopenMonthlyPeriod(db, periodKey);
      setConfirmation(null);
      setLoading(true);
      setRefreshKey((value) => value + 1);
    } catch (error) {
      Alert.alert("No se reabrió el mes", error instanceof Error ? error.message : "Intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }, [busy, closed, db, periodKey]);

  return <Screen>
    <Heading title="Cierre"/>
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
      <View style={{ flexDirection: "row", alignItems: "center", height: 44, paddingHorizontal: 8, borderRadius: 22, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Mes anterior" disabled={busy || loading || monthOffset <= minimumOffset} onPress={() => changeMonth(monthOffset - 1)} style={{ width: 34, alignItems: "center" }}><Text style={{ color: monthOffset > minimumOffset ? colors.accent : colors.muted, fontSize: 22 }}>‹</Text></Pressable>
        <Text style={{ color: colors.text, fontSize: 13, minWidth: 112, textAlign: "center" }}>{periodLabel(periodKey)}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Mes siguiente" disabled={busy || loading || monthOffset >= maximumOffset} onPress={() => changeMonth(monthOffset + 1)} style={{ width: 34, alignItems: "center" }}><Text style={{ color: monthOffset < maximumOffset ? colors.accent : colors.muted, fontSize: 22 }}>›</Text></Pressable>
      </View>
      <View style={{ alignItems: "flex-end", gap: 4 }}><Text style={{ color: colors.muted, fontSize: 10.5, letterSpacing: 1 }}>{closed ? "MES CERRADO EL" : "PLAZO DE CIERRE"}</Text><Text style={{ color: closed ? colors.success : colors.pending, fontSize: 12 }}>{closed ? localTimestamp(closedAtUtc) : "Hasta el día 7 del siguiente"}</Text></View>
    </View>

    <View style={card}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}><Text style={{ color: colors.muted, fontSize: 11, letterSpacing: 1.5 }}>AVANCE DEL CIERRE</Text><Text style={{ color: colors.secondary }}><Text style={{ fontSize: 22, fontWeight: "700", color: colors.text }}>{complete}</Text> de {checks.length} checks</Text></View>
      <View style={{ height: 7, borderRadius: 4, backgroundColor: colors.border, overflow: "hidden" }}><View style={{ height: "100%", width: `${checks.length ? complete / checks.length * 100 : 0}%`, backgroundColor: colors.accent }}/></View>
      {loading && checks.length > 0 ? <ActivityIndicator color={colors.accent}/> : null}
      {loadError ? <Text accessibilityRole="alert" style={{ color: colors.pending, fontSize: 12 }}>{loadError}</Text> : null}
    </View>

    {loading && showLoadingSkeleton && checks.length === 0 ? <ClosingChecklistSkeleton /> : null}
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <Text style={{ flex: 1, color: colors.muted, fontSize: 11, letterSpacing: 1.5 }}>{pendingOnly ? "TAREAS PENDIENTES" : "TAREAS DEL CIERRE"}</Text>
        <Pressable accessibilityRole="button" onPress={() => setPendingOnly((value) => !value)} style={{ minHeight: 44, justifyContent: "center" }}>
          <Text style={{ color: colors.accent }}>{pendingOnly ? "Ver todas" : "Solo pendientes"}</Text>
        </Pressable>
      </View>
      {!loading && pendingOnly && !visibleChecks.length && !loadError ? <Text style={{ color: colors.secondary }}>No hay tareas pendientes para este mes.</Text> : null}
      {!loading ? visibleChecks.map((check, index) => {
        const checked = check.is_completed === 1;
        return <Pressable key={check.id} disabled={busy || closed || loading} onPress={() => void onToggle(check)} accessibilityRole="checkbox" accessibilityState={{ checked, disabled: busy || closed }} accessibilityLabel={check.label} style={{ minHeight: 58, flexDirection: "row", alignItems: "center", gap: 8, borderTopWidth: index === 0 ? 0 : 1, borderTopColor: colors.border, opacity: busy && !checked ? 0.65 : 1 }}>
          <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}><View style={{ width: 26, height: 26, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: checked ? colors.accent : "transparent", borderWidth: checked ? 0 : 2, borderColor: colors.checkbox }}>{checked && <Text style={{ color: colors.background, fontWeight: "700" }}>✓</Text>}</View></View>
          <View style={{ flex: 1, gap: 3 }}><Text style={{ fontSize: 13.5, fontWeight: "500", color: checked ? colors.muted : colors.text, textDecorationLine: checked ? "line-through" : "none" }}>{check.label}</Text><View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: checked ? colors.success : colors.pending }}/><Text style={{ fontSize: 12, color: colors.muted }}>{checked ? "Hecho" : "Pendiente"}</Text></View></View>
        </Pressable>;
      }) : null}
    </View>

    <View style={{ gap: 8 }}>
      <TextInput value={newCheck} onChangeText={setNewCheck} editable={!busy && !loading && !closed} maxLength={120} placeholder="Nuevo check mensual" placeholderTextColor={colors.muted} returnKeyType="done" onSubmitEditing={() => void onAdd()} style={{ minHeight: 46, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.border, color: closed ? colors.muted : colors.text, backgroundColor: colors.surface}}/>
      <Pressable accessibilityRole="button" disabled={busy || loading || closed || !newCheck.trim()} onPress={() => void onAdd()} style={{ height: 44, alignItems: "center", justifyContent: "center", borderRadius: 14, borderStyle: "dashed", borderWidth: 1, borderColor: colors.checkbox, opacity: busy || loading || closed || !newCheck.trim() ? 0.55 : 1 }}><Text style={{ color: colors.secondary }}>＋  Agregar check a este mes y los siguientes</Text></Pressable>
    </View>

    <Pressable accessibilityRole="button" disabled={(!closed && !allComplete) || loading || busy} onPress={() => closed ? setConfirmation("reopen") : void onClose()} style={{ minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: 14, backgroundColor: closed || allComplete ? colors.accent : colors.surfaceAlt, opacity: busy ? 0.7 : 1 }}><Text style={{ color: closed || allComplete ? colors.background : colors.muted, fontWeight: "600" }}>{closed ? "Reabrir mes" : "Marcar mes como cerrado"}</Text></Pressable>
    <Text style={{ fontSize: 12, color: colors.muted, textAlign: "center" }}>{closed ? "El cierre quedó guardado en el dispositivo." : allComplete ? "Todos los checks están completos." : `Completa los ${checks.length} checks para cerrar el mes.`}</Text>
    {lastReopenedAtUtc ? <Text style={{ fontSize: 12, color: colors.muted, textAlign: "center" }}>Última reapertura: {localTimestamp(lastReopenedAtUtc)}</Text> : null}
    <Text style={{ color: colors.muted, fontSize: 11, textAlign: "center" }}>Cambios guardados offline y en cola para respaldo.</Text>

    <Modal visible={confirmation === "close"} transparent animationType="fade" onRequestClose={() => setConfirmation(null)}>
      <View style={{ flex: 1, justifyContent: "center", padding: 24, backgroundColor: "rgba(0,0,0,0.64)" }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Cancelar cierre" onPress={() => setConfirmation(null)} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }} />
        <View style={{ padding: 22, borderRadius: 22, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: 12 }}>
          <Text style={{ color: colors.text, fontSize: 19, fontWeight: "700" }}>¿Estás seguro que quieres cerrar el mes?</Text>
          <Text style={{ color: colors.accent, fontSize: 14, fontWeight: "600" }}>{periodLabel(periodKey)}</Text>
          <Text style={{ color: colors.secondary, fontSize: 13, lineHeight: 19 }}>Se registrará el cierre con fecha y hora. Podrás reabrirlo desde Cierre.</Text>
          <View style={{ flexDirection: "row", gap: 10, marginTop: 6 }}>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => setConfirmation(null)} style={{ flex: 1, minHeight: 46, alignItems: "center", justifyContent: "center", borderRadius: 13, backgroundColor: colors.surfaceAlt }}><Text style={{ color: colors.text, fontWeight: "600" }}>Cancelar</Text></Pressable>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => void confirmClose()} style={{ flex: 1, minHeight: 46, alignItems: "center", justifyContent: "center", borderRadius: 13, backgroundColor: colors.accent, opacity: busy ? 0.6 : 1 }}><Text style={{ color: colors.background, fontWeight: "700" }}>Sí, cerrar mes</Text></Pressable>
          </View>
        </View>
      </View>
    </Modal>

    <Modal visible={confirmation === "reopen"} transparent animationType="fade" onRequestClose={() => setConfirmation(null)}>
      <View style={{ flex: 1, justifyContent: "center", padding: 24, backgroundColor: "rgba(0,0,0,0.64)" }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Cancelar reapertura" onPress={() => setConfirmation(null)} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }} />
        <View style={{ padding: 22, borderRadius: 22, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: 12 }}>
          <Text style={{ color: colors.text, fontSize: 19, fontWeight: "700" }}>¿Reabrir el mes?</Text>
          <Text style={{ color: colors.accent, fontSize: 14, fontWeight: "600" }}>{periodLabel(periodKey)}</Text>
          <Text style={{ color: colors.secondary, fontSize: 13, lineHeight: 19 }}>El mes volverá a estado abierto y la reapertura quedará registrada.</Text>
          <View style={{ flexDirection: "row", gap: 10, marginTop: 6 }}>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => setConfirmation(null)} style={{ flex: 1, minHeight: 46, alignItems: "center", justifyContent: "center", borderRadius: 13, backgroundColor: colors.surfaceAlt }}><Text style={{ color: colors.text, fontWeight: "600" }}>Cancelar</Text></Pressable>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => void onReopen()} style={{ flex: 1, minHeight: 46, alignItems: "center", justifyContent: "center", borderRadius: 13, backgroundColor: colors.accent, opacity: busy ? 0.6 : 1 }}><Text style={{ color: colors.background, fontWeight: "700" }}>Sí, reabrir mes</Text></Pressable>
          </View>
        </View>
      </View>
    </Modal>
  </Screen>;
}
