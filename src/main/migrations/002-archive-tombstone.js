'use strict';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS inventory_round_state (
  round_id TEXT PRIMARY KEY REFERENCES inventory_round(round_id) ON DELETE RESTRICT,
  state_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS archive_deletion (
  archive_id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  deleted_at TEXT NOT NULL
);
CREATE VIEW IF NOT EXISTS visible_round_archive AS
  SELECT snapshot.round_id AS archive_id, snapshot.frozen_revision, snapshot.frozen_at,
         snapshot.round_payload_json, snapshot.summary_json, round.round_name,
         round.started_at, round.finished_at, round.ledger_snapshot_id
  FROM round_snapshot AS snapshot
  JOIN inventory_round AS round ON round.round_id = snapshot.round_id
  LEFT JOIN archive_deletion AS deleted ON deleted.archive_id = snapshot.round_id
  WHERE round.status = 'completed' AND deleted.archive_id IS NULL;
`;

module.exports = {
  version: 2,
  name: 'archive-tombstone-and-visible-history',
  up(db) {
    db.exec(SCHEMA);
  }
};
