-- Fidus LIMS additive tables. Idempotent.
CREATE TABLE IF NOT EXISTS lab_specimens (
  id TEXT PRIMARY KEY,
  lab_report_id TEXT NOT NULL REFERENCES lab_reports(id) ON DELETE CASCADE,
  accession_number TEXT NOT NULL UNIQUE,
  barcode_value TEXT NOT NULL UNIQUE,
  specimen_type TEXT NOT NULL DEFAULT 'Blood',
  site TEXT,
  collected_by TEXT REFERENCES users(id),
  collected_at TEXT,
  received_by TEXT REFERENCES users(id),
  received_at TEXT,
  status TEXT NOT NULL DEFAULT 'awaiting_collection', -- awaiting_collection|collected|received|rejected|processing|completed
  rejection_reason TEXT,
  notes TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_lab_specimens_report ON lab_specimens(lab_report_id);
CREATE INDEX IF NOT EXISTS idx_lab_specimens_status ON lab_specimens(status);

CREATE TABLE IF NOT EXISTS lab_status_log (
  id TEXT PRIMARY KEY,
  lab_report_id TEXT NOT NULL REFERENCES lab_reports(id) ON DELETE CASCADE,
  specimen_id TEXT REFERENCES lab_specimens(id) ON DELETE SET NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor_id TEXT REFERENCES users(id),
  actor_name TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_lab_status_log_report ON lab_status_log(lab_report_id, created_at DESC);
