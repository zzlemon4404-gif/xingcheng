'use strict';

const fs = require('node:fs');
const path = require('node:path');
const BetterSqlite3 = require('better-sqlite3');
const initialSchema = require('./migrations/001-initial-schema');
const archiveTombstoneSchema = require('./migrations/002-archive-tombstone');
const integerQuantityGuards = require('./migrations/003-integer-quantity-guards-and-finish-posting-index');
const ledgerPage = require('./migrations/004-ledger-page');
const ledgerIssueMatch = require('./migrations/005-ledger-issue-and-category-match');
const scanFlow = require('./migrations/006-scan-flow');
const categoryLifecycle = require('./migrations/007-category-lifecycle');
const MIGRATIONS = [initialSchema, archiveTombstoneSchema, integerQuantityGuards, ledgerPage, ledgerIssueMatch, scanFlow, categoryLifecycle];
const APPLICATION_ID = 0x53484953; // ASCII "SHIS"

function ensureDirectory(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function applyMigrations(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`);

  for (const migration of MIGRATIONS) {
    const alreadyApplied = db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?').get(migration.version);
    if (alreadyApplied) continue;

    const apply = db.transaction(() => {
      migration.up(db);
      db.prepare('INSERT INTO schema_migrations(version, name, applied_at) VALUES (?, ?, ?)')
        .run(migration.version, migration.name, new Date().toISOString());
      db.pragma(`user_version = ${migration.version}`);
    });
    apply.immediate();
  }
}

function openDatabase(filePath, options = {}) {
  if (!options.readonly) ensureDirectory(filePath);
  const db = new BetterSqlite3(filePath, {
    readonly: Boolean(options.readonly),
    fileMustExist: Boolean(options.fileMustExist),
    timeout: 5000
  });
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  if (!options.readonly) {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = FULL');
    const appId = Number(db.pragma('application_id', { simple: true }));
    if (appId !== 0 && appId !== APPLICATION_ID) {
      db.close();
      throw new Error('数据库文件不是羽落星城盘点格式');
    }
    if (appId === 0) db.pragma(`application_id = ${APPLICATION_ID}`);
    try {
      applyMigrations(db);
    } catch (error) {
      if (db.open) db.close();
      throw error;
    }
  }
  return db;
}

function getRevision(db) {
  const row = db.prepare("SELECT value FROM app_meta WHERE key = 'global_revision'").get();
  const revision = Number(row?.value ?? 0);
  return Number.isSafeInteger(revision) && revision >= 0 ? revision : 0;
}

function setRevision(db, revision) {
  if (!Number.isSafeInteger(revision) || revision < 0) throw new TypeError('revision 必须是非负安全整数');
  db.prepare("INSERT INTO app_meta(key, value) VALUES ('global_revision', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(String(revision));
}

class DatabaseManager {
  constructor(filePath) {
    this.filePath = path.resolve(filePath);
    this.db = openDatabase(this.filePath);
  }

  get revision() {
    return getRevision(this.db);
  }

  close() {
    if (this.db?.open) this.db.close();
  }

  reopen() {
    if (this.db?.open) this.db.close();
    this.db = openDatabase(this.filePath);
    return this.db;
  }
}

module.exports = {
  APPLICATION_ID,
  DatabaseManager,
  applyMigrations,
  getRevision,
  openDatabase,
  setRevision
};
