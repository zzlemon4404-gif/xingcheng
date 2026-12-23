'use strict';

// 02–05 共享编辑权限：只存在主进程内存，默认锁定，重启即锁定。密码只保存 scrypt 摘要。
const { randomBytes, scryptSync, timingSafeEqual } = require('node:crypto');
const { CommandError } = require('./errors');

const KEY = 'edit_password';
const PROTECTED_COMMANDS = new Set(['editLedger', 'updateProduct', 'updateCategory', 'adjustInventoryBalance', 'editScanEntry', 'reopenRound']);
const digest = (password, salt) => scryptSync(password, salt, 32);

function createPermissionService({ databaseManager }) {
  let unlocked = false;
  const stored = () => databaseManager.db.prepare('SELECT value FROM app_meta WHERE key=?').get(KEY)?.value ?? null;
  const save = password => {
    if (typeof password !== 'string' || password.length < 4) throw new CommandError('VALIDATION', '管理密码至少 4 位。', { field: 'password' });
    const salt = randomBytes(16);
    databaseManager.db.prepare('INSERT INTO app_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run(KEY, `${salt.toString('hex')}:${digest(password, salt).toString('hex')}`);
  };
  const matches = password => {
    const [salt, hash] = String(stored() || '').split(':');
    if (!hash || typeof password !== 'string') return false;
    return timingSafeEqual(digest(password, Buffer.from(salt, 'hex')), Buffer.from(hash, 'hex'));
  };
  const status = () => ({ unlocked, hasPassword: stored() !== null });

  return {
    status,
    isUnlocked: () => unlocked,
    assert(command) {
      if (PROTECTED_COMMANDS.has(command) && !unlocked) {
        throw new CommandError('PERMISSION', '当前是「仅查看」，请先用管理密码解锁为「可修改」。', { retryable: true });
      }
    },
    editPermission(payload) {
      if (payload.action === 'lock') unlocked = false;
      if (payload.action === 'unlock') {
        if (stored() === null) save(payload.password);
        else if (!matches(payload.password)) throw new CommandError('PERMISSION', '管理密码不正确。', { field: 'password', retryable: true });
        unlocked = true;
      }
      if (payload.action === 'change') {
        if (!matches(payload.password)) throw new CommandError('PERMISSION', '原管理密码不正确。', { field: 'password', retryable: true });
        save(payload.newPassword);
      }
      return status();
    }
  };
}

module.exports = { PROTECTED_COMMANDS, createPermissionService };
