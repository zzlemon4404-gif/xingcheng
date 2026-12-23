'use strict';

// 用户明确要求：取消编辑密码锁，编辑始终可用（仅保留接口形状，不再拦截任何命令）。
const PROTECTED_COMMANDS = new Set();

function createPermissionService() {
  const status = () => ({ unlocked: true, hasPassword: false });
  return {
    status,
    isUnlocked: () => true,
    assert() {},
    editPermission() { return status(); }
  };
}

module.exports = { PROTECTED_COMMANDS, createPermissionService };
