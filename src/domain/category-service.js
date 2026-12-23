'use strict';

const { randomUUID } = require('node:crypto');
const { CommandError } = require('../main/errors');
const { DEFAULT_L1_ORDER } = require('../main/migrations/007-category-lifecycle');

function cleanName(raw, field = 'name') {
  if (typeof raw !== 'string') throw new CommandError('VALIDATION', '分类名称必须是文本。', { field, retryable: false });
  const name = raw.trim();
  if (!name || name.length > 200 || /[\r\n]/.test(name)) {
    throw new CommandError('VALIDATION', '分类名称须为 1–200 个字符且不含换行。', { field, retryable: false });
  }
  return name;
}
function splitKeywords(value) {
  return Array.from(new Set(String(value || '').split(/[,，、;；|]/).map(w => w.trim()).filter(Boolean)));
}
function mergeKeywords(a, b) {
  return splitKeywords([splitKeywords(a).join(','), splitKeywords(b).join(',')].filter(Boolean).join(',')).join('，');
}
function getRow(db, id) {
  return id ? db.prepare('SELECT * FROM category WHERE category_id=?').get(id) || null : null;
}
function requireActive(db, id, label = '分类') {
  const row = getRow(db, id);
  if (!row || !row.is_active) throw new CommandError('NOT_FOUND', `${label}不存在或已停用，请刷新后重试。`, { field: 'categoryId', retryable: false });
  return row;
}
function assertValidParent(db, parentId, selfId) {
  if (parentId == null) return null;
  if (parentId === selfId) throw new CommandError('VALIDATION', '分类的上级不能是它自己。', { field: 'parentId', retryable: false });
  const parent = requireActive(db, parentId, '上一级分类');
  if (parent.parent_id !== null) throw new CommandError('VALIDATION', '二级分类只能移动到一级分类下（保持两级结构）。', { field: 'parentId', retryable: false });
  return parent;
}
function assertNoDupName(db, name, parentId, excludeId = '') {
  const dup = db.prepare(`SELECT category_id FROM category WHERE is_active=1 AND COALESCE(parent_id,'')=COALESCE(?,'') AND name=? AND category_id<>?`)
    .get(parentId ?? null, name, excludeId);
  if (dup) throw new CommandError('CONFLICT', `同级分类名称「${name}」已存在，请换一个名称。`, { field: 'name', retryable: false });
}
function insertSortOrderFor(db, parentId, name) {
  if (parentId != null) return nextSortOrder(db, parentId);
  const idx = DEFAULT_L1_ORDER.indexOf(name);
  if (idx === -1) return nextSortOrder(db, null);
  const siblings = db.prepare('SELECT name, sort_order AS so FROM category WHERE is_active=1 AND parent_id IS NULL ORDER BY sort_order, name').all();
  for (let i = idx - 1; i >= 0; i -= 1) {
    const prev = siblings.find(r => r.name === DEFAULT_L1_ORDER[i]);
    if (prev) return prev.so + 5;
  }
  for (let i = idx + 1; i < DEFAULT_L1_ORDER.length; i += 1) {
    const next = siblings.find(r => r.name === DEFAULT_L1_ORDER[i]);
    if (next) return next.so - 5;
  }
  return nextSortOrder(db, null);
}
function normalizeSiblingOrder(db, parentId) {
  const rows = db.prepare(`SELECT category_id FROM category WHERE is_active=1 AND COALESCE(parent_id,'')=COALESCE(?,'') ORDER BY sort_order, rowid`).all(parentId ?? null);
  const update = db.prepare('UPDATE category SET sort_order=? WHERE category_id=?');
  rows.forEach((row, index) => update.run((index + 1) * 10, row.category_id));
}
function nextSortOrder(db, parentId) {
  const m = db.prepare(`SELECT COALESCE(MAX(sort_order),0) AS m FROM category WHERE COALESCE(parent_id,'')=COALESCE(?,'')`).get(parentId ?? null)?.m ?? 0;
  return Number(m) + 10;
}
function pathOfRows(rows) {
  const byId = new Map(rows.map(r => [r.categoryId, r]));
  const map = new Map();
  for (const row of rows) {
    const chain = [];
    let cursor = row; const seen = new Set(); const names = [];
    while (cursor && !seen.has(cursor.categoryId)) {
      seen.add(cursor.categoryId);
      chain.unshift(cursor.categoryId);
      names.unshift(cursor.name);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : null;
    }
    map.set(row.categoryId, { path: names.length ? names.join('/') : null, chain, leafName: row.name });
  }
  return map;
}
function listActiveCategories(db) {
  const rows = db.prepare(`SELECT category_id AS categoryId, name, parent_id AS parentId, sort_order AS sortOrder,
    keywords, confirmed, source_name AS sourceName, auto_matched_to AS autoMatchedTo
    FROM category WHERE is_active = 1`).all();
  const sortFn = (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'zh-CN') || a.categoryId.localeCompare(b.categoryId);
  const l1 = rows.filter(r => !r.parentId).sort(sortFn);
  const ordered = [];
  for (const parent of l1) {
    ordered.push({ ...parent, path: parent.name });
    for (const child of rows.filter(r => r.parentId === parent.categoryId).sort(sortFn)) {
      ordered.push({ ...child, path: `${parent.name}/${child.name}` });
    }
  }
  const seen = new Set(ordered.map(r => r.categoryId));
  for (const orphan of rows.filter(r => !seen.has(r.categoryId)).sort(sortFn)) ordered.push({ ...orphan, path: orphan.name });
  return ordered;
}
function writeAudit(db, { requestId, categoryId, action, summary, details = {}, now }) {
  db.prepare('INSERT INTO category_change_log(request_id,category_id,action,summary,details_json,created_at) VALUES (?,?,?,?,?,?)')
    .run(requestId || null, categoryId || null, action, summary, JSON.stringify(details), now);
}
function touchProductMetadataPaths(db, pathMap, now) {
  const rows = db.prepare('SELECT product_id, category_id, metadata_json FROM product').all();
  const update = db.prepare('UPDATE product SET metadata_json=?, updated_at=? WHERE product_id=?');
  let touched = 0;
  for (const row of rows) {
    const info = row.category_id ? pathMap.get(row.category_id) : null;
    const nextPath = info ? info.path : null;
    let meta;
    try { meta = JSON.parse(row.metadata_json || '{}'); } catch { meta = {}; }
    if ((meta.categoryPath ?? null) === nextPath) continue;
    meta.categoryPath = nextPath;
    update.run(JSON.stringify(meta), now, row.product_id);
    touched += 1;
  }
  return touched;
}
function syncRoundCategoryState(db, round, context, now, persistRoundState) {
  if (!round || !['open', 'paused'].includes(round.state)) return false;
  const list = listActiveCategories(db);
  const pathMap = pathOfRows(list);
  round.categories = list.map(({ categoryId, name, parentId, sortOrder }) => ({ categoryId, name, parentId, sortOrder }));
  const dbProductCategory = new Map(db.prepare('SELECT product_id, category_id FROM product').all().map(row => [row.product_id, row.category_id || null]));
  for (const [pid, product] of Object.entries(round.products || {})) {
    if (dbProductCategory.has(pid)) product.categoryId = dbProductCategory.get(pid);
    else if (product.categoryId && !pathMap.has(product.categoryId)) product.categoryId = null;
    product.categoryPath = product.categoryId ? (pathMap.get(product.categoryId)?.path ?? null) : null;
  }
  for (const [keyPid, item] of Object.entries(round.ledgerItems || {})) {
    const pid = item.productId || keyPid;
    if (dbProductCategory.has(pid)) item.categoryId = dbProductCategory.get(pid);
    else if (item.categoryId && !pathMap.has(item.categoryId)) item.categoryId = null;
    item.categoryPath = item.categoryId ? (pathMap.get(item.categoryId)?.path ?? null) : null;
  }
  round.revision = (context?.revision ?? round.revision) + 1;
  persistRoundState(db, round, context);
  return true;
}

