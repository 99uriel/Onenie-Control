import * as Crypto from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import type { DocumentPickerAsset } from "expo-document-picker";
import type { SQLiteDatabase } from "expo-sqlite";
import { CfdiImportError, parseCfdiXml, type ParsedCfdi } from "./cfdiParser";
import { addImportResult } from "./importReviewRepository";

const MAX_XML_SIZE_BYTES = 15 * 1024 * 1024;
const LOCAL_XML_RETENTION_MONTHS = 2;

type PreparedItem = { asset: DocumentPickerAsset; parsed: ParsedCfdi; sha256: string; sizeBytes: number; localUri: string; existingInvoiceId?: string };

type BatchError = { asset: DocumentPickerAsset; code: string; details: string; candidateInvoiceId?: string };
export type XmlImportSummary = { batchId: string; selected: number; imported: number; duplicates: number; rejected: number };

function uuid() {
  return Crypto.randomUUID();
}

function bytesToHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function normalizedName(value: string) {
  return value.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").toUpperCase();
}

function periodKeyForDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function allowedLocalPeriods(now = new Date()) {
  return new Set(Array.from({ length: LOCAL_XML_RETENTION_MONTHS }, (_, offset) =>
    periodKeyForDate(new Date(now.getFullYear(), now.getMonth() + offset, 1)),
  ));
}

async function sha256Hex(bytes: Uint8Array) {
  const stableBytes = new Uint8Array(bytes.byteLength);
  stableBytes.set(bytes);
  const digest = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, stableBytes);
  return bytesToHex(new Uint8Array(digest));
}

function queueOperation(
  db: SQLiteDatabase,
  now: string,
  idempotencyKey: string,
  entityType: string,
  entityId: string,
  payload: unknown,
) {
  return db.runAsync(
    `INSERT INTO sync_queue (id, idempotency_key, entity_type, entity_id, operation, payload_json, status, created_at_utc, updated_at_utc)
     VALUES (?, ?, ?, ?, 'UPSERT', ?, 'PENDIENTE', ?, ?)`,
    uuid(), idempotencyKey, entityType, entityId, JSON.stringify(payload), now, now,
  );
}

