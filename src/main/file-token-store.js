'use strict';

const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { CommandError } = require('./errors');

class FileTokenStore {
  constructor({ maxBytes = 50 * 1024 * 1024, createId = randomUUID, now = () => Date.now() } = {}) {
    this.maxBytes = maxBytes;
    this.createId = createId;
    this.now = now;
    this.tokens = new Map();
  }

  register(filePath, kind, ownerId) {
    const resolved = path.resolve(filePath);
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) throw new CommandError('INVALID_FILE', '所选路径不是文件。');
    if (stat.size > this.maxBytes) throw new CommandError('FILE_TOO_LARGE', '文件超过允许大小（50 MB）。');
    const token = this.createId();
    this.tokens.set(token, { path: resolved, kind, ownerId, size: stat.size, createdAt: this.now() });
    this.prune();
    return { token, fileName: path.basename(resolved), sizeBytes: stat.size };
  }

  get(token, kind, ownerId) {
    const item = this.tokens.get(token);
    if (!item || item.kind !== kind || item.ownerId !== ownerId || this.now() - item.createdAt > 30 * 60 * 1000) {
      throw new CommandError('FILE_TOKEN_EXPIRED', '文件选择已过期，请重新选择。');
    }
    return { ...item };
  }

  consume(token, kind, ownerId) {
    const item = this.get(token, kind, ownerId);
    this.tokens.delete(token);
    return item;
  }

  revokeOwner(ownerId) {
    for (const [token, item] of this.tokens) if (item.ownerId === ownerId) this.tokens.delete(token);
  }

  prune() {
    const cutoff = this.now() - 30 * 60 * 1000;
    for (const [token, item] of this.tokens) if (item.createdAt < cutoff) this.tokens.delete(token);
  }
}

module.exports = { FileTokenStore };
