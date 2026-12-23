'use strict';

const { ERROR_CODES } = require('../contracts/index.ts');
const KNOWN_CODES = new Set(ERROR_CODES);
const RETRYABLE_CODES = new Set(['CONFLICT', 'STORAGE', 'UNAVAILABLE']);

class CommandError extends Error {
  constructor(code, message, options = {}) {
    super(message);
    this.name = 'CommandError';
    this.code = KNOWN_CODES.has(code) ? code : 'UNAVAILABLE';
    this.field = options.field;
    this.retryable = options.retryable ?? RETRYABLE_CODES.has(this.code);
  }
}

function errorPayload(error) {
  if (error instanceof CommandError) {
    return {
      code: error.code,
      message: error.message,
      ...(error.field ? { field: error.field } : {}),
      retryable: Boolean(error.retryable)
    };
  }
  return {
    code: 'STORAGE',
    message: '操作未能完成，数据未确认保存。请保留当前输入后重试。',
    retryable: true
  };
}

module.exports = { CommandError, errorPayload };
