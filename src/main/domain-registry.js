'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createDomainServices } = require('./domain-adapter');

function createDomainRegistry({ databaseManager, userDataPath, permissionService }) {
  const entry = path.join(__dirname, '..', 'domain', 'index.js');
  const adapterHandlers = createDomainServices({ databaseManager, userDataPath, permissionService });
  if (!fs.existsSync(entry) || !databaseManager?.db) return Object.freeze({ ...adapterHandlers });
  // Domain modules receive the private DB handle only inside the main process.
  const exported = require(entry);
  const handlers = typeof exported.createDomainServices === 'function'
    ? exported.createDomainServices({ databaseManager, userDataPath, permissionService })
    : exported;
  if (!handlers || typeof handlers !== 'object') throw new TypeError('src/domain/index.js must export domain handlers');
  return Object.freeze({ ...adapterHandlers, ...handlers });
}

module.exports = { createDomainRegistry };
