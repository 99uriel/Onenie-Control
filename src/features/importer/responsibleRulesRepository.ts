import * as Crypto from "expo-crypto";
import { File } from "expo-file-system";
import type { DocumentPickerAsset } from "expo-document-picker";
import type { SQLiteDatabase } from "expo-sqlite";
import { parseResponsibleRulesCsv } from "./responsibleRulesCsv";

const MAX_RULES_CSV_BYTES = 5 * 1024 * 1024;

export type ResponsibleRulesImportSummary = {
  rulesRead: number;
  rulesChanged: number;
  responsiblesAdded: number;
  invoicesReassigned: number;
};

function uuid() { return Crypto.randomUUID(); }

async function queue(db: SQLiteDatabase, now: string, type: string, id: string, payload: unknown) {
  await db.runAsync(
    `INSERT INTO sync_queue (id, idempotency_key, entity_type, entity_id, operation, payload_json, status, created_at_utc, updated_at_utc)
     VALUES (?, ?, ?, ?, 'UPSERT', ?, 'PENDIENTE', ?, ?)`,
    uuid(), `${type}:${id}:${uuid()}`, type, id, JSON.stringify(payload), now, now,
  );
}

async function recordEntityEvent(
  db: SQLiteDatabase,
  now: string,
  entityType: string,
  entityId: string,
  eventType: string,
  payload: Record<string, unknown>,
) {
  const id = uuid();
  const event = {
    id,
    sync_id: uuid(),
    entity_type: entityType,
    entity_id: entityId,
    event_type: eventType,
    occurred_at_utc: now,
    payload_json: JSON.stringify(payload),
  };
  await db.runAsync(
    `INSERT INTO invoice_events (id, sync_id, entity_type, entity_id, event_type, occurred_at_utc, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    event.id, event.sync_id, event.entity_type, event.entity_id,
    event.event_type, event.occurred_at_utc, event.payload_json,
  );
  await queue(db, now, "invoice_event", id, event);
}

async function recordInvoiceChange(
  db: SQLiteDatabase,
  now: string,
  invoiceId: string,
  responsibleId: string,
  responsibleCode: string,
) {
  const eventId = uuid();
  const event = {
    id: eventId,
    sync_id: uuid(),
    entity_type: "invoice",
    entity_id: invoiceId,
    invoice_id: invoiceId,
    event_type: "RESPONSIBLE_CLASSIFIED_FROM_LOCAL_CSV",
    occurred_at_utc: now,
    payload_json: JSON.stringify({ invoiceId, responsibleId, responsibleCode }),
  };
  await db.runAsync(
    `INSERT INTO invoice_events (id, sync_id, entity_type, entity_id, invoice_id, event_type, occurred_at_utc, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    event.id, event.sync_id, event.entity_type, event.entity_id, event.invoice_id,
    event.event_type, event.occurred_at_utc, event.payload_json,
  );
  await queue(db, now, "invoice_event", eventId, event);
  const invoice = await db.getFirstAsync<Record<string, unknown>>("SELECT * FROM invoices WHERE id = ?", invoiceId);
  if (invoice) await queue(db, now, "invoice", invoiceId, invoice);
}

export async function importResponsibleRulesCsv(
  db: SQLiteDatabase,
  asset: DocumentPickerAsset,
): Promise<ResponsibleRulesImportSummary> {
  if (!/\.csv$/i.test(asset.name)) throw new Error("Selecciona un archivo .csv.");
  const file = new File(asset.uri);
  const size = file.size ?? asset.size ?? 0;
  if (size <= 0) throw new Error("El CSV está vacío o no se puede leer.");
  if (size > MAX_RULES_CSV_BYTES) throw new Error("El CSV supera el límite local de 5 MB.");
  const text = await file.text();
  const parsed = parseResponsibleRulesCsv(text);
  const now = new Date().toISOString();
  let rulesChanged = 0;
  let responsiblesAdded = 0;
  let invoicesReassigned = 0;

  await db.withTransactionAsync(async () => {
    const responsibleIds = new Map<string, string>();
    const uniqueResponsibles = new Map(parsed.map((rule) => [rule.responsibleCode, rule]));
    for (const rule of uniqueResponsibles.values()) {
      const existing = await db.getFirstAsync<{ id: string; name: string; kind: string; is_active: number }>(
        "SELECT id, name, kind, is_active FROM responsibles WHERE code = ?",
        rule.responsibleCode,
      );
      if (existing) {
        if (existing.kind !== rule.responsibleKind) throw new Error("El catálogo contiene un responsable con tipo incompatible.");
        responsibleIds.set(rule.responsibleCode, existing.id);
        if (existing.name !== rule.responsibleName || existing.is_active !== 1) {
          await db.runAsync("UPDATE responsibles SET name = ?, updated_at_utc = ?, is_active = 1 WHERE id = ?", rule.responsibleName, now, existing.id);
          const updated = await db.getFirstAsync<Record<string, unknown>>("SELECT * FROM responsibles WHERE id = ?", existing.id);
          if (updated) await queue(db, now, "responsible", existing.id, updated);
          await recordEntityEvent(db, now, "responsible", existing.id, "RESPONSIBLE_UPDATED_FROM_LOCAL_CSV", { code: rule.responsibleCode, name: rule.responsibleName });
        } else {
          // Ya está activo y con el nombre vigente.
        }
      } else {
        const id = uuid();
        const responsible = {
          id,
          sync_id: uuid(),
          code: rule.responsibleCode,
          name: rule.responsibleName,
          kind: rule.responsibleKind,
          is_mine: 0,
          is_cash_handling: 0,
          is_active: 1,
          created_at_utc: now,
          updated_at_utc: now,
        };
        await db.runAsync(
          `INSERT INTO responsibles (id, sync_id, code, name, kind, is_mine, is_cash_handling, is_active, created_at_utc, updated_at_utc)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          responsible.id, responsible.sync_id, responsible.code, responsible.name, responsible.kind,
          responsible.is_mine, responsible.is_cash_handling, responsible.is_active, responsible.created_at_utc, responsible.updated_at_utc,
        );
        responsibleIds.set(rule.responsibleCode, id);
        responsiblesAdded += 1;
        await queue(db, now, "responsible", id, responsible);
        await recordEntityEvent(db, now, "responsible", id, "RESPONSIBLE_CREATED_FROM_LOCAL_CSV", { code: responsible.code, name: responsible.name, kind: responsible.kind });
      }
    }

    for (const rule of parsed) {
      const responsibleId = responsibleIds.get(rule.responsibleCode);
      if (!responsibleId) throw new Error("No se pudo recuperar el responsable del catálogo.");
      const existingRule = await db.getFirstAsync<{ id: string; responsible_id: string; is_active: number }>(
        "SELECT id, responsible_id, is_active FROM classification_rules WHERE issuer_rfc_normalized = ?",
        rule.issuerRfc,
      );
      if (existingRule?.responsible_id === responsibleId && existingRule.is_active === 1) continue;
      const ruleId = existingRule?.id ?? uuid();
      if (existingRule) {
        await db.runAsync(
          "UPDATE classification_rules SET responsible_id = ?, is_active = 1, updated_at_utc = ? WHERE id = ?",
          responsibleId, now, ruleId,
        );
      } else {
        await db.runAsync(
          `INSERT INTO classification_rules (id, sync_id, issuer_rfc_normalized, responsible_id, is_active, created_at_utc, updated_at_utc)
           VALUES (?, ?, ?, ?, 1, ?, ?)`,
          ruleId, uuid(), rule.issuerRfc, responsibleId, now, now,
        );
      }
      rulesChanged += 1;
      const storedRule = await db.getFirstAsync<Record<string, unknown>>("SELECT * FROM classification_rules WHERE id = ?", ruleId);
      if (storedRule) await queue(db, now, "classification_rule", ruleId, storedRule);
      await recordEntityEvent(db, now, "classification_rule", ruleId, "CLASSIFICATION_RULE_IMPORTED_FROM_LOCAL_CSV", { issuerRfc: rule.issuerRfc, responsibleId });

      const candidates = await db.getAllAsync<{ id: string; responsible_id: string | null; responsible_source: string }>(
        `SELECT i.id, i.responsible_id, i.responsible_source
         FROM invoices i
         LEFT JOIN responsibles current ON current.id = i.responsible_id
         WHERE UPPER(REPLACE(i.issuer_rfc, ' ', '')) = ? AND i.reversed_at_utc IS NULL
           AND i.responsible_source <> 'MANUAL'
           AND COALESCE(current.is_cash_handling, 0) = 0`,
        rule.issuerRfc,
      );
      for (const invoice of candidates) {
        if (invoice.responsible_id === responsibleId && invoice.responsible_source === "RULE") continue;
        await db.runAsync(
          "UPDATE invoices SET responsible_id = ?, responsible_source = 'RULE', updated_at_utc = ? WHERE id = ?",
          responsibleId, now, invoice.id,
        );
        await recordInvoiceChange(db, now, invoice.id, responsibleId, rule.responsibleCode);
        invoicesReassigned += 1;
      }
    }
  });

  return { rulesRead: parsed.length, rulesChanged, responsiblesAdded, invoicesReassigned };
}
