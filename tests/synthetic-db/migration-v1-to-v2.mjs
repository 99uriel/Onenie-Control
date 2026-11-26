import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite");
const ts = require("typescript");
const Module = require("node:module");
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const migrationSource = path.join(repoRoot, "src/features/database/migrations.ts");
const compiled = ts.transpileModule(await (await import("node:fs/promises")).readFile(migrationSource, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const migrationModule = new Module(migrationSource, null);
migrationModule.filename = migrationSource;
migrationModule.paths = Module._nodeModulePaths(path.dirname(migrationSource));
migrationModule._compile(compiled.outputText, migrationSource);
const { migrateDatabase } = migrationModule.exports;

const db = new DatabaseSync(":memory:");
const adapter = {
  async execAsync(sql) { db.exec(sql); },
  async runAsync(sql, ...params) { return db.prepare(sql).run(...params); },
  async getFirstAsync(sql, ...params) { return db.prepare(sql).get(...params); },
  async getAllAsync(sql, ...params) { return db.prepare(sql).all(...params); },
  async withTransactionAsync(operation) {
    db.exec("BEGIN IMMEDIATE");
    try {
      await operation();
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  },
};

const legacyCodes = ["cuentas_por_pagar", "refacciones", "caja_chica", "auxiliar_contable", "contadora", "por_clasificar"];
const ruleCodes = legacyCodes.filter((code) => code !== "por_clasificar");

try {
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE import_batches (id TEXT PRIMARY KEY NOT NULL);
    CREATE TABLE invoices (
      id TEXT PRIMARY KEY NOT NULL,
      uuid TEXT,
      source_batch_id TEXT,
      invoice_date TEXT NOT NULL,
      management_period TEXT NOT NULL,
      responsible_code TEXT NOT NULL CHECK (responsible_code IN ('cuentas_por_pagar', 'refacciones', 'auxiliar_contable', 'contadora', 'por_clasificar', 'caja_chica'))
    );
    CREATE TABLE classification_rules (
      id TEXT PRIMARY KEY NOT NULL,
      sync_id TEXT NOT NULL UNIQUE,
      issuer_rfc_normalized TEXT NOT NULL UNIQUE,
      responsible_code TEXT NOT NULL CHECK (responsible_code IN ('cuentas_por_pagar', 'refacciones', 'auxiliar_contable', 'contadora', 'caja_chica')),
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at_utc TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL
    );
    PRAGMA user_version = 1;
  `);

  for (const [index, code] of legacyCodes.entries()) {
    await adapter.runAsync(
      "INSERT INTO invoices (id, invoice_date, management_period, responsible_code) VALUES (?, ?, ?, ?)",
      `synthetic-invoice-${index + 1}`, "2026-11-05", "2026-11", code,
    );
  }
  for (const [index, code] of ruleCodes.entries()) {
    await adapter.runAsync(
      `INSERT INTO classification_rules (id, sync_id, issuer_rfc_normalized, responsible_code, created_at_utc, updated_at_utc)
       VALUES (?, ?, ?, ?, ?, ?)`,
      `synthetic-rule-${index + 1}`, `synthetic-sync-${index + 1}`, `AAA010101AA${index}`,
      code, "2026-11-01T00:00:00.000Z", "2026-11-01T00:00:00.000Z",
    );
  }

  await migrateDatabase(adapter);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 10, "La base sintética debe quedar en el esquema actual 10.");

  const migratedInvoices = db.prepare(
    `SELECT i.id, i.legacy_responsible_code, r.code AS responsible_code, r.is_mine
     FROM invoices i LEFT JOIN responsibles r ON r.id = i.responsible_id ORDER BY i.id`,
  ).all();
  assert.equal(migratedInvoices.length, legacyCodes.length, "No deben perderse facturas.");
  for (const code of legacyCodes) {
    const invoice = migratedInvoices.find((row) => row.legacy_responsible_code === code);
    assert.ok(invoice, `Debe preservarse el código heredado ${code}.`);
    if (code === "por_clasificar") assert.equal(invoice.responsible_code, null, "Por clasificar debe quedar sin responsable.");
    else {
      const expected = {
        cuentas_por_pagar: "area:cxp-por-confirmar",
        refacciones: "area:refacciones",
        caja_chica: "area:caja-chica",
        auxiliar_contable: "area:auxiliar-contable-legacy",
        contadora: "area:contadora-legacy",
      }[code];
      assert.equal(invoice.responsible_code, expected, `Debe mapear ${code} a ${expected}.`);
      if (code === "cuentas_por_pagar") assert.equal(invoice.is_mine, 0, "CXP histórico ambiguo no puede asignarse a Uriel.");
    }
  }

  const mine = db.prepare("SELECT id, code FROM responsibles WHERE is_mine = 1").all();
  assert.equal(mine.length, 1, "Debe existir exactamente un responsable propio.");
  assert.equal(mine[0].code, "person:uriel", "Uriel debe ser el único responsable propio.");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM responsibles WHERE is_cash_handling = 1 AND code = 'area:caja-chica'").get().count, 1);

  const migratedRules = db.prepare(
    `SELECT cr.issuer_rfc_normalized, r.code AS responsible_code
     FROM classification_rules cr JOIN responsibles r ON r.id = cr.responsible_id`,
  ).all();
  assert.equal(migratedRules.length, ruleCodes.length, "Deben conservarse todas las reglas RFC.");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'classification_rules_legacy'").get().count, 0, "La tabla temporal heredada se debe retirar al terminar la copia.");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), [], "La migración no debe dejar claves foráneas inválidas.");

  const catalogCount = db.prepare("SELECT COUNT(*) AS count FROM responsibles").get().count;
  await migrateDatabase(adapter);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 10, "Una segunda apertura debe conservar el esquema 10.");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM responsibles").get().count, catalogCount, "Una segunda apertura no debe duplicar responsables.");

  console.log(`PASS: migración sintética v1→v10; se verificó el mapeo de responsables v2, ${migratedInvoices.length} facturas y ${migratedRules.length} reglas; reejecución idempotente; FK íntegras.`);
} finally {
  db.close();
}
