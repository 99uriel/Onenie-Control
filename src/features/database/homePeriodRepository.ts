import type { SQLiteDatabase } from "expo-sqlite";
import { invoicePaidSql, invoiceReadyForPaymentSql } from "./invoicePaymentRepository";

export type HomePeriod = {
  period: string;
  invoice_count: number;
  accounting_total: number;
  registered: number;
  pending_payment: number;
  paid: number;
  with_xml: number;
};

export function emptyHomePeriod(period: string): HomePeriod {
  return { period, invoice_count: 0, accounting_total: 0, registered: 0, pending_payment: 0, paid: 0, with_xml: 0 };
}

const activeForAccountingSql = `i.returned_at_utc IS NULL AND i.cfdi_status <> 'CANCELLED'
  AND i.administrative_status NOT IN ('CANCELLED_BY_SUPPLIER', 'CANCELLED_VERIFIED')`;

export function listHomePeriods(db: SQLiteDatabase) {
  return db.getAllAsync<HomePeriod>(`
    SELECT i.management_period AS period,
      COUNT(*) AS invoice_count,
      COUNT(CASE WHEN ${activeForAccountingSql} THEN 1 END) AS accounting_total,
      COUNT(CASE WHEN ${activeForAccountingSql} AND t.has_accounting_entry = 1 THEN 1 END) AS registered,
      COUNT(CASE WHEN ${invoiceReadyForPaymentSql} THEN 1 END) AS pending_payment,
      COUNT(CASE WHEN ${invoicePaidSql} THEN 1 END) AS paid,
      COUNT(CASE WHEN EXISTS (
        SELECT 1 FROM invoice_files f WHERE f.invoice_id = i.id AND f.file_kind = 'XML'
      ) THEN 1 END) AS with_xml
    FROM invoices i
    LEFT JOIN invoice_tracking t ON t.invoice_id = i.id
    LEFT JOIN invoice_payment_summary p ON p.invoice_id = i.id
    WHERE i.reversed_at_utc IS NULL
    GROUP BY i.management_period
    ORDER BY i.management_period DESC
  `);
}
