'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { validateDatabase } = require('./database');
const { allEndpoints } = require('./mock-studio');

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function checkDatabase(state, description) {
  const errors = validateDatabase(state);
  if (errors.length) throw fail('PRODUCT_IMPORT_INVALID', description + '\n' + errors.slice(0, 30).join('\n'));
}

function planProductImport(current, products) {
  checkDatabase(current, 'Dữ liệu hiện tại chưa hợp lệ. Chưa nhập sản phẩm.');
  if (!Array.isArray(products) || !products.length) throw fail('PRODUCT_IMPORT_INVALID', 'File cần chứa một mảng sản phẩm không rỗng.');
  const ids = new Set();
  for (const product of products) {
    if (!product || typeof product !== 'object' || Array.isArray(product) || !Number.isSafeInteger(product.id) || product.id < 1 || ids.has(product.id)) {
      throw fail('PRODUCT_IMPORT_INVALID', 'Mỗi sản phẩm cần ID số nguyên dương, không trùng nhau.');
    }
    ids.add(product.id);
  }
  const next = structuredClone(current);
  const categories = new Map(current.categories.map((category) => [category.slug, category.id]));
  let categoryIdsAdded = 0;
  const incoming = products.map((original) => {
    const product = structuredClone(original);
    if (product.categoryId === undefined) {
      const shape = typeof product.shape === 'string' ? product.shape.normalize('NFC').trim().toLocaleLowerCase('vi') : '';
      const slug = ['chữ nhật', 'vuông'].includes(shape) ? 'square-rectangle' : shape === 'tròn' ? 'round' : 'aviator-other';
      if (!categories.has(slug)) throw fail('PRODUCT_IMPORT_INVALID', 'Thiếu danh mục ' + slug + '. Thêm categoryId hợp lệ vào sản phẩm trước khi nhập.');
      product.categoryId = categories.get(slug);
      categoryIdsAdded++;
    }
    return product;
  });
  const records = new Map(current.products.map((product) => [product.id, product]));
  let created = 0, updated = 0, unchanged = 0;
  for (const product of incoming) {
    if (!records.has(product.id)) created++;
    else if (isDeepStrictEqual(records.get(product.id), product)) unchanged++;
    else updated++;
    records.set(product.id, product);
  }
  next.products = [...records.values()].map((product) => structuredClone(product));
  const endpointChanges = [];
  const timestamp = new Date().toISOString();
  function updateEndpoint(currentEndpoint, changes, action) {
    if (Object.entries(changes).every(([key, value]) => currentEndpoint[key] === value)) return;
    const { history, ...snapshot } = currentEndpoint;
    const replacement = {
      ...structuredClone(currentEndpoint), ...changes, revision: currentEndpoint.revision + 1, updatedAt: timestamp,
      history: [{ id: randomUUID(), savedAt: timestamp, endpoint: structuredClone(snapshot) }, ...(history || [])].slice(0, 10)
    };
    next.mockStudio ??= { version: 1, endpoints: [] };
    const index = next.mockStudio.endpoints.findIndex((endpoint) => endpoint.id === replacement.id);
    if (index < 0) next.mockStudio.endpoints.push(replacement);
    else next.mockStudio.endpoints[index] = replacement;
    endpointChanges.push({ id: replacement.id, method: replacement.method, path: replacement.path, action });
  }
  const endpoints = allEndpoints(current);
  for (const id of ['native-products-list', 'native-products-detail']) {
    updateEndpoint(endpoints.find((endpoint) => endpoint.id === id), { mode: 'live', enabled: true }, 'live');
  }
  const importedPaths = new Set(incoming.map((product) => '/products/' + product.id));
  for (const endpoint of endpoints) {
    if (!endpoint.native && endpoint.enabled && endpoint.method === 'GET' && importedPaths.has(endpoint.path)) {
      updateEndpoint(endpoint, { enabled: false }, 'disable-mock');
    }
  }
  checkDatabase(next, 'Dữ liệu sau nhập chưa hợp lệ. Chưa ghi thay đổi.');
  return { state: next, summary: { sourceCount: incoming.length, created, updated, unchanged, total: next.products.length, categoryIdsAdded, endpointChanges } };
}

async function importProducts(store, products, { apply = false, backupDirectory, expectedRevision } = {}) {
  const snapshot = await store.load();
  if (expectedRevision !== undefined && String(expectedRevision) !== String(snapshot.revision)) {
    throw fail('PRODUCT_IMPORT_CONFLICT', 'Dữ liệu đã thay đổi từ lần kiểm tra. Chạy kiểm tra lại trước khi nhập.');
  }
  const plan = planProductImport(snapshot.state, products);
  const result = { summary: plan.summary, revision: String(snapshot.revision), applied: false };
  if (!apply || isDeepStrictEqual(snapshot.state, plan.state)) return result;
  if (typeof backupDirectory !== 'string' || !backupDirectory) throw fail('PRODUCT_IMPORT_BACKUP', 'Cần thư mục sao lưu trước khi ghi dữ liệu.');
  fs.mkdirSync(backupDirectory, { recursive: true });
  const directory = fs.mkdtempSync(path.join(path.resolve(backupDirectory), 'products-'));
  const backupFile = path.join(directory, 'before-import.json');
  const descriptor = fs.openSync(backupFile, 'wx', 0o600);
  try { fs.writeFileSync(descriptor, JSON.stringify(snapshot.state, null, 2) + '\n', 'utf8'); fs.fsyncSync(descriptor); }
  finally { fs.closeSync(descriptor); }
  fs.writeFileSync(path.join(directory, 'summary.json'), JSON.stringify({ namespace: store.namespace, revision: result.revision, summary: plan.summary }, null, 2) + '\n', { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  let committed;
  try { committed = await store.commit(snapshot.revision, plan.state); }
  catch {
    const error = fail('PRODUCT_IMPORT_UNCONFIRMED', 'Không xác nhận được lần ghi database. Kiểm tra dữ liệu trước khi chạy lại.');
    error.backupFile = backupFile;
    throw error;
  }
  if (!committed) {
    const error = fail('PRODUCT_IMPORT_CONFLICT', 'Dữ liệu vừa thay đổi ở nơi khác. Chưa áp dụng bản nhập này; chạy kiểm tra lại.');
    error.backupFile = backupFile;
    throw error;
  }
  return { ...result, applied: true, backupFile };
}

module.exports = { planProductImport, importProducts };
