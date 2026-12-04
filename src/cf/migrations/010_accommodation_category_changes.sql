-- Split accommodation billing periods when category/package changes.
-- Idempotent where possible.
ALTER TABLE admission_accommodations ADD COLUMN period_start_at TEXT;
ALTER TABLE admission_accommodations ADD COLUMN previous_package_id TEXT;
ALTER TABLE admission_accommodations ADD COLUMN change_reason TEXT;

CREATE TABLE IF NOT EXISTS admission_accommodation_changes (
  id TEXT PRIMARY KEY,
  admission_id TEXT NOT NULL REFERENCES bed_admissions(id) ON DELETE CASCADE,
  from_package_id TEXT,
  from_package_code TEXT,
  from_package_name TEXT,
  to_package_id TEXT,
  to_package_code TEXT,
  to_package_name TEXT,
  period_start_at TEXT,
  period_end_at TEXT NOT NULL,
  nights INTEGER NOT NULL DEFAULT 0,
  nightly_rate INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'UGX',
  invoice_id TEXT REFERENCES invoices(id),
  changed_by TEXT REFERENCES users(id),
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_adm_acc_changes_admission ON admission_accommodation_changes(admission_id, created_at DESC);
