-- Fidus: pharmacy inventory, batches, stock ledger, FEFO dispense records.
-- Idempotent/additive. Apply:
--   npx wrangler d1 execute fidus-staging-db --remote --file src/cf/migrations/008_pharmacy_inventory.sql

CREATE TABLE IF NOT EXISTS pharmacy_items (
  id TEXT PRIMARY KEY,
  catalogue_item_id TEXT REFERENCES catalogue_items(id),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  form TEXT,
  strength TEXT,
  unit TEXT,
  reorder_level INTEGER NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pharmacy_items_name ON pharmacy_items(name);
CREATE INDEX IF NOT EXISTS idx_pharmacy_items_catalogue ON pharmacy_items(catalogue_item_id);

CREATE TABLE IF NOT EXISTS pharmacy_batches (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES pharmacy_items(id) ON DELETE RESTRICT,
  batch_number TEXT NOT NULL,
  expiry_date TEXT NOT NULL,
  quantity_received INTEGER NOT NULL CHECK (quantity_received >= 0),
  quantity_on_hand INTEGER NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
  unit_cost REAL NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  supplier TEXT,
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  status TEXT NOT NULL DEFAULT 'active', -- active | expired | depleted | quarantined
  notes TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (item_id, batch_number)
);
CREATE INDEX IF NOT EXISTS idx_pharmacy_batches_item ON pharmacy_batches(item_id, expiry_date);
CREATE INDEX IF NOT EXISTS idx_pharmacy_batches_expiry ON pharmacy_batches(expiry_date, status);
CREATE INDEX IF NOT EXISTS idx_pharmacy_batches_status ON pharmacy_batches(status);

CREATE TABLE IF NOT EXISTS pharmacy_stock_ledger (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES pharmacy_items(id) ON DELETE RESTRICT,
  batch_id TEXT REFERENCES pharmacy_batches(id) ON DELETE RESTRICT,
  entry_type TEXT NOT NULL, -- receipt | dispense | adjust | transfer | return | write_off
  quantity_delta INTEGER NOT NULL, -- signed; dispense/write_off negative
  quantity_before INTEGER NOT NULL,
  quantity_after INTEGER NOT NULL,
  unit_cost REAL,
  reference_type TEXT,
  reference_id TEXT,
  reason TEXT,
  actor_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pharmacy_ledger_item ON pharmacy_stock_ledger(item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pharmacy_ledger_batch ON pharmacy_stock_ledger(batch_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pharmacy_ledger_ref ON pharmacy_stock_ledger(reference_type, reference_id);

CREATE TABLE IF NOT EXISTS pharmacy_dispenses (
  id TEXT PRIMARY KEY,
  prescription_id TEXT REFERENCES prescriptions(id) ON DELETE RESTRICT,
  patient_user_id TEXT REFERENCES users(id),
  item_id TEXT NOT NULL REFERENCES pharmacy_items(id) ON DELETE RESTRICT,
  invoice_id TEXT REFERENCES invoices(id),
  status TEXT NOT NULL DEFAULT 'dispensed', -- dispensed | partially_dispensed | reversed
  total_quantity INTEGER NOT NULL CHECK (total_quantity > 0),
  notes TEXT,
  dispensed_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pharmacy_dispenses_rx ON pharmacy_dispenses(prescription_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pharmacy_dispense_lines (
  id TEXT PRIMARY KEY,
  dispense_id TEXT NOT NULL REFERENCES pharmacy_dispenses(id) ON DELETE CASCADE,
  prescription_id TEXT REFERENCES prescriptions(id) ON DELETE RESTRICT,
  item_id TEXT NOT NULL REFERENCES pharmacy_items(id) ON DELETE RESTRICT,
  batch_id TEXT NOT NULL REFERENCES pharmacy_batches(id) ON DELETE RESTRICT,
  batch_number TEXT NOT NULL,
  expiry_date TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_cost REAL NOT NULL DEFAULT 0,
  amount REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pharmacy_dispense_lines_dispense ON pharmacy_dispense_lines(dispense_id);
CREATE INDEX IF NOT EXISTS idx_pharmacy_dispense_lines_batch ON pharmacy_dispense_lines(batch_id);
