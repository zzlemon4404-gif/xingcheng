'use strict';

const { CommandError } = require('./errors');

function isArchiveDeleted(db, archiveId) {
  return Boolean(db.prepare('SELECT 1 FROM archive_deletion WHERE archive_id = ?').get(archiveId));
}

function createArchiveService() {
  function deleteArchive(payload, context) {
    const { db } = context;
    const archive = db.prepare(`SELECT round.round_id
      FROM round_snapshot AS snapshot
      JOIN inventory_round AS round ON round.round_id = snapshot.round_id
      WHERE snapshot.round_id = ? AND round.status = 'completed'`).get(payload.archiveId);
    if (!archive || isArchiveDeleted(db, payload.archiveId)) {
      throw new CommandError('NOT_FOUND', '该历史归档不存在或已从历史记录移除。', { field: 'archiveId', retryable: false });
    }
    db.prepare('INSERT INTO archive_deletion(archive_id, request_id, deleted_at) VALUES (?, ?, ?)')
      .run(payload.archiveId, payload.requestId, context.now());
    return { archiveId: payload.archiveId, removedFromHistory: true };
  }
  return { deleteArchive };
}

module.exports = { createArchiveService, isArchiveDeleted };