async function recordImportError(db: SQLiteDatabase, batchId: string, item: BatchError, now: string) {
  const errorId = uuid();
  const payload = { id: errorId, batchId, sourceName: item.asset.name, code: item.code, details: item.details };
  await db.runAsync(
    `INSERT INTO import_errors (id, batch_id, source_name, error_code, details, candidate_invoice_id, created_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    errorId, batchId, item.asset.name.slice(0, 255), item.code, item.details, item.candidateInvoiceId ?? null, now,
  );
  await queueOperation(db, now, `import_error:${errorId}`, "import_error", errorId, payload);
}

async function insertInvoiceAndRelations(
  db: SQLiteDatabase,
  batchId: string,
  item: PreparedItem,
  now: string,
) {
  const invoiceId = uuid();
  const invoiceSyncId = uuid();
  const supplierId = uuid();
  const supplierSyncId = uuid();
  const rfcNormalized = item.parsed.issuerRfc.toUpperCase();
  const supplierNameNormalized = normalizedName(item.parsed.issuerName);
  const existingSupplier = await db.getFirstAsync<{ id: string }>("SELECT id FROM suppliers WHERE rfc_normalized = ?", rfcNormalized);

  await db.runAsync(
    `INSERT OR IGNORE INTO suppliers (id, sync_id, rfc, rfc_normalized, name, name_normalized, created_at_utc, updated_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    supplierId, supplierSyncId, item.parsed.issuerRfc, rfcNormalized, item.parsed.issuerName, supplierNameNormalized, now, now,
  );
  const supplier = await db.getFirstAsync<{ id: string }>("SELECT id FROM suppliers WHERE rfc_normalized = ?", rfcNormalized);
  if (!supplier) throw new Error("No se pudo crear o recuperar el proveedor del CFDI.");
  const classification = await db.getFirstAsync<{ responsible_id: string }>(
    "SELECT responsible_id FROM classification_rules WHERE issuer_rfc_normalized = ? AND is_active = 1",
    rfcNormalized,
  );
  const cashResponsible = await db.getFirstAsync<{ id: string }>("SELECT id FROM responsibles WHERE is_cash_handling = 1 AND is_active = 1");
  if (item.parsed.paymentForm === "01" && !cashResponsible) throw new Error("Falta configurar el responsable Caja chica.");

  const documentId = uuid();
  const documentSyncId = uuid();
  const invoice = {
    id: invoiceId,
    sync_id: invoiceSyncId,
    uuid: item.parsed.uuid,
    supplier_id: supplier.id,
    source_batch_id: batchId,
    issuer_rfc: item.parsed.issuerRfc,
    issuer_name: item.parsed.issuerName,
    issuer_name_normalized: supplierNameNormalized,
    series: item.parsed.series,
    folio: item.parsed.folio,
    invoice_number: [item.parsed.series, item.parsed.folio].filter(Boolean).join("-") || null,
    invoice_date: item.parsed.invoiceDate,
    certification_date: item.parsed.certificationDate,
    issue_period: item.parsed.issuePeriod,
    management_period: item.parsed.issuePeriod,
    currency: item.parsed.currency,
    subtotal_minor: item.parsed.subtotalMinor,
    tax_minor: item.parsed.taxMinor,
    total_minor: item.parsed.totalMinor,
    cfdi_status: "UNKNOWN",
    administrative_status: "RECEIVED",
    responsible_id: item.parsed.paymentForm === "01" ? cashResponsible?.id ?? null : classification?.responsible_id ?? null,
    responsible_source: item.parsed.paymentForm === "01" || classification ? "RULE" : "DEFAULT",
    created_at_utc: now,
    updated_at_utc: now,
  };
  await db.runAsync(
    `INSERT INTO invoices (
      id, sync_id, uuid, supplier_id, source_batch_id, issuer_rfc, issuer_name, issuer_name_normalized,
      series, folio, invoice_number, invoice_date, certification_date, issue_period, management_period,
      currency, subtotal_minor, tax_minor, total_minor, cfdi_status, administrative_status,
      responsible_id, responsible_source, created_at_utc, updated_at_utc
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    invoice.id, invoice.sync_id, invoice.uuid, invoice.supplier_id, invoice.source_batch_id, invoice.issuer_rfc,
    invoice.issuer_name, invoice.issuer_name_normalized, invoice.series, invoice.folio, invoice.invoice_number,
    invoice.invoice_date, invoice.certification_date, invoice.issue_period, invoice.management_period,
    invoice.currency, invoice.subtotal_minor, invoice.tax_minor, invoice.total_minor, invoice.cfdi_status,
    invoice.administrative_status, invoice.responsible_id, invoice.responsible_source, invoice.created_at_utc,
    invoice.updated_at_utc,
  );
  await db.runAsync("INSERT INTO invoice_tracking (invoice_id, updated_at_utc) VALUES (?, ?)", invoiceId, now);
  await db.runAsync(
    `INSERT INTO documents (id, sync_id, original_name, extension, mime_type, size_bytes, sha256, local_uri, backup_status, added_at_utc)
     VALUES (?, ?, ?, '.xml', 'application/xml', ?, ?, ?, 'PENDIENTE', ?)`,
    documentId, documentSyncId, item.asset.name.slice(0, 255), item.sizeBytes, item.sha256, item.localUri, now,
  );
  await db.runAsync("INSERT INTO invoice_files (invoice_id, document_id, file_kind, is_canonical) VALUES (?, ?, 'XML', 1)", invoiceId, documentId);

  const conceptRows = item.parsed.concepts.map((concept, index) => ({
    id: uuid(), invoice_id: invoiceId, line_number: index + 1, product_service_code: concept.productServiceCode,
    identification_number: concept.identificationNumber, quantity: concept.quantity, unit: concept.unit,
    description: concept.description, description_normalized: normalizedName(concept.description),
    unit_price_minor: concept.unitPriceMinor, amount_minor: concept.amountMinor,
  }));
  for (const concept of conceptRows) {
    await db.runAsync(
      `INSERT INTO invoice_concepts (
        id, invoice_id, line_number, product_service_code, identification_number, quantity, unit,
        description, description_normalized, unit_price_minor, amount_minor, tax_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]')`,
      concept.id, concept.invoice_id, concept.line_number, concept.product_service_code, concept.identification_number,
      concept.quantity, concept.unit, concept.description, concept.description_normalized, concept.unit_price_minor,
      concept.amount_minor,
    );
  }

  const eventId = uuid();
  const eventSyncId = uuid();
  const event = {
    id: eventId,
    sync_id: eventSyncId,
    entity_type: "invoice",
    entity_id: invoiceId,
    invoice_id: invoiceId,
    event_type: "INVOICE_IMPORTED_FROM_CFDI_XML",
    occurred_at_utc: now,
    payload_json: JSON.stringify({ invoiceId, uuid: item.parsed.uuid, sourceBatchId: batchId, documentId, sha256: item.sha256 }),
  };
  await db.runAsync(
    `INSERT INTO invoice_events (id, sync_id, entity_type, entity_id, invoice_id, event_type, occurred_at_utc, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    event.id, event.sync_id, event.entity_type, event.entity_id, event.invoice_id, event.event_type, event.occurred_at_utc, event.payload_json,
  );

  if (!existingSupplier) await queueOperation(db, now, `supplier:${supplier.id}`, "supplier", supplier.id, { id: supplier.id, rfc: rfcNormalized, name: item.parsed.issuerName });
  await queueOperation(db, now, `document:${documentId}`, "document", documentId, {
    id: documentId, originalName: item.asset.name, sizeBytes: item.sizeBytes, sha256: item.sha256, fileKind: "XML",
  });
  await queueOperation(db, now, `invoice:${invoiceId}`, "invoice", invoiceId, invoice);
  for (const concept of conceptRows) await queueOperation(db, now, `invoice_concept:${concept.id}`, "invoice_concept", concept.id, concept);
  await queueOperation(db, now, `invoice_file:${invoiceId}:${documentId}`, "invoice_file", `${invoiceId}:${documentId}`, { invoiceId, documentId, fileKind: "XML", isCanonical: true });
  await queueOperation(db, now, `event:${eventId}`, "invoice_event", eventId, event);

  return { invoiceId, documentId, syncId: invoiceSyncId };
}

async function attachXmlToExcelInvoice(db: SQLiteDatabase, batchId: string, item: PreparedItem, now: string) {
  if (!item.existingInvoiceId) throw new Error("Falta el identificador de la factura para vincular el XML.");
  const existing = await db.getFirstAsync<{
    id: string; cfdi_status: string; cancellation_date: string | null; responsible_id: string | null; responsible_source: string;
  }>("SELECT id, cfdi_status, cancellation_date, responsible_id, responsible_source FROM invoices WHERE id = ?", item.existingInvoiceId);
  if (!existing) throw new Error("La factura de Excel ya no existe en SQLite.");
  const rfcNormalized = item.parsed.issuerRfc.toUpperCase();
  const existingSupplier = await db.getFirstAsync<{ id: string }>("SELECT id FROM suppliers WHERE rfc_normalized = ?", rfcNormalized);
  const supplierId = existingSupplier?.id ?? uuid();
  if (!existingSupplier) {
    await db.runAsync(
      `INSERT INTO suppliers (id, sync_id, rfc, rfc_normalized, name, name_normalized, created_at_utc, updated_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      supplierId, uuid(), item.parsed.issuerRfc, rfcNormalized, item.parsed.issuerName, normalizedName(item.parsed.issuerName), now, now,
    );
  }
  const classification = await db.getFirstAsync<{ responsible_id: string }>(
    "SELECT responsible_id FROM classification_rules WHERE issuer_rfc_normalized = ? AND is_active = 1", rfcNormalized,
  );
  const cashResponsible = await db.getFirstAsync<{ id: string }>("SELECT id FROM responsibles WHERE is_cash_handling = 1 AND is_active = 1");
  if (item.parsed.paymentForm === "01" && !cashResponsible) throw new Error("Falta configurar el responsable Caja chica.");
  const responsibleId = item.parsed.paymentForm === "01"
    ? cashResponsible?.id ?? null
    : existing.responsible_source === "MANUAL" ? existing.responsible_id : classification?.responsible_id ?? existing.responsible_id;
  const responsibleSource = item.parsed.paymentForm === "01" || (existing.responsible_source !== "MANUAL" && classification) ? "RULE" : existing.responsible_source;

  const documentId = uuid();
  const documentSyncId = uuid();
  await db.runAsync(
    `INSERT INTO documents (id, sync_id, original_name, extension, mime_type, size_bytes, sha256, local_uri, backup_status, added_at_utc)
     VALUES (?, ?, ?, '.xml', 'application/xml', ?, ?, ?, 'PENDIENTE', ?)`,
    documentId, documentSyncId, item.asset.name.slice(0, 255), item.sizeBytes, item.sha256, item.localUri, now,
  );
  await db.runAsync(
    `UPDATE invoices SET supplier_id = ?, source_batch_id = ?, issuer_rfc = ?, issuer_name = ?, issuer_name_normalized = ?,
       series = ?, folio = ?, invoice_number = ?, invoice_date = ?, certification_date = ?, issue_period = ?, management_period = ?,
       currency = ?, subtotal_minor = ?, tax_minor = ?, total_minor = ?, cfdi_status = ?, responsible_id = ?, responsible_source = ?,
       updated_at_utc = ? WHERE id = ?`,
    supplierId, batchId, item.parsed.issuerRfc, item.parsed.issuerName, normalizedName(item.parsed.issuerName), item.parsed.series,
    item.parsed.folio, [item.parsed.series, item.parsed.folio].filter(Boolean).join("-") || null,
    item.parsed.invoiceDate, item.parsed.certificationDate, item.parsed.issuePeriod, item.parsed.issuePeriod, item.parsed.currency,
    item.parsed.subtotalMinor, item.parsed.taxMinor, item.parsed.totalMinor,
    existing.cfdi_status === "CANCELLED" ? "CANCELLED" : "UNKNOWN", responsibleId, responsibleSource, now, existing.id,
  );
  await db.runAsync("INSERT INTO invoice_files (invoice_id, document_id, file_kind, is_canonical) VALUES (?, ?, 'XML', 1)", existing.id, documentId);
  const existingConcepts = await db.getFirstAsync<{ count: number }>("SELECT COUNT(*) AS count FROM invoice_concepts WHERE invoice_id = ?", existing.id);
  if (!existingConcepts?.count) {
    for (const [index, concept] of item.parsed.concepts.entries()) {
      const conceptId = uuid();
      const conceptData = {
        id: conceptId, invoice_id: existing.id, line_number: index + 1,
        product_service_code: concept.productServiceCode, identification_number: concept.identificationNumber,
        quantity: concept.quantity, unit: concept.unit, description: concept.description,
        description_normalized: normalizedName(concept.description), unit_price_minor: concept.unitPriceMinor,
        amount_minor: concept.amountMinor, tax_json: "[]",
      };
      await db.runAsync(
        `INSERT INTO invoice_concepts (id, invoice_id, line_number, product_service_code, identification_number, quantity, unit, description, description_normalized, unit_price_minor, amount_minor, tax_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]')`,
        conceptData.id, conceptData.invoice_id, conceptData.line_number, conceptData.product_service_code,
        conceptData.identification_number, conceptData.quantity, conceptData.unit, conceptData.description,
        conceptData.description_normalized, conceptData.unit_price_minor, conceptData.amount_minor,
      );
      await queueOperation(db, now, `invoice_concept:${conceptId}`, "invoice_concept", conceptId, conceptData);
    }
  }
  const updatedInvoice = await db.getFirstAsync<Record<string, unknown>>("SELECT * FROM invoices WHERE id = ?", existing.id);
  const eventId = uuid();
  const event = {
    id: eventId, sync_id: uuid(), entity_type: "invoice", entity_id: existing.id, invoice_id: existing.id,
    event_type: "XML_ATTACHED_TO_EXCEL_INVOICE", occurred_at_utc: now,
    payload_json: JSON.stringify({ invoiceId: existing.id, uuid: item.parsed.uuid, sourceBatchId: batchId, documentId, sha256: item.sha256, paymentForm: item.parsed.paymentForm }),
  };
  await db.runAsync(
    `INSERT INTO invoice_events (id, sync_id, entity_type, entity_id, invoice_id, event_type, occurred_at_utc, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    event.id, event.sync_id, event.entity_type, event.entity_id, event.invoice_id, event.event_type, event.occurred_at_utc, event.payload_json,
  );
  if (!existingSupplier) await queueOperation(db, now, `supplier:${supplierId}`, "supplier", supplierId, { id: supplierId, rfc: rfcNormalized, name: item.parsed.issuerName });
  await queueOperation(db, now, `document:${documentId}`, "document", documentId, {
    id: documentId, originalName: item.asset.name, sizeBytes: item.sizeBytes, sha256: item.sha256, fileKind: "XML",
  });
  await queueOperation(db, now, `invoice:${existing.id}:xml:${documentId}`, "invoice", existing.id, updatedInvoice ?? { id: existing.id, uuid: item.parsed.uuid, sourceBatchId: batchId });
  await queueOperation(db, now, `invoice_file:${existing.id}:${documentId}`, "invoice_file", `${existing.id}:${documentId}`, { invoiceId: existing.id, documentId, fileKind: "XML", isCanonical: true });
  await queueOperation(db, now, `event:${eventId}`, "invoice_event", eventId, event);
}

export async function importCfdiXmlFiles(db: SQLiteDatabase, assets: DocumentPickerAsset[]): Promise<XmlImportSummary> {
  const batchId = uuid();
  const now = new Date().toISOString();
  const allowedPeriods = allowedLocalPeriods();
  const prepared: PreparedItem[] = [];
  const errors: BatchError[] = [];
  const copiedFiles: File[] = [];
  const duplicates: { sourceName: string; uuid: string }[] = [];
  const recordDuplicate = (item: PreparedItem) => {
    duplicates.push({ sourceName: item.asset.name, uuid: item.parsed.uuid });
  };

  for (const asset of assets) {
    try {
      if (!/\.xml$/i.test(asset.name)) throw new CfdiImportError("EXTENSION_NO_ADMITIDA", "El archivo seleccionado no tiene extensión XML.");
      const source = new File(asset.uri);
      const sizeBytes = source.size ?? asset.size ?? 0;
      if (!sizeBytes) throw new CfdiImportError("ARCHIVO_VACIO", "El archivo está vacío o no se pudo leer.");
      if (sizeBytes > MAX_XML_SIZE_BYTES) throw new CfdiImportError("ARCHIVO_DEMASIADO_GRANDE", "El XML supera el límite local de 15 MB.");
      const [bytes, xml] = await Promise.all([source.bytes(), source.text()]);
      if (bytes.byteLength !== sizeBytes) throw new CfdiImportError("LECTURA_INCOMPLETA", "El tamaño leído no coincide con el tamaño del archivo.");
      const parsed = parseCfdiXml(xml);
      if (!allowedPeriods.has(parsed.issuePeriod)) {
        throw new CfdiImportError("FUERA_DE_RETENCION_LOCAL", "El XML corresponde a un mes histórico. La importación local conserva archivos solo del mes actual y el siguiente.");
      }
      const sha256 = await sha256Hex(bytes);
      prepared.push({ asset, parsed, sha256, sizeBytes, localUri: "" });
    } catch (error) {
      const known = error instanceof CfdiImportError ? error : null;
      errors.push({ asset, code: known?.code ?? "NO_SE_PUDO_LEER", details: known?.message ?? "No se pudo leer el archivo seleccionado." });
    }
  }

  const seenUuids = new Map<string, string>();
  const seenHashes = new Set<string>();
  const candidates: PreparedItem[] = [];
  for (const item of prepared) {
    const previousHash = seenUuids.get(item.parsed.uuid);
    if (previousHash) {
      if (previousHash === item.sha256) recordDuplicate(item);
      else errors.push({ asset: item.asset, code: "UUID_DUPLICADO_CON_CONTENIDO_DISTINTO", details: "El UUID ya aparece en este grupo con otro contenido; no se modificó ningún registro." });
      continue;
    }
    seenUuids.set(item.parsed.uuid, item.sha256);
    if (seenHashes.has(item.sha256)) { recordDuplicate(item); continue; }
    seenHashes.add(item.sha256);
    const existingInvoice = await db.getFirstAsync<{ id: string; uuid: string }>("SELECT id, uuid FROM invoices WHERE uuid = ? AND reversed_at_utc IS NULL", item.parsed.uuid);
    if (existingInvoice) {
      const existingDoc = await db.getFirstAsync<{ id: string; sha256: string | null }>(
        `SELECT d.id, d.sha256 FROM documents d JOIN invoice_files f ON f.document_id = d.id WHERE f.invoice_id = ? AND f.file_kind = 'XML' LIMIT 1`,
        existingInvoice.id,
      );
      if (existingDoc?.sha256 === item.sha256) recordDuplicate(item);
      else if (existingDoc) errors.push({ asset: item.asset, code: "UUID_YA_REGISTRADO", details: "El UUID ya tiene un XML distinto; se requiere revisión manual.", candidateInvoiceId: existingInvoice.id });
      else candidates.push({ ...item, existingInvoiceId: existingInvoice.id });
      continue;
    }
    const existingDocument = await db.getFirstAsync<{ id: string }>("SELECT d.id FROM documents d JOIN invoice_files f ON f.document_id = d.id JOIN invoices i ON i.id = f.invoice_id WHERE d.sha256 = ? AND i.reversed_at_utc IS NULL", item.sha256);
    if (existingDocument) { recordDuplicate(item); continue; }
    candidates.push(item);
  }

  if (candidates.length) {
    try {
      const storage = new Directory(Paths.document, "Onenie", "CFDI");
      storage.create({ idempotent: true, intermediates: true });
      for (const item of candidates) {
        const destination = new File(storage, `${item.sha256}.xml`);
        if (!destination.exists) {
          await new File(item.asset.uri).copy(destination);
          copiedFiles.push(destination);
        }
        const storedBytes = await destination.bytes();
        if (storedBytes.byteLength !== item.sizeBytes || await sha256Hex(storedBytes) !== item.sha256) {
          throw new Error("No se pudo verificar la copia local del XML.");
        }
        item.localUri = destination.uri;
      }
    } catch (error) {
      for (const file of copiedFiles) {
        try { file.delete(); } catch { /* Nunca se elimina el archivo de origen elegido por el usuario. */ }
      }
      throw error;
    }
  }

  const rejected = errors.length;
  const summary = { selected: assets.length, imported: candidates.length, duplicates: duplicates.length, rejected };
  try {
    await db.withExclusiveTransactionAsync(async (tx) => {
      await tx.runAsync(
        `INSERT INTO import_batches (id, sync_id, source_type, source_name, started_at_utc, completed_at_utc, status, summary_json, detailed)
         VALUES (?, ?, 'XML', ?, ?, ?, ?, ?, 1)`,
        batchId, uuid(), assets.length === 1 ? assets[0]!.name.slice(0, 255) : `${assets.length} archivos XML`, now, new Date().toISOString(),
        rejected ? "COMPLETED_WITH_ERRORS" : "COMPLETED", JSON.stringify(summary),
      );

      for (const item of errors) await recordImportError(tx, batchId, item, now);
      for (const item of candidates) {
        const conflict = await tx.getFirstAsync<{ id: string }>("SELECT id FROM invoices WHERE uuid = ? AND reversed_at_utc IS NULL", item.parsed.uuid);
        const source = { uuid: item.parsed.uuid, sourceName: item.asset.name };
        if (item.existingInvoiceId) {
          if (conflict?.id !== item.existingInvoiceId) throw new Error("La factura relacionada cambió mientras se importaban los XML; vuelve a revisar la lista.");
          const alreadyHasXml = await tx.getFirstAsync<{ id: string }>("SELECT document_id AS id FROM invoice_files WHERE invoice_id = ? AND file_kind = 'XML' LIMIT 1", item.existingInvoiceId);
          if (alreadyHasXml) throw new Error("La factura ya tiene XML asociado; vuelve a revisar la lista antes de reintentar.");
          await attachXmlToExcelInvoice(tx, batchId, item, now);
          await addImportResult(tx, batchId, { ...source, kind: "ATTACHED", invoiceId: item.existingInvoiceId });
        } else {
          if (conflict) throw new Error("El UUID se registró mientras se importaban los archivos; vuelve a revisar la lista.");
          const { invoiceId } = await insertInvoiceAndRelations(tx, batchId, item, now);
          await addImportResult(tx, batchId, { ...source, kind: "CREATED", invoiceId });
        }
      }

      for (const duplicate of duplicates) {
        const original = await tx.getFirstAsync<{ id: string }>(
          "SELECT id FROM invoices WHERE uuid = ? AND reversed_at_utc IS NULL", duplicate.uuid,
        );
        await addImportResult(tx, batchId, { ...duplicate, invoiceId: original?.id, kind: "DUPLICATE" });
      }
      const batch = { id: batchId, sourceType: "XML", summary };
      await queueOperation(tx, now, `import_batch:${batchId}`, "import_batch", batchId, batch);
    });
  } catch (error) {
    for (const file of copiedFiles) {
      try { file.delete(); } catch { /* Solo se limpia la copia privada recién creada; nunca el archivo de origen. */ }
    }
    throw error;
  }

  return { batchId, ...summary };
}