// 将源一级下的二级迁移到目标一级下；同名二级自动合并，绝不把二级提升成一级。
function relocateChildrenToL1(db, sourceL1, targetL1Id, now, details) {
  const children = db.prepare('SELECT * FROM category WHERE parent_id=? AND is_active=1 ORDER BY sort_order,name').all(sourceL1.category_id);
  const moved = [], merged = [];
  for (const child of children) {
    if (targetL1Id) {
      const sameName = db.prepare('SELECT * FROM category WHERE parent_id=? AND name=? AND is_active=1').get(targetL1Id, child.name);
      if (sameName) {
        const info = db.prepare('UPDATE product SET category_id=?, updated_at=? WHERE category_id=?').run(sameName.category_id, now, child.category_id);
        db.prepare('UPDATE category SET keywords=?, is_active=0, merged_into=?, auto_matched_to=NULL, updated_at=? WHERE category_id=?')
          .run(mergeKeywords(sameName.keywords, child.keywords), sameName.category_id, now, child.category_id);
        merged.push({ from: child.name, to: sameName.name, mergedProducts: info.changes });
      } else {
        db.prepare('UPDATE category SET parent_id=?, sort_order=?, updated_at=? WHERE category_id=?')
          .run(targetL1Id, nextSortOrder(db, targetL1Id), now, child.category_id);
        moved.push({ name: child.name, toParent: targetL1Id });
      }
    } else {
      // 删除一级且未指定迁移目标：子二级一并停用（不提升为一级），商品引用随后由主流程解除。
      db.prepare('UPDATE category SET is_active=0, merged_into=NULL, auto_matched_to=NULL, updated_at=? WHERE category_id=?').run(now, child.category_id);
    }
  }
  details.childrenMoved = moved;
  details.childrenMerged = merged;
  details.childrenDeactivated = targetL1Id ? 0 : children.length;
}

