import * as Crypto from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";
import { enqueue, recordEvent } from "./invoiceWorkflowRepository";

export const payableInvoiceSql = `i.reversed_at_utc IS NULL AND i.returned_at_utc IS NULL
  AND i.cfdi_status <> 'CANCELLED'
  AND i.administrative_status NOT IN ('CLOSED', 'CANCELLED_BY_SUPPLIER', 'CANCELLED_VERIFIED')`;
export const invoiceReadyForPaymentSql = `${payableInvoiceSql} AND i.administrative_status IN ('REGISTERED', 'IN_PROCESS')
  AND COALESCE(t.sent_to_payment, 0) = 0 AND i.paid_minor < i.total_minor`;
export const invoicePaidSql = "i.total_minor > 0 AND i.paid_minor >= i.total_minor";

export function paidMinorForInvoiceSql(invoiceId: "i.id" | "source.id") {
  return `COALESCE((
    SELECT SUM(a.amount_minor) FROM payment_allocations a JOIN payments p ON p.id = a.payment_id
    WHERE a.invoice_id = ${invoiceId} AND a.is_confirmed = 1 AND p.confirmation_status = 'CONFIRMED'
  ), 0)`;
}

export const invoicesWithPaidMinorSql = `(
  SELECT source.*, ${paidMinorForInvoiceSql("source.id")} AS paid_minor FROM invoices source
)`;

type PaymentOverview = {
  currency: string;
  total_minor: number;
  paid_minor: number;
  can_pay: number;
  payment_sent_date: string | null;
  sent_to_payment: number;
};

function getOverview(db: SQLiteDatabase, invoiceId: string) {
  return db.getFirstAsync<PaymentOverview>(
    `SELECT i.currency, i.total_minor, ${paidMinorForInvoiceSql("i.id")} AS paid_minor,
            (${payableInvoiceSql}) AS can_pay, t.payment_sent_date, COALESCE(t.sent_to_payment, 0) AS sent_to_payment
     FROM invoices i
     LEFT JOIN invoice_tracking t ON t.invoice_id = i.id
     WHERE i.id = ? AND i.reversed_at_utc IS NULL`, invoiceId,
  );
}

const paymentRowsSql = `SELECT a.id, a.payment_id, a.amount_minor, p.currency, p.payment_date, p.payment_kind,
  p.method, p.bank_reference, p.observations,
  CASE WHEN p.confirmation_status = 'CONFIRMED' AND a.is_confirmed = 1 THEN 1 ELSE 0 END AS confirmed,
  (a.amount_minor > 0 AND p.payment_kind = 'PAYMENT' AND p.confirmation_status = 'CONFIRMED'
   AND a.is_confirmed = 1 AND a.amount_minor = p.amount_minor
   AND NOT EXISTS (SELECT 1 FROM payment_allocations other WHERE other.payment_id = p.id AND other.id <> a.id)
   AND NOT EXISTS (SELECT 1 FROM payment_allocations linked WHERE linked.reverses_allocation_id = a.id)) AS can_reverse
  FROM payment_allocations a JOIN payments p ON p.id = a.payment_id WHERE a.invoice_id = ?`;

type PaymentRow = {
  id: string; payment_id: string; amount_minor: number; currency: string; payment_date: string | null;
  payment_kind: string; method: string | null; bank_reference: string | null;
  observations: string | null; confirmed: number; can_reverse: number;
};

export async function getInvoicePayments(db: SQLiteDatabase, invoiceId: string) {
  const overview = await getOverview(db, invoiceId);
  const history = overview ? await db.getAllAsync<PaymentRow>(
    `${paymentRowsSql} ORDER BY p.payment_date DESC, a.created_at_utc DESC, a.id`, invoiceId,
  ) : [];
  return { overview, history };
}

export function localPaymentDate() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function validateDate(value: string) {
  const date = value.trim();
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date || date > localPaymentDate() || date < "0001-01-01") {
    throw new Error("Escribe una fecha válida hasta hoy en formato AAAA-MM-DD.");
  }
  return date;
}

export async function markInvoiceSentToPayment(db: SQLiteDatabase, invoiceId: string) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    const invoice = await getOverview(tx, invoiceId);
    if (!invoice?.can_pay || invoice.paid_minor >= invoice.total_minor) throw new Error("La factura no tiene un saldo disponible para enviar a pago.");
    if (invoice.sent_to_payment) return;
    const now = new Date().toISOString();
    const date = localPaymentDate();
    await tx.runAsync(
      `INSERT INTO invoice_tracking (invoice_id, sent_to_payment, payment_sent_date, updated_at_utc)
       VALUES (?, 1, ?, ?) ON CONFLICT(invoice_id) DO UPDATE SET
       sent_to_payment = 1, payment_sent_date = excluded.payment_sent_date, updated_at_utc = excluded.updated_at_utc`,
      invoiceId, date, now,
    );
    await recordEvent(tx, invoiceId, "INVOICE_SENT_TO_PAYMENT", { invoiceId, date }, now);
  });
}

