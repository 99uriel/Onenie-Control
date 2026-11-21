import type { SQLiteDatabase } from "expo-sqlite";

const SCHEMA_VERSION = 1;

const INITIAL_SCHEMA = `
CREATE TABLE suppliers (
  id TEXT PRIMARY KEY NOT NULL,
  sync_id TEXT NOT NULL UNIQUE,
  rfc TEXT,
  rfc_normalized TEXT,
  name TEXT NOT NULL,
  name_normalized TEXT NOT NULL,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

CREATE UNIQUE INDEX suppliers_rfc_unique ON suppliers(rfc_normalized) WHERE rfc_normalized IS NOT NULL;

CREATE TABLE projects (
  id TEXT PRIMARY KEY NOT NULL,
  sync_id TEXT NOT NULL UNIQUE,
  code TEXT,
  name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

CREATE TABLE periods (
  period_key TEXT PRIMARY KEY NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
  closed_at_utc TEXT,
  created_at_utc TEXT NOT NULL
);

CREATE TABLE import_batches (
  id TEXT PRIMARY KEY NOT NULL,
  sync_id TEXT NOT NULL UNIQUE,
  source_type TEXT NOT NULL CHECK (source_type IN ('EXCEL', 'XML', 'PDF', 'MANUAL')),
  source_name TEXT,
  source_sha256 TEXT,
  started_at_utc TEXT NOT NULL,
  completed_at_utc TEXT,
  status TEXT NOT NULL CHECK (status IN ('IN_PROGRESS', 'COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED')),
  summary_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE invoices (
  id TEXT PRIMARY KEY NOT NULL,
  sync_id TEXT NOT NULL UNIQUE,
  uuid TEXT,
  supplier_id TEXT REFERENCES suppliers(id) ON DELETE RESTRICT,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  source_batch_id TEXT REFERENCES import_batches(id) ON DELETE SET NULL,
  issuer_rfc TEXT NOT NULL,
  issuer_name TEXT NOT NULL,
  issuer_name_normalized TEXT NOT NULL,
  series TEXT,
  folio TEXT,
  invoice_number TEXT,
  invoice_date TEXT NOT NULL,
  certification_date TEXT,
  reception_date TEXT,
  registration_date TEXT,
  issue_period TEXT NOT NULL,
  management_period TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'MXN',
  subtotal_minor INTEGER,
  tax_minor INTEGER,
  total_minor INTEGER NOT NULL CHECK (total_minor >= 0),
  cfdi_status TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (cfdi_status IN ('UNKNOWN', 'VIGENTE', 'CANCELLED')),
  administrative_status TEXT NOT NULL DEFAULT 'RECEIVED' CHECK (administrative_status IN ('RECEIVED', 'PENDING_REGISTRATION', 'REGISTERED', 'IN_PROCESS', 'CLOSED', 'CANCELLED_BY_SUPPLIER', 'CANCELLED_VERIFIED')),
  responsible_code TEXT NOT NULL DEFAULT 'por_clasificar' CHECK (responsible_code IN ('cuentas_por_pagar', 'refacciones', 'auxiliar_contable', 'contadora', 'por_clasificar', 'caja_chica')),
  responsible_source TEXT NOT NULL DEFAULT 'DEFAULT' CHECK (responsible_source IN ('DEFAULT', 'RULE', 'MANUAL')),
  cancellation_date TEXT,
  cancellation_detected_at_utc TEXT,
  cancellation_reason TEXT,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

CREATE UNIQUE INDEX invoices_uuid_unique ON invoices(uuid) WHERE uuid IS NOT NULL;
CREATE INDEX invoices_issuer_rfc_date_idx ON invoices(issuer_rfc, invoice_date);
CREATE INDEX invoices_date_idx ON invoices(invoice_date);
CREATE INDEX invoices_admin_status_date_idx ON invoices(administrative_status, invoice_date);
CREATE INDEX invoices_total_idx ON invoices(total_minor);
CREATE INDEX invoices_series_folio_idx ON invoices(series, folio);
CREATE INDEX invoices_management_period_idx ON invoices(management_period, administrative_status);

CREATE TABLE invoice_tracking (
  invoice_id TEXT PRIMARY KEY NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  has_accounting_entry INTEGER NOT NULL DEFAULT 0 CHECK (has_accounting_entry IN (0, 1)),
  accounting_entry_number TEXT,
  purchase_order_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (purchase_order_status IN ('PENDING', 'FOUND', 'MISSING', 'NOT_REQUIRED')),
  purchase_order_number TEXT,
  sent_to_payment INTEGER NOT NULL DEFAULT 0 CHECK (sent_to_payment IN (0, 1)),
  payment_sent_date TEXT,
  updated_at_utc TEXT NOT NULL
);

CREATE TABLE invoice_concepts (
  id TEXT PRIMARY KEY NOT NULL,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  line_number INTEGER NOT NULL,
  product_service_code TEXT,
  identification_number TEXT,
  quantity REAL,
  unit TEXT,
  description TEXT NOT NULL,
  description_normalized TEXT NOT NULL,
  unit_price_minor INTEGER,
  amount_minor INTEGER,
  tax_json TEXT NOT NULL DEFAULT '[]',
  UNIQUE(invoice_id, line_number)
);

CREATE INDEX invoice_concepts_invoice_idx ON invoice_concepts(invoice_id, line_number);

CREATE TABLE documents (
  id TEXT PRIMARY KEY NOT NULL,
  sync_id TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  extension TEXT,
  mime_type TEXT,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  sha256 TEXT,
  local_uri TEXT,
  remote_path TEXT,
  remote_item_id TEXT,
  remote_hash_algorithm TEXT,
  remote_hash TEXT,
  backup_status TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (backup_status IN ('PENDIENTE', 'SINCRONIZANDO', 'VERIFICADO', 'ERROR')),
  backup_error TEXT,
  added_at_utc TEXT NOT NULL,
  verified_at_utc TEXT
);

CREATE INDEX documents_sha256_idx ON documents(sha256);
CREATE INDEX documents_backup_status_idx ON documents(backup_status, added_at_utc);

CREATE TABLE invoice_files (
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE RESTRICT,
  file_kind TEXT NOT NULL CHECK (file_kind IN ('XML', 'PDF')),
  is_canonical INTEGER NOT NULL DEFAULT 1 CHECK (is_canonical IN (0, 1)),
  PRIMARY KEY(invoice_id, document_id, file_kind)
);

CREATE TABLE payments (
  id TEXT PRIMARY KEY NOT NULL,
  sync_id TEXT NOT NULL UNIQUE,
  payment_date TEXT,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'MXN',
  method TEXT,
  bank_reference TEXT,
  observations TEXT,
  payment_kind TEXT NOT NULL DEFAULT 'PAYMENT' CHECK (payment_kind IN ('PAYMENT', 'REVERSAL', 'REFUND', 'CORRECTION')),
  confirmation_status TEXT NOT NULL DEFAULT 'UNCONFIRMED' CHECK (confirmation_status IN ('UNCONFIRMED', 'CONFIRMED')),
  related_payment_id TEXT REFERENCES payments(id) ON DELETE RESTRICT,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL,
  confirmed_at_utc TEXT
);

CREATE TABLE payment_allocations (
  id TEXT PRIMARY KEY NOT NULL,
  sync_id TEXT NOT NULL UNIQUE,
  payment_id TEXT NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  amount_minor INTEGER NOT NULL CHECK (amount_minor <> 0),
  is_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (is_confirmed IN (0, 1)),
  reverses_allocation_id TEXT REFERENCES payment_allocations(id) ON DELETE RESTRICT,
  created_at_utc TEXT NOT NULL,
  confirmed_at_utc TEXT
);

CREATE INDEX payment_allocations_invoice_idx ON payment_allocations(invoice_id, is_confirmed);
CREATE INDEX payment_allocations_payment_idx ON payment_allocations(payment_id);

CREATE TABLE payment_evidence (
  id TEXT PRIMARY KEY NOT NULL,
  sync_id TEXT NOT NULL UNIQUE,
  payment_id TEXT NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE RESTRICT,
  evidence_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (evidence_status IN ('ACTIVE', 'INCORRECT', 'SUPERSEDED')),
  reason TEXT,
  replaces_evidence_id TEXT REFERENCES payment_evidence(id) ON DELETE RESTRICT,
  added_at_utc TEXT NOT NULL,
  UNIQUE(payment_id, document_id)
);

CREATE TABLE check_definitions (
  id TEXT PRIMARY KEY NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('INVOICE', 'CLOSING')),
  label TEXT NOT NULL,
  is_required INTEGER NOT NULL DEFAULT 1 CHECK (is_required IN (0, 1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  is_system INTEGER NOT NULL DEFAULT 0 CHECK (is_system IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at_utc TEXT NOT NULL,
  UNIQUE(scope, label)
);

CREATE TABLE invoice_checks (
  id TEXT PRIMARY KEY NOT NULL,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  definition_id TEXT NOT NULL REFERENCES check_definitions(id) ON DELETE RESTRICT,
  result TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (result IN ('PENDIENTE', 'COMPLETADO', 'NO_APLICA', 'OBSERVADO')),
  justification TEXT,
  evidence_document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  updated_at_utc TEXT NOT NULL,
  UNIQUE(invoice_id, definition_id)
);

CREATE TABLE invoice_relations (
  id TEXT PRIMARY KEY NOT NULL,
  sync_id TEXT NOT NULL UNIQUE,
  source_invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  related_invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  relationship_type TEXT NOT NULL,
  confirmation_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (confirmation_status IN ('PENDING', 'CONFIRMED', 'REJECTED')),
  reason TEXT,
  created_at_utc TEXT NOT NULL,
  UNIQUE(source_invoice_id, related_invoice_id, relationship_type),
  CHECK (source_invoice_id <> related_invoice_id)
);

CREATE TABLE classification_rules (
  id TEXT PRIMARY KEY NOT NULL,
  sync_id TEXT NOT NULL UNIQUE,
  issuer_rfc_normalized TEXT NOT NULL UNIQUE,
  responsible_code TEXT NOT NULL CHECK (responsible_code IN ('cuentas_por_pagar', 'refacciones', 'auxiliar_contable', 'contadora', 'caja_chica')),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

CREATE TABLE import_errors (
  id TEXT PRIMARY KEY NOT NULL,
  batch_id TEXT NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  source_row INTEGER,
  source_name TEXT,
  error_code TEXT NOT NULL,
  details TEXT NOT NULL,
  candidate_invoice_id TEXT REFERENCES invoices(id) ON DELETE SET NULL,
  created_at_utc TEXT NOT NULL,
  resolved_at_utc TEXT
);

CREATE TABLE invoice_events (
  id TEXT PRIMARY KEY NOT NULL,
  sync_id TEXT NOT NULL UNIQUE,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  invoice_id TEXT REFERENCES invoices(id) ON DELETE RESTRICT,
  payment_id TEXT REFERENCES payments(id) ON DELETE RESTRICT,
  period_key TEXT REFERENCES periods(period_key) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  actor_account TEXT,
  occurred_at_utc TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX invoice_events_invoice_time_idx ON invoice_events(invoice_id, occurred_at_utc);
CREATE INDEX invoice_events_payment_time_idx ON invoice_events(payment_id, occurred_at_utc);
CREATE INDEX invoice_events_entity_time_idx ON invoice_events(entity_type, entity_id, occurred_at_utc);

CREATE TABLE period_closures (
  period_key TEXT PRIMARY KEY NOT NULL REFERENCES periods(period_key) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'CLOSED')),
  closed_at_utc TEXT,
  snapshot_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE closing_checks (
  id TEXT PRIMARY KEY NOT NULL,
  period_key TEXT NOT NULL REFERENCES periods(period_key) ON DELETE RESTRICT,
  definition_id TEXT NOT NULL REFERENCES check_definitions(id) ON DELETE RESTRICT,
  is_completed INTEGER NOT NULL DEFAULT 0 CHECK (is_completed IN (0, 1)),
  completed_at_utc TEXT,
  UNIQUE(period_key, definition_id)
);

CREATE TABLE reminder_settings (
  setting_key TEXT PRIMARY KEY NOT NULL,
  value_json TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

CREATE TABLE sync_queue (
  id TEXT PRIMARY KEY NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (status IN ('PENDIENTE', 'SINCRONIZANDO', 'VERIFICADO', 'ERROR')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  retry_after_utc TEXT,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

CREATE INDEX sync_queue_status_created_idx ON sync_queue(status, created_at_utc);

CREATE TABLE backup_history (
  id TEXT PRIMARY KEY NOT NULL,
  operation TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('RUNNING', 'COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED')),
  files_transferred INTEGER NOT NULL DEFAULT 0,
  records_transferred INTEGER NOT NULL DEFAULT 0,
  error_summary TEXT,
  started_at_utc TEXT NOT NULL,
  finished_at_utc TEXT
);

CREATE TABLE backup_manifests (
  id TEXT PRIMARY KEY NOT NULL,
  period_key TEXT NOT NULL REFERENCES periods(period_key) ON DELETE RESTRICT,
  schema_version INTEGER NOT NULL,
  database_document_id TEXT REFERENCES documents(id) ON DELETE RESTRICT,
  manifest_sha256 TEXT,
  status TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (status IN ('PENDIENTE', 'SINCRONIZANDO', 'VERIFICADO', 'ERROR')),
  created_at_utc TEXT NOT NULL,
  verified_at_utc TEXT,
  UNIQUE(period_key, id)
);

CREATE TABLE backup_manifest_items (
  manifest_id TEXT NOT NULL REFERENCES backup_manifests(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE RESTRICT,
  expected_sha256 TEXT NOT NULL,
  expected_size_bytes INTEGER NOT NULL CHECK (expected_size_bytes >= 0),
  verification_status TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (verification_status IN ('PENDIENTE', 'SINCRONIZANDO', 'VERIFICADO', 'ERROR')),
  PRIMARY KEY(manifest_id, document_id)
);

CREATE VIEW invoice_payment_summary AS
SELECT
  i.id AS invoice_id,
  COALESCE(SUM(CASE WHEN p.confirmation_status = 'CONFIRMED' AND pa.is_confirmed = 1 THEN pa.amount_minor ELSE 0 END), 0) AS paid_minor
FROM invoices i
LEFT JOIN payment_allocations pa ON pa.invoice_id = i.id
LEFT JOIN payments p ON p.id = pa.payment_id
GROUP BY i.id;
`;

