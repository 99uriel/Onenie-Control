import type { SQLiteDatabase } from "expo-sqlite";
import { invoicePaidSql, invoicesWithPaidMinorSql } from "./invoicePaymentRepository";
import { activeForAccountingSql, pendingInvoiceFilters } from "./invoicePendingFilters";

export type HomePeriodOption = {
  period: string;
  invoice_count: number;
};

export type HomePeriod = HomePeriodOption & {
  accounting_total: number;
  registered: number;
  pending_order: number;
  in_payment: number;
  paid: number;
  with_xml: number;
};

export function emptyHomePeriod(period: string): HomePeriod {
  return { period, invoice_count: 0, accounting_total: 0, registered: 0, pending_order: 0, in_payment: 0, paid: 0, with_xml: 0 };
}

export function listHomePeriods(db: SQLiteDatabase) {
  return db.getAllAsync<HomePeriodOption>(`
    SELECT management_period AS period, COUNT(*) AS invoice_count
    FROM invoices WHERE reversed_at_utc IS NULL
    GROUP BY management_period ORDER BY management_period DESC
  `);
}

export async function getHomePeriod(db: SQLiteDatabase, period: string) {
  const data = await db.getFirstAsync<Omit<HomePeriod, "period">>(`
    SELECT
      COUNT(*) AS invoice_count,
      COUNT(CASE WHEN ${activeForAccountingSql} THEN 1 END) AS accounting_total,
      COUNT(CASE WHEN ${activeForAccountingSql} AND t.has_accounting_entry = 1 THEN 1 END) AS registered,
      COUNT(CASE WHEN ${pendingInvoiceFilters.oc.sql} THEN 1 END) AS pending_order,
      COUNT(CASE WHEN ${pendingInvoiceFilters.pago.sql} THEN 1 END) AS in_payment,
      COUNT(CASE WHEN ${invoicePaidSql} THEN 1 END) AS paid,
      COUNT(CASE WHEN EXISTS (
        SELECT 1 FROM invoice_files f WHERE f.invoice_id = i.id AND f.file_kind = 'XML'
      ) THEN 1 END) AS with_xml
    FROM ${invoicesWithPaidMinorSql} i
    LEFT JOIN invoice_tracking t ON t.invoice_id = i.id
    WHERE i.reversed_at_utc IS NULL AND i.management_period = ?
  `, period);
  return data ? { period, ...data } : emptyHomePeriod(period);
}
