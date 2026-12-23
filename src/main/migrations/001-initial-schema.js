'use strict';

const INITIAL_SCHEMA = `
CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT OR IGNORE INTO app_meta(key, value) VALUES ('global_revision', '0');
INSERT OR IGNORE INTO app_meta(key, value) VALUES ('data_format', 'shishu-v1');

CREATE TABLE IF NOT EXISTS command_receipts (
  request_id TEXT PRIMARY KEY,
  command TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  response_json TEXT NOT NULL,
  resulting_revision INTEGER NOT NULL CHECK (resulting_revision >= 0),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE,
  request_id TEXT,
  command TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  actor TEXT NOT NULL DEFAULT 'local-user',
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON audit_log(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_log_entity ON audit_log(entity_type, entity_id);

CREATE TABLE IF NOT EXISTS category (
  category_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  parent_id TEXT REFERENCES category(category_id) ON DELETE RESTRICT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  source_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_category_active_name_parent
  ON category(COALESCE(parent_id, ''), name) WHERE is_active = 1;

CREATE TABLE IF NOT EXISTS product (
  product_id TEXT PRIMARY KEY,
  sku_code TEXT,
  product_name TEXT NOT NULL,
  brand TEXT,
  model_code TEXT,
  color TEXT,
  size TEXT,
  specification TEXT,
  category_id TEXT REFERENCES category(category_id) ON DELETE SET NULL,
  source_category TEXT,
  product_kind TEXT NOT NULL DEFAULT 'physical' CHECK (product_kind IN ('physical', 'service', 'unknown')),
  is_service INTEGER NOT NULL DEFAULT 0 CHECK (is_service IN (0, 1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  retail_price_cents INTEGER CHECK (retail_price_cents IS NULL OR retail_price_cents >= 0),
  cost_price_cents INTEGER CHECK (cost_price_cents IS NULL OR cost_price_cents >= 0),
  retail_price_decimal TEXT,
  cost_price_decimal TEXT,
  currency_code TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((product_kind = 'service' AND is_service = 1) OR (product_kind IN ('physical', 'unknown') AND is_service = 0))
);
CREATE INDEX IF NOT EXISTS idx_product_name ON product(product_name);
CREATE INDEX IF NOT EXISTS idx_product_sku_code ON product(sku_code);
CREATE INDEX IF NOT EXISTS idx_product_category ON product(category_id);

CREATE TABLE IF NOT EXISTS product_field_source (
  source_id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES product(product_id) ON DELETE RESTRICT,
  field_name TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_value TEXT,
  confirmed INTEGER NOT NULL DEFAULT 0 CHECK (confirmed IN (0, 1)),
  confirmed_by TEXT,
  captured_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_product_field_source_product ON product_field_source(product_id, field_name);
CREATE TABLE IF NOT EXISTS barcode_alias (
  barcode TEXT PRIMARY KEY,
  barcode_raw TEXT NOT NULL,
  namespace TEXT NOT NULL DEFAULT 'store',
  product_id TEXT REFERENCES product(product_id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('active', 'pending', 'conflict', 'retired')),
  source_type TEXT NOT NULL,
  created_at TEXT NOT NULL,
  confirmed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_barcode_alias_product ON barcode_alias(product_id);
CREATE INDEX IF NOT EXISTS idx_barcode_alias_status ON barcode_alias(status);

CREATE TABLE IF NOT EXISTS location (
  location_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  location_type TEXT NOT NULL DEFAULT 'physical' CHECK (location_type IN ('physical', 'unassigned', 'front-desk', 'other')),
  scene_ref TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_single_unassigned_location ON location(location_type) WHERE location_type = 'unassigned';
INSERT OR IGNORE INTO location(location_id, name, location_type, is_active, created_at, updated_at)
  VALUES ('__unassigned__', '未分配货位', 'unassigned', 1, '1970-01-01T00:00:00.000Z', '1970-01-01T00:00:00.000Z');
CREATE TABLE IF NOT EXISTS product_location_balance (
  product_id TEXT NOT NULL REFERENCES product(product_id) ON DELETE RESTRICT,
  location_id TEXT NOT NULL REFERENCES location(location_id) ON DELETE RESTRICT,
  quantity_units INTEGER NOT NULL DEFAULT 0 CHECK (quantity_units >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (product_id, location_id)
);
CREATE INDEX IF NOT EXISTS idx_location_balance_location ON product_location_balance(location_id, product_id);

CREATE TABLE IF NOT EXISTS ledger_import_batch (
  batch_id TEXT PRIMARY KEY,
  source_name TEXT NOT NULL,
  source_sha256 TEXT NOT NULL,
  exported_at TEXT,
  imported_at TEXT NOT NULL,
  row_count INTEGER NOT NULL DEFAULT 0 CHECK (row_count >= 0),
  accepted_row_count INTEGER NOT NULL DEFAULT 0 CHECK (accepted_row_count >= 0),
  pending_row_count INTEGER NOT NULL DEFAULT 0 CHECK (pending_row_count >= 0),
  status TEXT NOT NULL CHECK (status IN ('previewed', 'committed', 'rejected', 'superseded')),
  mapping_json TEXT NOT NULL DEFAULT '{}',
  committed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_ledger_batch_imported_at ON ledger_import_batch(imported_at);
CREATE TABLE IF NOT EXISTS ledger_import_row (
  row_id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES ledger_import_batch(batch_id) ON DELETE RESTRICT,
  row_number INTEGER NOT NULL CHECK (row_number > 0),
  raw_row_json TEXT NOT NULL,
  raw_barcode TEXT,
  barcode_preserved TEXT,
  product_id TEXT REFERENCES product(product_id) ON DELETE RESTRICT,
  quantity_decimal TEXT,
  quantity_milli INTEGER CHECK (quantity_milli IS NULL OR quantity_milli >= 0),
  retail_price_decimal TEXT,
  cost_price_decimal TEXT,
  source_category TEXT,
  row_status TEXT NOT NULL CHECK (row_status IN ('accepted', 'duplicate', 'pending', 'invalid', 'service', 'unknown')),
  issue_json TEXT NOT NULL DEFAULT '[]',
  UNIQUE(batch_id, row_number)
);
CREATE INDEX IF NOT EXISTS idx_ledger_import_row_barcode ON ledger_import_row(barcode_preserved);
CREATE INDEX IF NOT EXISTS idx_ledger_import_row_product ON ledger_import_row(product_id);
CREATE TABLE IF NOT EXISTS ledger_snapshot (
  snapshot_id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES ledger_import_batch(batch_id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  exported_at TEXT,
  row_count INTEGER NOT NULL CHECK (row_count >= 0),
  snapshot_revision INTEGER NOT NULL CHECK (snapshot_revision >= 0)
);
CREATE TABLE IF NOT EXISTS ledger_snapshot_item (
  snapshot_id TEXT NOT NULL REFERENCES ledger_snapshot(snapshot_id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL REFERENCES product(product_id) ON DELETE RESTRICT,
  source_row_id TEXT REFERENCES ledger_import_row(row_id) ON DELETE RESTRICT,
  quantity_milli INTEGER NOT NULL CHECK (quantity_milli >= 0),
  retail_price_cents INTEGER CHECK (retail_price_cents IS NULL OR retail_price_cents >= 0),
  cost_price_cents INTEGER CHECK (cost_price_cents IS NULL OR cost_price_cents >= 0),
  retail_price_decimal TEXT,
  cost_price_decimal TEXT,
  currency_code TEXT,
  source_category TEXT,
  product_fields_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY(snapshot_id, product_id)
);
CREATE TRIGGER IF NOT EXISTS trg_ledger_snapshot_item_no_update BEFORE UPDATE ON ledger_snapshot_item
  BEGIN SELECT RAISE(ABORT, 'ledger snapshot items are immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_ledger_snapshot_item_no_delete BEFORE DELETE ON ledger_snapshot_item
  BEGIN SELECT RAISE(ABORT, 'ledger snapshot items are immutable'); END;

CREATE TABLE IF NOT EXISTS inventory_round (
  round_id TEXT PRIMARY KEY,
  round_name TEXT NOT NULL,
  ledger_snapshot_id TEXT NOT NULL REFERENCES ledger_snapshot(snapshot_id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('open', 'paused', 'completed', 'voided')),
  scope_type TEXT NOT NULL DEFAULT 'all-store' CHECK (scope_type IN ('all-store', 'location', 'category', 'custom')),
  scope_json TEXT NOT NULL DEFAULT '{}',
  started_at TEXT NOT NULL,
  paused_at TEXT,
  finished_at TEXT,
  voided_at TEXT,
  void_reason TEXT,
  created_revision INTEGER NOT NULL CHECK (created_revision >= 0),
  finished_revision INTEGER,
  finish_request_id TEXT UNIQUE,
  CHECK ((status != 'completed') OR finished_at IS NOT NULL),
  CHECK ((status != 'voided') OR (voided_at IS NOT NULL AND length(trim(void_reason)) > 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_one_open_round ON inventory_round((1)) WHERE status IN ('open', 'paused');
CREATE INDEX IF NOT EXISTS idx_inventory_round_status ON inventory_round(status, started_at);
CREATE TRIGGER IF NOT EXISTS trg_completed_round_immutable BEFORE UPDATE ON inventory_round
  WHEN OLD.status IN ('completed', 'voided')
  BEGIN SELECT RAISE(ABORT, 'completed and voided rounds are immutable'); END;
CREATE TABLE IF NOT EXISTS round_scope (
  scope_id TEXT PRIMARY KEY,
  round_id TEXT NOT NULL REFERENCES inventory_round(round_id) ON DELETE RESTRICT,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('location', 'category', 'custom')),
  scope_ref TEXT,
  label TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'open', 'paused', 'completed', 'needs_review')),
  location_id TEXT REFERENCES location(location_id) ON DELETE RESTRICT,
  category_id TEXT REFERENCES category(category_id) ON DELETE RESTRICT,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  verified_by TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_round_scope_round ON round_scope(round_id, status);

CREATE TABLE IF NOT EXISTS round_product_coverage (
  coverage_id TEXT PRIMARY KEY,
  round_id TEXT NOT NULL REFERENCES inventory_round(round_id) ON DELETE RESTRICT,
  scope_id TEXT NOT NULL REFERENCES round_scope(scope_id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL REFERENCES product(product_id) ON DELETE RESTRICT,
  location_id TEXT REFERENCES location(location_id) ON DELETE RESTRICT,
  coverage_state TEXT NOT NULL CHECK (coverage_state IN ('unseen', 'partial', 'complete', 'needs_review')),
  counted_quantity_units INTEGER NOT NULL DEFAULT 0 CHECK (counted_quantity_units >= 0),
  is_unassigned INTEGER NOT NULL DEFAULT 0 CHECK (is_unassigned IN (0, 1)),
  verified_complete INTEGER NOT NULL DEFAULT 0 CHECK (verified_complete IN (0, 1)),
  evidence_json TEXT NOT NULL DEFAULT '{}',
  verified_by TEXT,
  verified_at TEXT,
  updated_at TEXT NOT NULL,
  CHECK (is_unassigned = 0 OR location_id IS NULL),
  CHECK (is_unassigned = 0 OR verified_complete = 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_round_coverage_scope_location
  ON round_product_coverage(round_id, scope_id, product_id, COALESCE(location_id, ''));
CREATE INDEX IF NOT EXISTS idx_round_coverage_product ON round_product_coverage(round_id, product_id, coverage_state);

CREATE TABLE IF NOT EXISTS count_event (
  event_id TEXT PRIMARY KEY,
  round_id TEXT NOT NULL REFERENCES inventory_round(round_id) ON DELETE RESTRICT,
  scope_id TEXT NOT NULL REFERENCES round_scope(scope_id) ON DELETE RESTRICT,
  product_id TEXT REFERENCES product(product_id) ON DELETE RESTRICT,
  barcode_raw TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('scan', 'append', 'set-total', 'confirm-zero', 'reverse', 'restore', 'location-delete', 'location-restore')),
  quantity_units INTEGER NOT NULL CHECK (quantity_units >= 0),
  location_id TEXT REFERENCES location(location_id) ON DELETE RESTRICT,
  original_event_id TEXT REFERENCES count_event(event_id) ON DELETE RESTRICT,
  request_id TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'confirmed' CHECK (review_status IN ('confirmed', 'pending', 'rejected')),
  pending_reason TEXT,
  occurred_at TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  CHECK ((event_type != 'reverse') OR original_event_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_count_event_round_product ON count_event(round_id, product_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_count_event_barcode ON count_event(barcode_raw);
CREATE INDEX IF NOT EXISTS idx_count_event_original ON count_event(original_event_id);
CREATE TRIGGER IF NOT EXISTS trg_count_event_no_update BEFORE UPDATE ON count_event
  BEGIN SELECT RAISE(ABORT, 'count events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_count_event_no_delete BEFORE DELETE ON count_event
  BEGIN SELECT RAISE(ABORT, 'count events are append-only'); END;
CREATE TABLE IF NOT EXISTS unmatched_resolution_event (
  resolution_id TEXT PRIMARY KEY,
  count_event_id TEXT NOT NULL REFERENCES count_event(event_id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL REFERENCES product(product_id) ON DELETE RESTRICT,
  request_id TEXT NOT NULL UNIQUE,
  identity_fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_unmatched_resolution_event ON unmatched_resolution_event(count_event_id, created_at);

CREATE TABLE IF NOT EXISTS service_count_event (
  event_id TEXT PRIMARY KEY,
  round_id TEXT NOT NULL REFERENCES inventory_round(round_id) ON DELETE RESTRICT,
  product_id TEXT REFERENCES product(product_id) ON DELETE RESTRICT,
  barcode_raw TEXT NOT NULL,
  quantity_units INTEGER NOT NULL CHECK (quantity_units >= 0),
  request_id TEXT NOT NULL,
  review_status TEXT NOT NULL CHECK (review_status IN ('confirmed', 'pending', 'rejected')),
  recorded_at TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS business_event (
  event_id TEXT PRIMARY KEY,
  round_id TEXT REFERENCES inventory_round(round_id) ON DELETE RESTRICT,
  scope_id TEXT REFERENCES round_scope(scope_id) ON DELETE RESTRICT,
  product_id TEXT REFERENCES product(product_id) ON DELETE RESTRICT,
  barcode_raw TEXT,
  event_type TEXT NOT NULL CHECK (event_type IN ('sale', 'hold', 'return', 'receipt', 'transfer-in', 'transfer-out', 'loss', 'other', 'reverse')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'void', 'superseded')),
  quantity_units INTEGER NOT NULL CHECK (quantity_units >= 0),
  source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type = 'manual'),
  source_document_key TEXT,
  related_event_id TEXT REFERENCES business_event(event_id) ON DELETE RESTRICT,
  reverses_event_id TEXT REFERENCES business_event(event_id) ON DELETE RESTRICT,
  physical_at TEXT,
  ledger_at TEXT,
  recorded_at TEXT NOT NULL,
  is_in_count_projection INTEGER NOT NULL DEFAULT 0 CHECK (is_in_count_projection IN (0, 1)),
  location_id TEXT REFERENCES location(location_id) ON DELETE RESTRICT,
  pending_reason TEXT,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  request_id TEXT NOT NULL,
  CHECK ((event_type != 'sale') OR related_event_id IS NULL OR related_event_id != event_id),
  CHECK ((event_type != 'hold') OR related_event_id IS NULL),
  CHECK ((event_type != 'reverse') OR reverses_event_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_business_event_document
  ON business_event(source_document_key) WHERE source_document_key IS NOT NULL AND status = 'confirmed';
CREATE UNIQUE INDEX IF NOT EXISTS uq_sale_from_hold
  ON business_event(related_event_id) WHERE event_type = 'sale' AND related_event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_business_event_round_product ON business_event(round_id, product_id, status);
CREATE INDEX IF NOT EXISTS idx_business_event_related ON business_event(related_event_id);
CREATE INDEX IF NOT EXISTS idx_business_event_reverses ON business_event(reverses_event_id);
CREATE TABLE IF NOT EXISTS location_transfer_event (
  event_id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  product_id TEXT NOT NULL REFERENCES product(product_id) ON DELETE RESTRICT,
  from_location_id TEXT REFERENCES location(location_id) ON DELETE RESTRICT,
  to_location_id TEXT REFERENCES location(location_id) ON DELETE RESTRICT,
  physical_qty_units INTEGER NOT NULL CHECK (physical_qty_units > 0),
  round_id TEXT REFERENCES inventory_round(round_id) ON DELETE RESTRICT,
  scope_id TEXT REFERENCES round_scope(scope_id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  CHECK (from_location_id IS NOT to_location_id)
);
CREATE INDEX IF NOT EXISTS idx_location_transfer_product ON location_transfer_event(product_id, created_at);

CREATE TABLE IF NOT EXISTS review_event (
  review_id TEXT PRIMARY KEY,
  round_id TEXT NOT NULL REFERENCES inventory_round(round_id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL REFERENCES product(product_id) ON DELETE RESTRICT,
  event_id TEXT,
  review_status TEXT NOT NULL CHECK (review_status IN ('pending', 'approved', 'rejected', 'invalidated')),
  evidence_revision INTEGER NOT NULL CHECK (evidence_revision >= 0),
  evidence_hash TEXT NOT NULL,
  review_fingerprint TEXT NOT NULL DEFAULT '',
  mark TEXT,
  tags_json TEXT NOT NULL DEFAULT '[]',
  note TEXT,
  reviewer TEXT NOT NULL,
  created_at TEXT NOT NULL,
  request_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_review_event_round_product ON review_event(round_id, product_id, created_at);
CREATE TABLE IF NOT EXISTS note_event (
  note_id TEXT PRIMARY KEY,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('product', 'round', 'business-event', 'coverage', 'category')),
  scope_id TEXT NOT NULL,
  note_text TEXT NOT NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  supersedes_note_id TEXT REFERENCES note_event(note_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_note_scope ON note_event(scope_type, scope_id, created_at);

CREATE TABLE IF NOT EXISTS inventory_balance (
  product_id TEXT PRIMARY KEY REFERENCES product(product_id) ON DELETE RESTRICT,
  quantity_units INTEGER NOT NULL CHECK (quantity_units >= 0),
  state TEXT NOT NULL CHECK (state IN ('confirmed', 'import-reference', 'pending-review')),
  source_round_id TEXT REFERENCES inventory_round(round_id) ON DELETE RESTRICT,
  source_snapshot_id TEXT REFERENCES ledger_snapshot(snapshot_id) ON DELETE RESTRICT,
  confirmed_at TEXT,
  updated_at TEXT NOT NULL,
  pending_reason TEXT
);
CREATE TABLE IF NOT EXISTS inventory_balance_event (
  balance_event_id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES product(product_id) ON DELETE RESTRICT,
  round_id TEXT REFERENCES inventory_round(round_id) ON DELETE RESTRICT,
  previous_quantity_units INTEGER CHECK (previous_quantity_units IS NULL OR previous_quantity_units >= 0),
  new_quantity_units INTEGER NOT NULL CHECK (new_quantity_units >= 0),
  event_type TEXT NOT NULL CHECK (event_type IN ('initial-import-reference', 'round-finish-sync', 'manual-adjustment', 'restore')),
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_balance_event_product ON inventory_balance_event(product_id, created_at);
CREATE TABLE IF NOT EXISTS stock_adjustment_event (
  event_id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  product_id TEXT NOT NULL REFERENCES product(product_id) ON DELETE RESTRICT,
  location_id TEXT REFERENCES location(location_id) ON DELETE RESTRICT,
  delta_units INTEGER NOT NULL CHECK (delta_units != 0),
  previous_quantity_units INTEGER NOT NULL CHECK (previous_quantity_units >= 0),
  new_quantity_units INTEGER NOT NULL CHECK (new_quantity_units >= 0),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stock_adjustment_product ON stock_adjustment_event(product_id, created_at);

CREATE TABLE IF NOT EXISTS round_snapshot (
  round_id TEXT PRIMARY KEY REFERENCES inventory_round(round_id) ON DELETE RESTRICT,
  frozen_revision INTEGER NOT NULL CHECK (frozen_revision >= 0),
  frozen_at TEXT NOT NULL,
  round_payload_json TEXT NOT NULL,
  summary_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS round_snapshot_item (
  round_id TEXT NOT NULL REFERENCES round_snapshot(round_id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL REFERENCES product(product_id) ON DELETE RESTRICT,
  ledger_quantity_milli INTEGER NOT NULL CHECK (ledger_quantity_milli >= 0),
  expected_quantity_milli INTEGER,
  counted_quantity_units INTEGER CHECK (counted_quantity_units IS NULL OR counted_quantity_units >= 0),
  coverage_state TEXT NOT NULL CHECK (coverage_state IN ('unseen', 'partial', 'complete', 'needs_review', 'service', 'unknown')),
  difference_quantity_milli INTEGER,
  review_state TEXT NOT NULL,
  stock_sync_state TEXT NOT NULL CHECK (stock_sync_state IN ('synced', 'preserved-pending', 'service-excluded', 'unknown-code-pending', 'not-in-scope')),
  retail_price_cents INTEGER,
  cost_price_cents INTEGER,
  currency_code TEXT,
  product_fields_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY(round_id, product_id)
);
CREATE TRIGGER IF NOT EXISTS trg_round_snapshot_no_update BEFORE UPDATE ON round_snapshot
  BEGIN SELECT RAISE(ABORT, 'round snapshots are immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_round_snapshot_no_delete BEFORE DELETE ON round_snapshot
  BEGIN SELECT RAISE(ABORT, 'round snapshots are immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_round_snapshot_item_no_update BEFORE UPDATE ON round_snapshot_item
  BEGIN SELECT RAISE(ABORT, 'round snapshot items are immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_round_snapshot_item_no_delete BEFORE DELETE ON round_snapshot_item
  BEGIN SELECT RAISE(ABORT, 'round snapshot items are immutable'); END;

CREATE TABLE IF NOT EXISTS backup_event (
  backup_id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL,
  file_sha256 TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 0),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS export_event (
  export_id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  export_kind TEXT NOT NULL CHECK (export_kind IN ('round-summary', 'round-workbook', 'stock', 'ledger')),
  round_id TEXT,
  source_revision INTEGER NOT NULL CHECK (source_revision >= 0),
  file_name TEXT NOT NULL,
  file_sha256 TEXT,
  created_at TEXT NOT NULL
);
`;

module.exports = {
  version: 1,
  name: 'initial-inventory-schema',
  up(db) {
    db.exec(INITIAL_SCHEMA);
  }
};