function applyCreate(db, payload, now, requestId) {
  const name = cleanName(payload.name);
  const parentId = payload.parentId ?? null;
  if (parentId != null) assertValidParent(db, parentId, null);
  assertNoDupName(db, name, parentId);
  const keywords = String(payload.keywords ?? '');
  if (keywords.length > 1000) throw new CommandError('VALIDATION', '关键词长度不能超过 1000。', { field: 'keywords', retryable: false });
  const sortOrder = Number.isSafeInteger(payload.sortOrder) ? payload.sortOrder : insertSortOrderFor(db, parentId, name);
  const confirmed = payload.confirmed === false ? 0 : 1;
  const categoryId = payload.categoryId && !getRow(db, payload.categoryId) ? payload.categoryId : null;
  const id = categoryId || `CAT-${randomUUID()}`;
  db.prepare(`INSERT INTO category(category_id,name,parent_id,sort_order,is_active,source_name,keywords,confirmed,created_at,updated_at)
    VALUES (?,?,?,?,1,'manual',?,?,?,?)`).run(id, name, parentId, sortOrder, keywords, confirmed, now, now);
  if (parentId === null && !Number.isSafeInteger(payload.sortOrder)) normalizeSiblingOrder(db, null);
  writeAudit(db, { requestId, categoryId: id, action: 'create', summary: `新增${parentId ? '二级' : '一级'}分类「${name}」`, details: { parentId, sortOrder, keywords }, now });
  return { categoryId: id, name, parentId, sortOrder };
}

function applyReorder(db, payload, now, requestId) {
  const parentId = payload.parentId ?? null;
  if (parentId != null) assertValidParent(db, parentId, null);
  if (!Array.isArray(payload.orderedIds) || !payload.orderedIds.length) {
    throw new CommandError('VALIDATION', '排序列表 orderedIds 不能为空。', { field: 'orderedIds', retryable: false });
  }
  const siblings = db.prepare(`SELECT category_id AS id, name FROM category WHERE is_active=1 AND COALESCE(parent_id,'')=COALESCE(?,'')`).all(parentId);
  const siblingMap = new Map(siblings.map(s => [s.id, s.name]));
  const uniqueIds = [...new Set(payload.orderedIds)];
  for (const id of uniqueIds) {
    if (!siblingMap.has(id)) throw new CommandError('CONFLICT', '拖拽排序的分类不属于当前层级或已停用，请刷新后重试。', { field: 'orderedIds', retryable: false });
  }
  const finalOrder = [...uniqueIds, ...siblings.map(s => s.id).filter(id => !uniqueIds.includes(id))];
  const update = db.prepare('UPDATE category SET sort_order=?, updated_at=? WHERE category_id=?');
  finalOrder.forEach((id, index) => update.run((index + 1) * 10, now, id));
  writeAudit(db, {
    requestId, categoryId: parentId, action: 'reorder',
    summary: `调整${parentId ? '二级' : '一级'}分类顺序：${finalOrder.map(id => siblingMap.get(id)).join(' → ')}`,
    details: { parentId, orderedIds: finalOrder }, now
  });
  return { reorderedCount: finalOrder.length, parentId };
}

