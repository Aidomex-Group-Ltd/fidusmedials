-- Fidus: centralized, workbook-driven pricing catalogue.
--
-- The Fidus Medical Center Master Price List workbook is the global source of
-- truth for prices. This migration only creates the storage and seed metadata;
-- the actual prices are loaded by the idempotent workbook importer. Nothing is
-- deleted and no existing table is altered, so historical invoices remain
-- intact.
--
-- Apply with:
--   npx wrangler d1 execute fidus-staging-db --remote --file src/cf/migrations/007_pricing_catalogue.sql
--
-- The statements are additive and idempotent (IF NOT EXISTS / INSERT OR
-- IGNORE), so re-running the file is safe.

-- ---------------------------------------------------------------------------
-- 1. Facilities (single default today; ready for multi-facility overrides)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS facilities (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO facilities (id, code, name, active)
VALUES ('fac_default', 'FIDUS-MAIN', 'Fidus Medical Center', 1);

-- ---------------------------------------------------------------------------
-- 2. Pricing categories
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS catalogue_categories (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  department TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO catalogue_categories (id, code, name, department, sort_order, active) VALUES
  ('cat_phm', 'PHM', 'Pharmaceuticals', 'Pharmacy', 10, 1),
  ('cat_con', 'CON', 'Medical Consumables', 'Pharmacy', 20, 1),
  ('cat_lab', 'LAB', 'Laboratory', 'Laboratory', 30, 1),
  ('cat_srv', 'SRV', 'Clinical & Imaging', 'Clinical', 40, 1);

-- ---------------------------------------------------------------------------
-- 3. Global catalogue items
--    price_status: active | verify | inactive
--    `active` is the billing-selectable flag. Items flagged Verify Price are
--    stored but inactive until an authorised admin sets a fixed price.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS catalogue_items (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL DEFAULT 'workbook',
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  category_code TEXT NOT NULL REFERENCES catalogue_categories(code),
  category_name TEXT NOT NULL,
  department TEXT,
  unit TEXT,
  unit_price INTEGER,
  price_min INTEGER,
  price_max INTEGER,
  currency TEXT NOT NULL DEFAULT 'UGX',
  price_status TEXT NOT NULL DEFAULT 'active',
  active INTEGER NOT NULL DEFAULT 1,
  effective_from TEXT NOT NULL DEFAULT (date('now')),
  source_sheet TEXT,
  source_row INTEGER,
  import_run_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_catalogue_items_code ON catalogue_items(code);
CREATE INDEX IF NOT EXISTS idx_catalogue_items_name ON catalogue_items(name);
CREATE INDEX IF NOT EXISTS idx_catalogue_items_category ON catalogue_items(category_code, active);
CREATE INDEX IF NOT EXISTS idx_catalogue_items_department ON catalogue_items(department, active);
CREATE INDEX IF NOT EXISTS idx_catalogue_items_status ON catalogue_items(price_status, active);

-- ---------------------------------------------------------------------------
-- 4. Facility-specific price overrides
--    A row here replaces the global price for that facility only. Global
--    price updates never touch these rows.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS facility_price_overrides (
  id TEXT PRIMARY KEY,
  facility_id TEXT NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES catalogue_items(id) ON DELETE CASCADE,
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  price_min INTEGER,
  price_max INTEGER,
  currency TEXT NOT NULL DEFAULT 'UGX',
  active INTEGER NOT NULL DEFAULT 1,
  effective_from TEXT NOT NULL DEFAULT (date('now')),
  reason TEXT,
  updated_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (facility_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_facility_overrides_item
  ON facility_price_overrides(item_id, facility_id);

-- ---------------------------------------------------------------------------
-- 5. Immutable price history (global and facility scopes)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS catalogue_price_history (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES catalogue_items(id) ON DELETE CASCADE,
  facility_id TEXT REFERENCES facilities(id),
  scope TEXT NOT NULL DEFAULT 'global', -- global | facility
  old_price INTEGER,
  new_price INTEGER,
  old_currency TEXT,
  new_currency TEXT,
  reason TEXT,
  changed_by TEXT REFERENCES users(id),
  changed_at TEXT NOT NULL DEFAULT (datetime('now')),
  source TEXT,
  import_run_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_price_history_item
  ON catalogue_price_history(item_id, changed_at);
CREATE INDEX IF NOT EXISTS idx_price_history_facility
  ON catalogue_price_history(facility_id, changed_at);

-- ---------------------------------------------------------------------------
-- 6. Import audit trail
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS catalogue_import_runs (
  id TEXT PRIMARY KEY,
  source_file TEXT,
  workbook_hash TEXT,
  mode TEXT NOT NULL DEFAULT 'dry_run', -- dry_run | commit
  status TEXT NOT NULL DEFAULT 'started', -- started | completed | failed
  total_rows INTEGER NOT NULL DEFAULT 0,
  inserted INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL DEFAULT 0,
  unchanged INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  issues_json TEXT,
  started_by TEXT REFERENCES users(id),
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT
);

-- ---------------------------------------------------------------------------
-- 7. Import staging rows
--    A commit is applied to catalogue_items with set-based SQL after all rows
--    are staged, so the merge can run as one atomic batch.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS catalogue_import_rows (
  id TEXT PRIMARY KEY,
  import_run_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  category_code TEXT NOT NULL,
  category_name TEXT NOT NULL,
  department TEXT,
  unit TEXT,
  unit_price INTEGER,
  price_min INTEGER,
  price_max INTEGER,
  currency TEXT NOT NULL DEFAULT 'UGX',
  price_status TEXT NOT NULL DEFAULT 'active',
  active INTEGER NOT NULL DEFAULT 1,
  effective_from TEXT NOT NULL DEFAULT (date('now')),
  source_sheet TEXT,
  source_row INTEGER,
  is_new INTEGER NOT NULL DEFAULT 0,
  was_price INTEGER,
  was_currency TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (import_run_id, code)
);

CREATE INDEX IF NOT EXISTS idx_catalogue_import_rows_run
  ON catalogue_import_rows(import_run_id, code);

-- ---------------------------------------------------------------------------
-- 8. Transaction snapshots that keep historical bills immutable
--    invoices.items_json already retains the priced lines. These tables add
--    the catalogue identity/price source for reconciliation and reporting.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invoice_catalogue_lines (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  line_index INTEGER NOT NULL,
  catalogue_item_id TEXT REFERENCES catalogue_items(id),
  code TEXT NOT NULL,
  name_snapshot TEXT NOT NULL,
  unit_snapshot TEXT,
  quantity REAL NOT NULL DEFAULT 1,
  unit_price INTEGER NOT NULL,
  amount REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'UGX',
  price_source TEXT NOT NULL DEFAULT 'global', -- global | facility_override | manual
  facility_id TEXT REFERENCES facilities(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_invoice_catalogue_invoice
  ON invoice_catalogue_lines(invoice_id);

CREATE TABLE IF NOT EXISTS prescription_catalogue_links (
  id TEXT PRIMARY KEY,
  prescription_id TEXT NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
  catalogue_item_id TEXT REFERENCES catalogue_items(id),
  code TEXT NOT NULL,
  name_snapshot TEXT NOT NULL,
  unit_snapshot TEXT,
  unit_price INTEGER,
  currency TEXT,
  price_source TEXT,
  facility_id TEXT REFERENCES facilities(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_prescription_catalogue_prescription
  ON prescription_catalogue_links(prescription_id);

CREATE TABLE IF NOT EXISTS lab_report_catalogue_links (
  id TEXT PRIMARY KEY,
  lab_report_id TEXT NOT NULL REFERENCES lab_reports(id) ON DELETE CASCADE,
  catalogue_item_id TEXT REFERENCES catalogue_items(id),
  code TEXT NOT NULL,
  name_snapshot TEXT NOT NULL,
  unit_snapshot TEXT,
  unit_price INTEGER,
  currency TEXT,
  price_source TEXT,
  facility_id TEXT REFERENCES facilities(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_lab_catalogue_report
  ON lab_report_catalogue_links(lab_report_id);

CREATE TABLE IF NOT EXISTS imaging_report_catalogue_links (
  id TEXT PRIMARY KEY,
  imaging_report_id TEXT NOT NULL REFERENCES imaging_reports(id) ON DELETE CASCADE,
  catalogue_item_id TEXT REFERENCES catalogue_items(id),
  code TEXT NOT NULL,
  name_snapshot TEXT NOT NULL,
  unit_snapshot TEXT,
  unit_price INTEGER,
  currency TEXT,
  price_source TEXT,
  facility_id TEXT REFERENCES facilities(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_imaging_catalogue_report
  ON imaging_report_catalogue_links(imaging_report_id);
