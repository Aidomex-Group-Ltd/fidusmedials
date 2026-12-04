-- Fidus: configurable accommodation, wards/rooms/beds and service catalogue.
--
-- Additive and idempotent. It does not alter or drop any existing table.
-- Prices live in the database so administrators can change them without a
-- redeploy; the nightly rate agreed at admission is snapshotted onto the
-- admission so later price edits never rewrite an existing bill.
--
-- Apply with:
--   npx wrangler d1 execute fidus-staging-db --file src/cf/migrations/006_accommodation_and_services.sql

-- ---------------------------------------------------------------------------
-- 1. Accommodation packages (admin-configurable nightly rates + benefits)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS accommodation_packages (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  nightly_rate INTEGER NOT NULL CHECK (nightly_rate >= 0),
  currency TEXT NOT NULL DEFAULT 'UGX',
  included_services TEXT NOT NULL DEFAULT '[]', -- JSON array of strings
  max_occupancy INTEGER NOT NULL DEFAULT 1,
  effective_from TEXT NOT NULL DEFAULT (date('now')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_accommodation_packages_active
  ON accommodation_packages(active, nightly_rate);

-- ---------------------------------------------------------------------------
-- 2. Wards -> rooms -> beds
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS wards (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT,
  floor TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  ward_id TEXT NOT NULL REFERENCES wards(id) ON DELETE CASCADE,
  room_number TEXT NOT NULL,
  room_type TEXT,
  floor TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (ward_id, room_number)
);

-- Links the existing `beds` inventory rows to the ward/room hierarchy without
-- altering (and risking) the table the live admission flow already depends on.
CREATE TABLE IF NOT EXISTS room_beds (
  bed_id TEXT PRIMARY KEY REFERENCES beds(id) ON DELETE CASCADE,
  ward_id TEXT REFERENCES wards(id),
  room_id TEXT REFERENCES rooms(id),
  package_id TEXT REFERENCES accommodation_packages(id),
  bed_kind TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_rooms_ward ON rooms(ward_id);
CREATE INDEX IF NOT EXISTS idx_room_beds_room ON room_beds(room_id);

-- ---------------------------------------------------------------------------
-- 3. Per-admission accommodation snapshot + billing
--    One row per stay; the rate/benefits are frozen at admission time.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS admission_accommodations (
  admission_id TEXT PRIMARY KEY REFERENCES bed_admissions(id) ON DELETE CASCADE,
  package_id TEXT REFERENCES accommodation_packages(id),
  package_code TEXT,
  package_name TEXT,
  nightly_rate INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'UGX',
  included_services_json TEXT,
  expected_discharge_at TEXT,
  nights INTEGER,
  accommodation_total INTEGER,
  invoice_id TEXT REFERENCES invoices(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_admission_accommodation_invoice
  ON admission_accommodations(invoice_id);

-- ---------------------------------------------------------------------------
-- 4. Service catalogue (departments/services/prices, admin-configurable)
--    Left empty on purpose: prices must come from the facility, not be invented.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS service_catalog (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  department TEXT,
  unit_price INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'UGX',
  active INTEGER NOT NULL DEFAULT 1,
  effective_from TEXT NOT NULL DEFAULT (date('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_service_catalog_category
  ON service_catalog(category, active);

-- ---------------------------------------------------------------------------
-- 5. Seed the three accommodation packages (idempotent)
-- ---------------------------------------------------------------------------
INSERT OR IGNORE INTO accommodation_packages
  (id, code, name, description, nightly_rate, currency, included_services, max_occupancy, effective_from, active)
VALUES
  (
    'pkg_basic', 'BASIC', 'Basic Package',
    'Self-contained room with general nursing, Wi-Fi, air conditioning and breakfast.',
    30000, 'UGX',
    '["Self-contained room","General nursing services","Wi-Fi","Air conditioning","Breakfast"]',
    1, date('now'), 1
  ),
  (
    'pkg_standard', 'STANDARD', 'Standard Package',
    'Everything in Basic, plus three meals per day for the patient.',
    40000, 'UGX',
    '["Self-contained room","General nursing services","Wi-Fi","Air conditioning","Breakfast","Three meals per day for the patient"]',
    1, date('now'), 1
  ),
  (
    'pkg_premium', 'PREMIUM', 'Premium Package',
    'Everything in Standard, plus attendant meals, an allocated nurse/midwife, hot bath water and a television.',
    100000, 'UGX',
    '["Self-contained room","General nursing services","Wi-Fi","Air conditioning","Breakfast","Three meals per day for the patient","Meals for the attendant","Allocated nurse/midwife","Hot bath water","Television set"]',
    2, date('now'), 1
  );

-- ---------------------------------------------------------------------------
-- 6. Seed ward/room hierarchy matching the existing bed inventory
-- ---------------------------------------------------------------------------
INSERT OR IGNORE INTO wards (id, code, name, category, floor, active) VALUES
  ('ward_icu', 'ICU', 'ICU', 'Critical care', '2nd floor', 1),
  ('ward_er', 'ER', 'Emergency Room', 'Emergency', 'Ground floor', 1),
  ('ward_general', 'GENERAL', 'General Ward', 'Inpatient', '3rd floor', 1),
  ('ward_private', 'PRIVATE', 'Private Deluxe', 'Inpatient', '4th floor', 1);

INSERT OR IGNORE INTO rooms (id, ward_id, room_number, room_type, floor, active) VALUES
  ('room_icu_a', 'ward_icu', 'ICU-A', 'ICU bay', '2nd floor', 1),
  ('room_icu_b', 'ward_icu', 'ICU-B', 'ICU bay', '2nd floor', 1),
  ('room_er_1', 'ward_er', 'ER-1', 'Emergency bay', 'Ground floor', 1),
  ('room_er_2', 'ward_er', 'ER-2', 'Emergency bay', 'Ground floor', 1),
  ('room_301', 'ward_general', '301', 'General room', '3rd floor', 1),
  ('room_302', 'ward_general', '302', 'General room', '3rd floor', 1),
  ('room_303', 'ward_general', '303', 'General room', '3rd floor', 1),
  ('room_401', 'ward_private', '401', 'Private room', '4th floor', 1),
  ('room_402', 'ward_private', '402', 'Private room', '4th floor', 1);

-- Attach each seeded bed to its ward/room. Package stays optional: the ward
-- clerk chooses (or changes) the package at admission time.
INSERT OR IGNORE INTO room_beds (bed_id, ward_id, room_id, package_id, bed_kind)
SELECT b.id, w.id, r.id, NULL, b.ward_type
  FROM beds b
  JOIN wards w ON w.name = b.ward_type
  JOIN rooms r ON r.ward_id = w.id AND r.room_number = b.room_number;