function applyMerge(db, payload, now, requestId) {
  const source = requireActive(db, payload.categoryId, '待合并分类');
  const targetId = payload.targetCategoryId || payload.migrateToCategoryId;
  if (!targetId) throw new CommandError('VALIDATION', '合并必须指定目标分类。', { field: 'migrateToCategoryId', retryable: false });
  const target = requireActive(db, targetId, '合并目标分类');
  if (target.category_id === source.category_id) throw new CommandError('VALIDATION', '不能合并到分类自身。', { field: 'migrateToCategoryId', retryable: false });
  if (source.parent_id === null && target.parent_id !== null) {
    throw new CommandError('VALIDATION', '一级分类只能合并到另一个一级分类（保持两级结构）。', { field: 'migrateToCategoryId', retryable: false });
  }
  const details = {};
  // 若源二级挂的目标一级正是当前父级则也允许（例如合并同级重复二级）。
  const directInfo = db.prepare('UPDATE product SET category_id=?, updated_at=? WHERE category_id=?').run(target.category_id, now, source.category_id);
  if (source.parent_id === null) relocateChildrenToL1(db, source, target.category_id, now, details);
  const mergedKw = mergeKeywords(target.keywords, source.keywords);
  db.prepare('UPDATE category SET keywords=?, updated_at=? WHERE category_id=?').run(mergedKw, now, target.category_id);
  db.prepare('UPDATE category SET is_active=0, merged_into=?, auto_matched_to=NULL, updated_at=? WHERE category_id=?')
    .run(target.category_id, now, source.category_id);
  const summary = `合并分类「${source.name}」到「${target.name}」：迁移商品 ${directInfo.changes} 条${details.childrenMoved?.length ? `，迁移子分类 ${details.childrenMoved.length} 个` : ''}${details.childrenMerged?.length ? `，合并同名子分类 ${details.childrenMerged.length} 个` : ''}`;
  writeAudit(db, { requestId, categoryId: source.category_id, action: 'merge', summary, details: { ...details, targetId: target.category_id, movedProducts: directInfo.changes }, now });
  return { mergedInto: target.category_id, movedProducts: directInfo.changes, details };
}

function applyDelete(db, payload, now, requestId) {
  const current = requireActive(db, payload.categoryId, '待删除分类');
  const targetId = payload.migrateToCategoryId ?? null;
  const target = targetId ? requireActive(db, targetId, '迁移目标分类') : null;
  if (target && target.category_id === current.category_id) throw new CommandError('VALIDATION', '迁移目标不能是待删除分类本身。', { field: 'migrateToCategoryId', retryable: false });
  if (target && current.parent_id === null && target.parent_id !== null) {
    throw new CommandError('VALIDATION', '删除一级分类时，迁移目标请选择一级分类，以便承接其下级二级分类。', { field: 'migrateToCategoryId', retryable: false });
  }
  if (target && current.parent_id === null && target.parent_id === current.category_id) {
    throw new CommandError('VALIDATION', '迁移目标不能是待删除一级分类自己的子分类。', { field: 'migrateToCategoryId', retryable: false });
  }
  const details = { movedProducts: 0, migratedTo: target ? target.category_id : null };
  let directChanges = 0;
  if (current.parent_id === null) {
    // 删除一级：商品先按规则处理。子二级商品若子分类已迁走则保留商品在原二级上；若子分类被停用则一并解除/迁移。
    if (target) {
      const direct = db.prepare('UPDATE product SET category_id=?, updated_at=? WHERE category_id=?').run(target.category_id, now, current.category_id);
      directChanges += direct.changes;
      relocateChildrenToL1(db, current, target.category_id, now, details);
      // 同名合并的子分类商品已在 relocateChildrenToL1 内转入目标下的同名二级。
    } else {
      const childrenIds = db.prepare('SELECT category_id FROM category WHERE parent_id=? AND is_active=1').all(current.category_id).map(r => r.category_id);
      const direct = db.prepare('UPDATE product SET category_id=NULL, updated_at=? WHERE category_id=?').run(now, current.category_id);
      directChanges += direct.changes;
      for (const cid of childrenIds) {
        directChanges += db.prepare('UPDATE product SET category_id=NULL, updated_at=? WHERE category_id=?').run(now, cid).changes;
      }
      relocateChildrenToL1(db, current, null, now, details);
    }
  } else {
    directChanges += db.prepare('UPDATE product SET category_id=?, updated_at=? WHERE category_id=?').run(target ? target.category_id : null, now, current.category_id).changes;
  }
  details.movedProducts = directChanges;
  db.prepare('UPDATE category SET is_active=0, merged_into=?, auto_matched_to=NULL, updated_at=? WHERE category_id=?')
    .run(target ? target.category_id : null, now, current.category_id);
  const summary = target
    ? `删除分类「${current.name}」并将商品迁移到「${target.name}」（涉及商品 ${directChanges} 条）`
    : `删除分类「${current.name}」并解除商品品类引用（商品保留、未删，涉及商品 ${directChanges} 条）`;
  writeAudit(db, { requestId, categoryId: current.category_id, action: 'delete', summary, details, now });
  return { deleted: true, migratedTo: target ? target.category_id : null, movedProducts: directChanges, details };
}

