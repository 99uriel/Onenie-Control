import { useRef, useState } from "react";
import { Alert, Pressable, Text, TextInput, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import { colors } from "../theme/tokens";
import { Heading } from "./Heading";
import {
  compareOrderTotal, returnInvoice, savePurchaseOrder,
  type getPurchaseOrder,
} from "../features/database/invoiceWorkflowRepository";
import { parseMxnAmount } from "../features/purchase-orders/orderAmounts";
import { pickOrderPdf, storeOrderPdf } from "../features/purchase-orders/orderPdf";

type Order = NonNullable<Awaited<ReturnType<typeof getPurchaseOrder>>>;
const fields = { base: "Base", taxes: "Impuestos", withholdings: "Retenciones", total: "Total OC" } as const;
type AmountKey = keyof typeof fields;
const keys = Object.keys(fields) as AmountKey[];
const inputStyle = { color: colors.text, borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 12 };
const money = (value: number) => (value / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN" });

function Action({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={{ minHeight: 44, justifyContent: "center", opacity: disabled ? 0.5 : 1 }}>
    <Text style={{ color: colors.accent }}>{label}</Text>
  </Pressable>;
}

export function InvoiceWorkflow({ id, total, currency, returnedReason, canReturn, order, onSaved }: {
  id: string; total: number; currency: string; returnedReason: string | null;
  canReturn: boolean; order: Order | null; onSaved: () => void;
}) {
  const db = useSQLiteContext();
  const [reason, setReason] = useState("");
  const [returnVisible, setReturnVisible] = useState(false);
  const [draft, setDraft] = useState<Awaited<ReturnType<typeof pickOrderPdf>>>(null);
  const [values, setValues] = useState<Record<AmountKey, string>>({ base: "", taxes: "", withholdings: "", total: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);

  const run = async (operation: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try { await operation(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "No se pudo completar la operación."); }
    finally { locked.current = false; setBusy(false); }
  };

  const reviewOrder = () => void run(async () => {
    const pdf = await pickOrderPdf();
    if (!pdf) return;
    setValues({
      base: pdf.amounts.base === null ? "" : (pdf.amounts.base / 100).toFixed(2),
      taxes: pdf.amounts.taxes === null ? "" : (pdf.amounts.taxes / 100).toFixed(2),
      withholdings: pdf.amounts.withholdings === null ? "" : (pdf.amounts.withholdings / 100).toFixed(2),
      total: pdf.amounts.total === null ? "" : (pdf.amounts.total / 100).toFixed(2),
    });
    setDraft(pdf);
  });

  const saveOrder = () => {
    if (!draft || locked.current) return;
    try {
      const optional = (key: AmountKey) => values[key].trim() ? parseMxnAmount(values[key]) : null;
      const amounts = { base: optional("base"), taxes: optional("taxes"), withholdings: optional("withholdings"), total: parseMxnAmount(values.total) };
      const comparison = compareOrderTotal(total, amounts.total);
      const save = (confirmed: boolean) => void run(async () => {
        const { document, file } = await storeOrderPdf(draft.bytes, draft.name);
        try { await savePurchaseOrder(db, id, document, amounts, total, confirmed); }
        catch (reason) {
          try { file.delete(); } catch { /* Preserve the database error. */ }
          throw reason;
        }
        setDraft(null);
        onSaved();
      });
      if (comparison.requiresConfirmation) {
        Alert.alert("Confirmar diferencia de importes",
          `Factura ${money(total)} · OC ${money(amounts.total)} · Diferencia ${money(Math.abs(comparison.difference))} MXN`,
          [{ text: "Revisar", style: "cancel" }, { text: "Confirmar y guardar", onPress: () => save(true) }],
        );
      } else {
        save(false);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Revisa los importes.");
    }
  };

  return <View style={{ padding: 16, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 10 }}>
    <Heading title="Seguimiento de factura" />
    {returnedReason ? <Text selectable style={{ color: colors.text }}>Devuelta · {returnedReason}</Text> : null}
    {canReturn && !returnVisible ? <Action label="Devolver factura" disabled={busy} onPress={() => setReturnVisible(true)} /> : null}
    {canReturn && returnVisible ? <>
      <TextInput accessibilityLabel="Motivo de devolución" placeholder="Motivo de devolución" placeholderTextColor={colors.muted}
        style={inputStyle} value={reason} onChangeText={setReason} maxLength={500} multiline editable={!busy} />
      <Action label="Registrar devolución" disabled={busy || !reason.trim()} onPress={() => void run(async () => {
        await returnInvoice(db, id, reason);
        setReturnVisible(false);
        setReason("");
        onSaved();
      })} />
      <Action label="Cancelar devolución" disabled={busy} onPress={() => { setReturnVisible(false); setReason(""); setError(""); }} />
    </> : null}
    <Heading title="Orden de compra" />
    {order ? <>
      <Text selectable style={{ color: colors.text }}>{order.name}</Text>
      {keys.map((key) => <Text key={key} style={{ color: colors.text }}>{fields[key]} · {order[key] === null ? "Sin dato" : money(order[key])}</Text>)}
      <Text style={{ color: colors.text }}>Total CFDI al conciliar · {money(order.invoiceTotal)}</Text>
      <Text style={{ color: colors.text }}>Diferencia · {money(Math.abs(order.total - order.invoiceTotal))}{order.confirmed ? " · Confirmada" : ""}</Text>
    </> : draft ? <>
      <Text style={{ color: colors.text }}>{draft.name}</Text>
      <Text style={{ color: colors.muted }}>Verifica en el PDF los importes en MXN antes de guardar.</Text>
      <Text style={{ color: colors.text }}>Total CFDI · {money(total)}</Text>
      {keys.map((key) => <View key={key} style={{ gap: 4 }}>
        <Text style={{ color: colors.text }}>{fields[key]}</Text>
        <TextInput accessibilityLabel={fields[key]} keyboardType="decimal-pad" style={inputStyle}
          value={values[key]} editable={!busy} onChangeText={(value) => setValues((previous) => ({ ...previous, [key]: value }))} />
      </View>)}
      <Action label="Guardar OC" disabled={busy} onPress={saveOrder} />
      <Action label="Descartar selección" disabled={busy} onPress={() => { setDraft(null); setError(""); }} />
    </> : currency === "MXN" ?
      <Action label="Seleccionar PDF digital de la OC" disabled={busy} onPress={reviewOrder} /> :
      <Text style={{ color: colors.muted }}>La conciliación de la OC requiere una factura en MXN.</Text>}
    {busy ? <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>Procesando…</Text> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: colors.pending }}>{error}</Text> : null}
  </View>;
}
