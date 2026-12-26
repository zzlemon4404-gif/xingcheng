'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const BetterSqlite3 = require('better-sqlite3');
const { AFFECTED_VIEWS_BY_COMMAND, MAX_BACKUP_BYTES } = require('../contracts/index.ts');
const { openDatabase, getRevision, setRevision, APPLICATION_ID } = require('./database');
const { CommandError } = require('./errors');

function sha256File(filePath) {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}
function verifyDatabase(filePath) {
  let db;
  try {
    db = new BetterSqlite3(filePath, { readonly: true, fileMustExist: true, timeout: 5000 });
    const appId = Number(db.pragma('application_id', { simple: true }));
    if (appId !== APPLICATION_ID) throw new CommandError('VALIDATION', '所选文件不是羽落星城盘点数据库备份。', { field: 'fileData', retryable: false });
    const hasMigrations = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get());
    const hasMeta = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'app_meta'").get());
    if (!hasMigrations || !hasMeta) throw new CommandError('VALIDATION', '备份文件缺少必要的数据库结构。', { field: 'fileData', retryable: false });
    if (db.pragma('integrity_check', { simple: true }) !== 'ok') throw new CommandError('VALIDATION', '备份完整性校验未通过。', { field: 'fileData', retryable: false });
    if (db.pragma('foreign_key_check').length) throw new CommandError('VALIDATION', '备份中的关联数据校验未通过。', { field: 'fileData', retryable: false });
    const format = db.prepare("SELECT value FROM app_meta WHERE key = 'data_format'").get()?.value;
    if (format !== 'shishu-v1') throw new CommandError('VALIDATION', '该备份版本暂不支持恢复。', { field: 'fileData', retryable: false });
    return { revision: getRevision(db) };
  } finally {
    if (db?.open) db.close();
  }
}
function requestSuffix(requestId) {
  return createHash('sha256').update(requestId).digest('hex').slice(0, 20);
}
function fileBytes(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  throw new CommandError('VALIDATION', '备份文件数据格式无效。', { field: 'fileData', retryable: false });
}
function sanitizeFileName(value) {
  const base = path.basename(String(value || 'backup.sqlite'));
  return base.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 180) || 'backup.sqlite';
}
function removeSqliteSidecars(filePath) {
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${filePath}${suffix}`;
    if (fs.existsSync(sidecar)) fs.rmSync(sidecar, { force: true });
  }
}

function createBackupService({ userDataPath, databaseManager }) {
  const backupDirectory = path.join(userDataPath, 'backups');
  const tempDirectory = path.join(userDataPath, 'restore-staging');
  fs.mkdirSync(backupDirectory, { recursive: true });
  fs.mkdirSync(tempDirectory, { recursive: true });

  async function writeRestorableBackup(destination) {
    if (!fs.existsSync(destination)) await databaseManager.db.backup(destination);
    if (fs.statSync(destination).size > MAX_BACKUP_BYTES) {
      fs.rmSync(destination, { force: true });
      throw new CommandError('STORAGE', '备份超出本版本可恢复的 128 MB 上限。未生成备份，当前数据库保持原样。', { retryable: false });
    }
    return verifyDatabase(destination);
  }

  async function createBackup(payload, context) {
    const suffix = requestSuffix(payload.requestId);
    const fileName = `shishu-backup-${suffix}.sqlite`;
    const backupPath = path.join(backupDirectory, fileName);
    const info = await writeRestorableBackup(backupPath);
    const digest = sha256File(backupPath);
    databaseManager.db.prepare(`INSERT OR IGNORE INTO backup_event(backup_id, request_id, file_name, file_sha256, revision, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .run(context.createId(), payload.requestId, fileName, digest, context.revision, context.now());
    return { ok: true, data: { fileName, filePath: backupPath, sha256: digest, sourceRevision: info.revision } };
  }

  async function restoreBackup(payload, context) {
    if (payload.confirmed !== true) throw new CommandError('VALIDATION', '恢复备份前需要确认。', { field: 'confirmed', retryable: false });
    const bytes = fileBytes(payload.fileData);
    if (bytes.length === 0 || bytes.length > MAX_BACKUP_BYTES) throw new CommandError('VALIDATION', '备份文件大小超出允许范围。', { field: 'fileData', retryable: false });

    const suffix = requestSuffix(payload.requestId);
    const sourceName = sanitizeFileName(payload.fileName);
    const sourcePath = path.join(tempDirectory, `source-${suffix}.sqlite`);
    const stagingPath = `${databaseManager.filePath}.restore-${suffix}.tmp`;
    const rollbackPath = path.join(backupDirectory, `pre-restore-${suffix}.sqlite`);
    const oldDatabasePath = `${databaseManager.filePath}.old-${suffix}`;
    const brokenPath = `${databaseManager.filePath}.failed-${suffix}`;
    fs.rmSync(sourcePath, { force: true });
    fs.writeFileSync(sourcePath, bytes, { flag: 'wx', mode: 0o600 });

    let stagedDb;
    let activeMoved = false;
    let installed = false;
    try {
      const sourceInfo = verifyDatabase(sourcePath);
      await writeRestorableBackup(rollbackPath);
      fs.rmSync(stagingPath, { force: true });
      fs.copyFileSync(sourcePath, stagingPath);

      stagedDb = openDatabase(stagingPath);
      const stagedRevision = getRevision(stagedDb);
      const nextRevision = Math.max(context.revision, stagedRevision) + 1;
      const data = {
        restored: true,
        sourceFileName: sourceName,
        preRestoreBackupFileName: path.basename(rollbackPath),
        restoredFromRevision: sourceInfo.revision
      };
      const response = {
        ok: true,
        requestId: payload.requestId,
        revision: nextRevision,
        affectedViews: [...AFFECTED_VIEWS_BY_COMMAND.restoreBackup],
        data
      };
      stagedDb.transaction(() => {
        setRevision(stagedDb, nextRevision);
        stagedDb.prepare(`INSERT INTO command_receipts(request_id, command, payload_hash, response_json, resulting_revision, created_at)
          VALUES (?, 'restoreBackup', ?, ?, ?, ?)`)
          .run(payload.requestId, context.payloadHash, JSON.stringify(response), nextRevision, context.now());
        stagedDb.prepare(`INSERT INTO audit_log(event_id, request_id, command, actor, details_json, created_at)
          VALUES (?, ?, 'restoreBackup', 'local-user', ?, ?)`)
          .run(context.createId(), payload.requestId, JSON.stringify({ sourceFileName: sourceName, restoredFromRevision: sourceInfo.revision }), context.now());
        stagedDb.prepare(`INSERT OR IGNORE INTO backup_event(backup_id, request_id, file_name, file_sha256, revision, created_at)
          VALUES (?, ?, ?, ?, ?, ?)`)
          .run(context.createId(), `restore-safety-${payload.requestId}`, path.basename(rollbackPath), sha256File(rollbackPath), context.revision, context.now());
      }).immediate();
      stagedDb.pragma('wal_checkpoint(TRUNCATE)');
      stagedDb.close();
      stagedDb = null;

      databaseManager.db.pragma('wal_checkpoint(TRUNCATE)');
      databaseManager.close();
      removeSqliteSidecars(databaseManager.filePath);
      fs.rmSync(oldDatabasePath, { force: true });
      fs.renameSync(databaseManager.filePath, oldDatabasePath);
      activeMoved = true;
      fs.renameSync(stagingPath, databaseManager.filePath);
      installed = true;
      databaseManager.reopen();
      fs.rmSync(oldDatabasePath, { force: true });
      removeSqliteSidecars(oldDatabasePath);
      return response;
    } catch (error) {
      if (stagedDb?.open) stagedDb.close();
      if (installed && databaseManager.db?.open) databaseManager.close();
      if (activeMoved && fs.existsSync(oldDatabasePath)) {
        if (fs.existsSync(databaseManager.filePath)) {
          fs.rmSync(brokenPath, { force: true });
          fs.renameSync(databaseManager.filePath, brokenPath);
          removeSqliteSidecars(databaseManager.filePath);
        }
        fs.renameSync(oldDatabasePath, databaseManager.filePath);
      }
      if (!databaseManager.db?.open) databaseManager.reopen();
      fs.rmSync(stagingPath, { force: true });
      fs.rmSync(brokenPath, { force: true });
      throw error;
    } finally {
      fs.rmSync(sourcePath, { force: true });
    }
  }

  return { createBackup, restoreBackup, verifyDatabase };
}

module.exports = { createBackupService, requestSuffix, sanitizeFileName, sha256File, verifyDatabase };
