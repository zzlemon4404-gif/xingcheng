'use strict';

// Runtime values kept here only because the canonical TypeScript contract is
// consumed by the application build and is not directly require-able in CJS.
const ViewKey = Object.freeze(['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records']);
const ProductKind = Object.freeze(['physical', 'service', 'unknown']);

function success(data, revision = 0) {
  return { ok: true, data, revision };
}
function failure(code, message, revision = 0, details) {
  return {
    ok: false,
    error: { code, message, ...(details === undefined ? {} : { details }) },
    revision
  };
}

module.exports = { ProductKind, ViewKey, failure, success };