function applyPatch(db, payload, now, requestId, applyKeywordRules) {
  const patch = payload.patch || {};
  if (!Object.keys(patch).length) throw new CommandError('VALIDATION', '请至少提交一项修改内容。', { field: 'patch', retryable: false });
  const current = requireActive(db, payload.categoryId, '分类');
  if (patch.isActive === false) throw new CommandError('VALIDATION', '停用分类请使用「删除并迁移」或「合并」，避免遗留商品引用。', { field: 'patch.isActive', retryable: false });
  const nextName = patch.name !== undefined ? cleanName(patch.name) : current.name;
  let nextParentId = current.parent_id;
  let sortOrder = patch.sortOrder !== undefined ? patch.sortOrder : current.sort_order;
  let confirmed = patch.confirmed !== undefined ? (patch.confirmed ? 1 : 0) : current.confirmed;
  if (!Number.isSafeInteger(sortOrder)) throw new CommandError('VALIDATION', 'sortOrder 必须为整数。', { field: 'sortOrder', retryable: false });

  if (patch.parentId !== undefined && (patch.parentId ?? null) !== current.parent_id) {
    if (current.parent_id === null && patch.parentId !== null) {
      throw new CommandError('VALIDATION', '一级分类不能移动到其它分类下（保持两级结构）；如需并入其它一级请使用「合并」。', { field: 'patch.parentId', retryable: false });
    }
    assertValidParent(db, patch.parentId ?? null, current.category_id);
    nextParentId = patch.parentId ?? null;
    sortOrder = Number.isSafeInteger(patch.sortOrder) ? patch.sortOrder : nextSortOrder(db, nextParentId);
    if (patch.confirmed === undefined && nextParentId !== null) confirmed = 1; // 人工移动二级即人工确认归属
  }
  assertNoDupName(db, nextName, nextParentId, current.category_id);
  const keywords = patch.keywords !== undefined ? String(patch.keywords) : (current.keywords || '');
  if (keywords.length > 1000) throw new CommandError('VALIDATION', '关键词长度不能超过 1000。', { field: 'keywords', retryable: false });

  const changes = [];
  if (nextName !== current.name) changes.push(`改名「${current.name}」→「${nextName}」`);
  if (nextParentId !== current.parent_id) changes.push(`移动上级 ${current.parent_id || '一级'} → ${nextParentId || '一级'}`);
  if (keywords !== (current.keywords || '')) changes.push('更新关键词');
  db.prepare('UPDATE category SET name=?,parent_id=?,sort_order=?,is_active=1,keywords=?,confirmed=?,updated_at=? WHERE category_id=?')
    .run(nextName, nextParentId, sortOrder, keywords, confirmed, now, current.category_id);

  let autoMatch = { matched: 0, conflicts: 0 };
  if (applyKeywordRules && (!nextParentId || patch.keywords !== undefined || patch.confirmed !== undefined || patch.name !== undefined)) {
    autoMatch = applyKeywordRules(db, now);
  }
  if (changes.length) {
    writeAudit(db, { requestId, categoryId: current.category_id, action: 'update', summary: changes.join('；'), details: { name: nextName, parentId: nextParentId, keywords }, now });
  }
  return { categoryId: current.category_id, name: nextName, parentId: nextParentId, autoMatch };
}

function applyUpdateCategory(db, { payload, context, now, round, persistRoundState, applyKeywordRules }) {
  const action = payload.action || 'update';
  const requestId = payload.requestId || context?.requestId || null;
  let result;
  if (action === 'create') result = applyCreate(db, payload, now, requestId);
  else if (action === 'reorder') result = applyReorder(db, payload, now, requestId);
  else if (action === 'merge') result = applyMerge(db, payload, now, requestId);
  else if (action === 'delete') result = applyDelete(db, payload, now, requestId);
  else result = applyPatch(db, payload, now, requestId, applyKeywordRules);

  if (action === 'create' && (!payload.keywords || !payload.keywords.trim())) {
    // 手工新增带默认关键词为空时不触发无关自动匹配；若指定了关键词则执行自动匹配。
  } else if (action === 'create' && payload.keywords && payload.keywords.trim() && applyKeywordRules) {
    result.autoMatch = applyKeywordRules(db, now);
  }

  const list = listActiveCategories(db);
  touchProductMetadataPaths(db, pathOfRows(list), now);
  const roundSynced = round ? syncRoundCategoryState(db, round, context, now, persistRoundState) : false;
  return { ok: true, action, ...result, roundSynced };
}

module.exports = {
  DEFAULT_L1_ORDER, listActiveCategories, pathOfRows, applyUpdateCategory, insertSortOrderFor, normalizeSiblingOrder
};