type PaymentDetails = { date: string; amountMinor: number; method?: string; reference?: string; observations?: string };

async function insertMovement(
  tx: SQLiteDatabase, invoiceId: string, currency: string, details: PaymentDetails, original?: PaymentRow,
) {
  const now = new Date().toISOString();
  const status = "CONFIRMED";
  const payment = {
    id: Crypto.randomUUID(), sync_id: Crypto.randomUUID(), payment_date: details.date,
    amount_minor: details.amountMinor, currency, payment_kind: original ? "REVERSAL" : "PAYMENT",
    confirmation_status: status, method: details.method?.trim() || null, bank_reference: details.reference?.trim() || null,
    observations: details.observations?.trim() || null, related_payment_id: original?.payment_id ?? null,
    created_at_utc: now, updated_at_utc: now, confirmed_at_utc: now,
  };
  const allocation = {
    id: Crypto.randomUUID(), sync_id: Crypto.randomUUID(), invoice_id: invoiceId, payment_id: payment.id,
    amount_minor: original ? -details.amountMinor : details.amountMinor, is_confirmed: 1,
    reverses_allocation_id: original?.id ?? null, created_at_utc: now, confirmed_at_utc: now,
  };
  await tx.runAsync(
    `INSERT INTO payments (id, sync_id, payment_date, amount_minor, currency, payment_kind, confirmation_status, method,
       bank_reference, observations, related_payment_id, created_at_utc, updated_at_utc, confirmed_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    payment.id, payment.sync_id, payment.payment_date, payment.amount_minor, payment.currency,
    payment.payment_kind, status, payment.method, payment.bank_reference, payment.observations,
    payment.related_payment_id, now, now, now,
  );
  await tx.runAsync(
    `INSERT INTO payment_allocations (id, sync_id, invoice_id, payment_id, amount_minor, is_confirmed,
        reverses_allocation_id, created_at_utc, confirmed_at_utc) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    allocation.id, allocation.sync_id, invoiceId, payment.id, allocation.amount_minor, 1,
    allocation.reverses_allocation_id, now, now,
  );
  await enqueue(tx, "payment", payment.id, payment, now);
  await enqueue(tx, "payment_allocation", allocation.id, allocation, now);
  await recordEvent(tx, invoiceId, original ? "PAYMENT_REVERSED" : "PAYMENT_RECORDED", {
    invoiceId, allocationId: allocation.id, amountMinor: allocation.amount_minor, currency,
    originalAllocationId: allocation.reverses_allocation_id, reason: original ? payment.observations : null,
  }, now, payment.id);
}

export async function recordInvoicePayment(db: SQLiteDatabase, invoiceId: string, details: PaymentDetails) {
  const date = validateDate(details.date);
  if (!Number.isSafeInteger(details.amountMinor) || details.amountMinor < 1) throw new Error("El importe debe ser mayor a cero.");
  if ((details.method?.trim().length ?? 0) > 80 || (details.reference?.trim().length ?? 0) > 120 ||
      (details.observations?.trim().length ?? 0) > 500) throw new Error("Revisa la longitud del método, la referencia y las observaciones.");
  await db.withExclusiveTransactionAsync(async (tx) => {
    const invoice = await getOverview(tx, invoiceId);
    if (!invoice?.can_pay) throw new Error("La factura no está disponible para registrar pagos.");
    if (details.amountMinor > invoice.total_minor - invoice.paid_minor) throw new Error("El importe supera el saldo pendiente.");
    await insertMovement(tx, invoiceId, invoice.currency, { ...details, date });
  });
}

export async function reverseInvoicePayment(db: SQLiteDatabase, invoiceId: string, allocationId: string, rawReason: string) {
  const reason = rawReason.trim();
  if (!reason || reason.length > 500) throw new Error("Escribe un motivo de reversión de hasta 500 caracteres.");
  await db.withExclusiveTransactionAsync(async (tx) => {
    const invoice = await getOverview(tx, invoiceId);
    const payment = await tx.getFirstAsync<PaymentRow>(`${paymentRowsSql} AND a.id = ?`, invoiceId, allocationId);
    if (!invoice || !payment?.can_reverse || payment.currency !== invoice.currency || payment.amount_minor > invoice.paid_minor) {
      throw new Error("El pago no está disponible para revertir.");
    }
    await insertMovement(tx, invoiceId, payment.currency, {
      date: localPaymentDate(), amountMinor: payment.amount_minor, observations: reason,
    }, payment);
  });
}
