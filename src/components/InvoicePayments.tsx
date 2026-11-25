import { useEffect, useRef, useState } from "react";
import { Alert, Pressable, Text, TextInput, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import {
  getInvoicePayments, localPaymentDate, markInvoiceSentToPayment, recordInvoicePayment, reverseInvoicePayment,
} from "../features/database/invoicePaymentRepository";
import { parseMxnAmount } from "../features/purchase-orders/orderAmounts";
import { colors } from "../theme/tokens";
import { Heading } from "./Heading";

const card = { padding: 16, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 10 };
const input = { color: colors.text, borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 12 };
const emptyDraft = () => ({ date: localPaymentDate(), amount: "", method: "", reference: "", observations: "" });
const movementLabels: Record<string, string> = { PAYMENT: "Pago", REVERSAL: "Reversión", REFUND: "Reembolso", CORRECTION: "Corrección" };
const formatMoney = (minor: number, currency: string) => (minor / 100).toLocaleString("es-MX", {
  style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2,
});

function Action({ label, onPress, disabled }: { label: string; onPress: () => void; disabled: boolean }) {
  return <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled}
    style={{ minHeight: 44, justifyContent: "center", opacity: disabled ? 0.5 : 1 }}>
    <Text style={{ color: colors.accent }}>{label}</Text>
  </Pressable>;
}

export function InvoicePayments({ id, invoiceRefresh }: { id: string; invoiceRefresh: number }) {
  const db = useSQLiteContext();
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof getInvoicePayments>> | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [draft, setDraft] = useState(emptyDraft);
  const [form, setForm] = useState<{ kind: "payment" } | { kind: "reversal"; allocationId: string } | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState(false);
  const locked = useRef(false);

  useEffect(() => {
    let active = true;
    void getInvoicePayments(db, id).then((result) => {
      if (active) {
        setSnapshot(result);
        setLoadError(false);
      }
    }).catch(() => {
      if (active) setLoadError(true);
    });
    return () => { active = false; };
  }, [db, id, refresh, invoiceRefresh]);

  const run = async (operation: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      await operation();
      setForm(null);
      setRefresh((value) => value + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "No se pudo guardar el movimiento.");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };

  const overview = snapshot?.overview;
  const remaining = overview ? Math.max(0, overview.total_minor - overview.paid_minor) : 0;
  const canPay = Boolean(overview?.can_pay && remaining > 0);
  const reverseTarget = form?.kind === "reversal" ? snapshot?.history.find((item) => item.id === form.allocationId) : null;
  const closeForm = () => { setForm(null); setError(""); };

  return <View style={card}>
    <Heading title="Pagos" />
    {loadError ? <>
      <Text accessibilityRole="alert" style={{ color: colors.pending }}>No se pudieron leer los pagos locales.</Text>
      <Action label="Reintentar" disabled={busy} onPress={() => setRefresh((value) => value + 1)} />
    </> : overview ? <>
      <Text style={{ color: colors.text }}>Pagado: {formatMoney(overview.paid_minor, overview.currency)} {overview.currency}</Text>
      <Text style={{ color: colors.text }}>Saldo pendiente: {formatMoney(remaining, overview.currency)} {overview.currency}</Text>
      {overview.sent_to_payment ? <Text style={{ color: colors.secondary }}>
        {overview.payment_sent_date ? `Enviada a pago el ${overview.payment_sent_date}` : "Enviada a pago"}
      </Text> : null}
      {canPay && !form ? <>
        {!overview.sent_to_payment ? <Action label="Marcar como enviada a pago" disabled={busy} onPress={() =>
          Alert.alert("Marcar como enviada a pago", "Se actualizará el seguimiento local de esta factura.", [
            { text: "Cancelar", style: "cancel" },
            { text: "Marcar", onPress: () => void run(() => markInvoiceSentToPayment(db, id)) },
          ])} /> : null}
        <Action label="Registrar pago" disabled={busy} onPress={() => {
          setDraft(emptyDraft()); setError(""); setForm({ kind: "payment" });
        }} />
      </> : null}
      {form?.kind === "payment" ? <>
        {([
          ["date", "Fecha del pago (AAAA-MM-DD)", 10],
          ["amount", `Importe en ${overview.currency}`, 22],
          ["method", "Método (opcional)", 80],
          ["reference", "Referencia (opcional)", 120],
          ["observations", "Observaciones (opcional)", 500],
        ] as const).map(([key, label, limit]) => <View key={key} style={{ gap: 4 }}>
          <Text style={{ color: colors.secondary }}>{label}</Text>
          <TextInput accessibilityLabel={label} style={input} value={draft[key]} maxLength={limit}
            keyboardType={key === "amount" ? "decimal-pad" : "default"} editable={!busy}
            onChangeText={(value) => setDraft((previous) => ({ ...previous, [key]: value }))} />
        </View>)}
        <Action label={busy ? "Guardando…" : "Confirmar pago recibido"} disabled={busy || !canPay}
          onPress={() => void run(() => recordInvoicePayment(db, id, { ...draft, amountMinor: parseMxnAmount(draft.amount) }))} />
        <Action label="Cancelar captura" disabled={busy} onPress={closeForm} />
      </> : null}
      {reverseTarget ? <>
        <Text style={{ color: colors.text }}>
          Revertir {formatMoney(reverseTarget.amount_minor, reverseTarget.currency)} del {reverseTarget.payment_date ?? "pago seleccionado"}.
          El movimiento original quedará en el historial.
        </Text>
        <TextInput accessibilityLabel="Motivo de reversión" placeholder="Motivo de reversión"
          placeholderTextColor={colors.muted} style={input} value={reason} maxLength={500}
          onChangeText={setReason} editable={!busy} multiline />
        <Action label={busy ? "Guardando…" : "Confirmar reversión"} disabled={busy || !reason.trim()}
          onPress={() => void run(() => reverseInvoicePayment(db, id, reverseTarget.id, reason))} />
        <Action label="Cancelar reversión" disabled={busy} onPress={closeForm} />
      </> : null}
      {snapshot.history.length ? <Text style={{ color: colors.secondary, fontWeight: "600" }}>Historial de pagos</Text> : null}
      {snapshot.history.map((item) => <View key={item.id} style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 8, gap: 4 }}>
        <Text style={{ color: colors.text }}>
          {movementLabels[item.payment_kind] ?? item.payment_kind} · {formatMoney(item.amount_minor, item.currency)} {item.currency}
          {item.confirmed ? "" : " · Sin confirmar"}
        </Text>
        <Text style={{ color: colors.secondary }}>
          {[item.payment_date ?? "Sin fecha", item.method, item.bank_reference].filter(Boolean).join(" · ")}
        </Text>
        {item.observations ? <Text style={{ color: colors.secondary }}>{item.observations}</Text> : null}
        {item.can_reverse && !form ? <Action label="Revertir este pago" disabled={busy} onPress={() => {
          setReason(""); setError(""); setForm({ kind: "reversal", allocationId: item.id });
        }} /> : null}
      </View>)}
    </> : <Text style={{ color: colors.secondary }}>Consultando pagos locales…</Text>}
    {error ? <Text accessibilityRole="alert" style={{ color: colors.pending }}>{error}</Text> : null}
  </View>;
}