const INITIAL_CLOSING_CHECKS = [
  { id: "closing-netpay", label: "Hacer asiento para pago de terminales NETPAY", order: 10 },
  { id: "closing-gasoline", label: "Reclasificar pólizas de gasolina", order: 20 },
  { id: "closing-plant", label: "Reclasificar pólizas de pago planta", order: 30 },
  { id: "closing-bank-fees", label: "Registrar comisiones bancarias", order: 40 },
] as const;

export async function migrateDatabase(db: SQLiteDatabase): Promise<void> {
  await db.execAsync("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  const result = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
  const currentVersion = result?.user_version ?? 0;

  if (currentVersion > SCHEMA_VERSION) {
    throw new Error(`La base local usa un esquema más reciente (${currentVersion}) que esta app (${SCHEMA_VERSION}).`);
  }

  if (currentVersion < 1) {
    const now = new Date().toISOString();
    await db.withTransactionAsync(async () => {
      await db.execAsync(INITIAL_SCHEMA);
      for (const check of INITIAL_CLOSING_CHECKS) {
        await db.runAsync(
          "INSERT INTO check_definitions (id, scope, label, is_required, is_active, is_system, sort_order, created_at_utc) VALUES (?, 'CLOSING', ?, 1, 1, 1, ?, ?)",
          check.id,
          check.label,
          check.order,
          now,
        );
      }
      await db.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION};`);
    });
  }
}
