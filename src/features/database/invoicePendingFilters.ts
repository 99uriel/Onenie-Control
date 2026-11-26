import { payableInvoiceSql } from "./invoicePaymentRepository";

export const activeForAccountingSql = `i.returned_at_utc IS NULL AND i.cfdi_status <> 'CANCELLED'
  AND i.administrative_status NOT IN ('CANCELLED_BY_SUPPLIER', 'CANCELLED_VERIFIED')`;

export const pendingInvoiceFilters = {
  registro: {
    label: "Pendientes de registro",
    sql: `${activeForAccountingSql} AND COALESCE(t.has_accounting_entry, 0) = 0`,
  },
  oc: {
    label: "Pendientes de orden de compra",
    sql: `${payableInvoiceSql} AND COALESCE(t.purchase_order_status, 'PENDING') IN ('PENDING', 'MISSING')
      AND NOT EXISTS (SELECT 1 FROM responsibles cash WHERE cash.id = i.responsible_id AND cash.is_cash_handling = 1)`,
  },
  pago: {
    label: "En proceso de pago",
    sql: `${payableInvoiceSql} AND COALESCE(t.sent_to_payment, 0) = 1 AND COALESCE(p.paid_minor, 0) < i.total_minor`,
  },
} as const;

export type PendingInvoiceFilter = keyof typeof pendingInvoiceFilters;

export function pendingInvoiceFilter(value: string | undefined): PendingInvoiceFilter | undefined {
  return value === "registro" || value === "oc" || value === "pago" ? value : undefined;
}
