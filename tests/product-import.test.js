'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
process.env.NODE_ENV = 'test';
const { planProductImport, importProducts } = require('../src/product-import');
const { validateDatabase } = require('../src/database');
const { allEndpoints } = require('../src/mock-studio');
const { getSchema } = require('../src/schema');
const { createNeonStore } = require('../src/neon-store');
const { createApp } = require('../src/server');

const seedFile = path.join(__dirname, '..', 'seed', 'db.seed.json');
async function seed() { return JSON.parse(await fs.readFile(seedFile, 'utf8')); }

function productsFor(current, count = 50) {
  const shapes = ['Chữ nhật', 'Vuông', 'Tròn', 'Phi công', 'Mắt mèo'];
  return Array.from({ length: count }, (_, index) => {
    const item = structuredClone(current.products[index % current.products.length]);
    delete item.categoryId;
    return { ...item, id: index + 1, name: 'Imported product ' + (index + 1),
      brand: 'Imported Brand', shape: shapes[index % shapes.length], gender: 'Unisex',
      frameType: 'Full frame', ratingAverage: 4.7, reviewCount: 1,
      reviewPreviews: [{ id: 101, rating: 5, comment: 'Đẹp và vừa vặn.', userName: 'Minh Anh', createdAt: '2026-11-25' }] };
  });
}

function memoryStore(original, revision = '7') {
  let state = structuredClone(original);
  let version = revision;
  const calls = { loads: 0, commits: [] };
  return {
    calls,
    async load() { calls.loads++; return { state: structuredClone(state), revision: version }; },
    async commit(expected, candidate) {
      calls.commits.push({ expected, state: structuredClone(candidate) });
      if (String(expected) !== String(version)) return false;
      state = structuredClone(candidate);
      version = (BigInt(version) + 1n).toString();
      return true;
    }
  };
}

async function temporary(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sunglasses-products-import-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

function mockEndpoint(id, method, route) {
  const endpoint = { id, native: false, name: 'Preserved ' + id, method, path: route,
    mode: 'mock', enabled: true, delayMs: 0, revision: 3, updatedAt: '2026-11-25T00:00:00.000Z',
    responses: [{ id: 'success', name: 'Saved response', status: 200, headers: { 'X-Original': 'yes' }, body: { oldMock: id } }],
    defaultResponseId: 'success', history: [] };
  const { history: _history, ...snapshot } = structuredClone(endpoint);
  endpoint.history.push({ id: 'history-' + id, savedAt: '2026-11-24T00:00:00.000Z', endpoint: snapshot });
  return endpoint;
}

function addOverrides(current) {
  const native = allEndpoints(current).filter((endpoint) => endpoint.id === 'native-products-list' || endpoint.id === 'native-products-detail');
  for (const endpoint of native) {
    endpoint.mode = 'mock';
    endpoint.enabled = false;
    endpoint.revision = 2;
    endpoint.responses[0].body = { oldMock: endpoint.id };
    const { history: _history, ...snapshot } = structuredClone(endpoint);
    endpoint.history = [{ id: 'history-' + endpoint.id, savedAt: '2026-11-24T00:00:00.000Z', endpoint: snapshot }];
  }
  current.mockStudio = { version: 1, endpoints: [...native,
    mockEndpoint('literal-one', 'GET', '/products/1'),
    mockEndpoint('literal-outside', 'GET', '/products/900'),
    mockEndpoint('custom-post', 'POST', '/products/1'),
    mockEndpoint('other-resource', 'GET', '/custom/message')] };
  assert.deepEqual(validateDatabase(current), []);
  return current;
}

test('product import maps missing categories by slug, replaces matching IDs and preserves unrelated records without mutating inputs', async () => {
  const current = await seed();
  current.products.push({ ...structuredClone(current.products[0]), id: 900, name: 'Outside import' });
  current.products[0].retiredField = 'must disappear when replaced';
  const source = productsFor(current);
  source[3].categoryId = 2;
  const original = structuredClone(current);
  const originalSource = structuredClone(source);
  const result = planProductImport(current, source);
  assert.deepEqual(result.summary, { sourceCount: 50, created: 26, updated: 24, unchanged: 0,
    total: 51, categoryIdsAdded: 49, endpointChanges: [] });
  assert.deepEqual(result.state.products.find((product) => product.id === 1), { ...source[0], categoryId: 1 });
  assert.equal(result.state.products.find((product) => product.id === 2).categoryId, 1);
  assert.equal(result.state.products.find((product) => product.id === 3).categoryId, 2);
  assert.equal(result.state.products.find((product) => product.id === 4).categoryId, 2, 'explicit existing category is retained');
  assert.equal(result.state.products.find((product) => product.id === 5).categoryId, 3);
  assert.deepEqual(result.state.products.find((product) => product.id === 900), current.products.at(-1));
  for (const key of ['categories', 'reviews', 'orders', 'banners']) assert.deepEqual(result.state[key], current[key]);
  assert.deepEqual(validateDatabase(result.state), []);
  assert.deepEqual(current, original);
  assert.deepEqual(source, originalSource);
});

test('category mapping resolves actual slugs rather than assuming fixed category IDs', async () => {
  const current = await seed();
  for (const category of current.categories) category.id += 100;
  for (const product of current.products) product.categoryId += 100;
  current.categories.reverse();
  const source = productsFor(current, 5);
  const result = planProductImport(current, source);
  assert.deepEqual(result.state.products.slice(0, 5).map((product) => product.categoryId), [101, 101, 102, 103, 103]);
  assert.deepEqual(validateDatabase(result.state), []);
});

test('import restores live native GET routes and disables conflicting literal mocks while retaining saved responses and history', async () => {
  const current = addOverrides(await seed());
  const original = structuredClone(current);
  const result = planProductImport(current, productsFor(current));
  const changed = new Set(result.summary.endpointChanges.map((entry) => entry.method + ' ' + entry.path));
  assert.deepEqual(changed, new Set(['GET /products', 'GET /products/:id', 'GET /products/1']));
  assert.ok(result.summary.endpointChanges.every((entry) => typeof entry.action === 'string' && entry.action.length > 0));
  for (const id of ['native-products-list', 'native-products-detail']) {
    const after = result.state.mockStudio.endpoints.find((endpoint) => endpoint.id === id);
    const before = current.mockStudio.endpoints.find((endpoint) => endpoint.id === id);
    assert.equal(after.mode, 'live');
    assert.equal(after.enabled, true);
    assert.deepEqual(after.responses, before.responses);
    assert.deepEqual(after.history.slice(1), before.history);
    const { history: _history, ...beforeSnapshot } = before;
    assert.deepEqual(after.history[0].endpoint, beforeSnapshot);
  }
  const disabled = result.state.mockStudio.endpoints.find((endpoint) => endpoint.id === 'literal-one');
  const beforeLiteral = current.mockStudio.endpoints.find((endpoint) => endpoint.id === 'literal-one');
  assert.equal(disabled.enabled, false);
  assert.deepEqual(disabled.responses, beforeLiteral.responses);
  assert.deepEqual(disabled.history.slice(1), beforeLiteral.history);
  const { history: _history, ...literalSnapshot } = beforeLiteral;
  assert.deepEqual(disabled.history[0].endpoint, literalSnapshot);
  for (const id of ['literal-outside', 'custom-post', 'other-resource']) {
    assert.deepEqual(result.state.mockStudio.endpoints.find((endpoint) => endpoint.id === id), current.mockStudio.endpoints.find((endpoint) => endpoint.id === id));
  }
  assert.deepEqual(current, original);
  assert.deepEqual(validateDatabase(result.state), []);
});

test('dry run reports the full plan without writing a backup or committing', async (t) => {
  const current = await seed();
  const source = productsFor(current);
  const store = memoryStore(current);
  const backupDirectory = await temporary(t);
  const result = await importProducts(store, source, { backupDirectory });
  assert.equal(result.applied, false);
  assert.equal(String(result.revision), '7');
  assert.equal(result.summary.created, 26);
  assert.equal(result.summary.updated, 24);
  assert.equal(result.backupFile, undefined);
  assert.equal(store.calls.commits.length, 0);
  assert.deepEqual(await fs.readdir(backupDirectory), []);
  assert.deepEqual((await store.load()).state, current);
});

test('apply creates a complete backup before exactly one commit and repeating an identical import is a no-op', async (t) => {
  const current = addOverrides(await seed());
  const source = productsFor(current);
  const store = memoryStore(current);
  const backupDirectory = await temporary(t);
  const commit = store.commit;
  let backupPresentDuringCommit = false;
  store.commit = async (revision, candidate) => {
    const files = await fs.readdir(backupDirectory);
    assert.equal(files.length, 1, 'backup must exist before persistent data changes');
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(backupDirectory, files[0], 'before-import.json'), 'utf8')), current);
    backupPresentDuringCommit = true;
    return commit(revision, candidate);
  };
  const applied = await importProducts(store, source, { apply: true, backupDirectory, expectedRevision: '7' });
  assert.equal(applied.applied, true);
  assert.equal(backupPresentDuringCommit, true);
  assert.equal(store.calls.commits.length, 1);
  assert.equal(String(store.calls.commits[0].expected), '7');
  assert.ok(applied.backupFile);
  assert.deepEqual(JSON.parse(await fs.readFile(applied.backupFile, 'utf8')), current);
  const persisted = await store.load();
  assert.equal(persisted.state.products.length, 50);
  const backups = await fs.readdir(backupDirectory);
  const repeated = await importProducts(store, source, { apply: true, backupDirectory, expectedRevision: persisted.revision });
  assert.equal(repeated.summary.created, 0);
  assert.equal(repeated.summary.updated, 0);
  assert.equal(repeated.summary.unchanged, 50);
  assert.equal(repeated.backupFile, undefined);
  assert.equal(store.calls.commits.length, 1);
  assert.deepEqual(await fs.readdir(backupDirectory), backups);
  assert.deepEqual(await store.load(), persisted);
});

test('invalid source records, duplicate IDs, missing categories and invalid existing state cannot partially import', async (t) => {
  const current = await seed();
  const source = productsFor(current);
  const backupDirectory = await temporary(t);
  const invalidCases = [null, {}, [null], [source[0], source[0]],
    [{ ...source[0], id: 0 }], [{ ...source[0], id: 1.5 }],
    [{ ...source[0], price: -1 }], [{ ...source[0], shortDescription: '' }],
    [{ ...source[0], categoryId: 9999 }]];
  for (const invalid of invalidCases) {
    const original = structuredClone(invalid);
    const store = memoryStore(current);
    await assert.rejects(importProducts(store, invalid, { apply: true, backupDirectory }));
    assert.equal(store.calls.commits.length, 0);
    assert.deepEqual((await store.load()).state, current);
    assert.deepEqual(invalid, original);
    assert.deepEqual(await fs.readdir(backupDirectory), []);
  }
  const withoutCategory = structuredClone(current);
  withoutCategory.categories.find((category) => category.slug === 'square-rectangle').slug = 'custom-square';
  assert.throws(() => planProductImport(withoutCategory, source));
  const corrupt = structuredClone(current);
  corrupt.products[0].price = -1;
  assert.throws(() => planProductImport(corrupt, source));
});

test('a stored custom schema is enforced instead of silently discarding imported fields', async () => {
  const current = await seed();
  const fields = getSchema('products', current).fields.filter((field) => !field.locked)
    .map(({ locked: _locked, ...field }) => field);
  current.adminSchema = { version: 1, resources: { products: { revision: 1, fields } } };
  assert.deepEqual(validateDatabase(current), []);
  const original = structuredClone(current);
  assert.throws(() => planProductImport(current, productsFor(current)));
  assert.deepEqual(current, original);
});

test('stale approval revisions and compare-and-swap conflicts never retry or overwrite newer data', async (t) => {
  const current = await seed();
  const source = productsFor(current);
  const backupDirectory = await temporary(t);
  const stale = memoryStore(current, '8');
  await assert.rejects(importProducts(stale, source, { apply: true, backupDirectory, expectedRevision: '7' }));
  assert.equal(stale.calls.commits.length, 0);
  assert.deepEqual(await fs.readdir(backupDirectory), []);
  const conflict = memoryStore(current);
  let attempts = 0;
  conflict.commit = async () => { attempts++; return false; };
  await assert.rejects(importProducts(conflict, source, { apply: true, backupDirectory, expectedRevision: '7' }));
  assert.equal(attempts, 1);
  assert.deepEqual((await conflict.load()).state, current);
});

test('one PostgreSQL commit survives fresh stores and serves imported list/detail routes instead of old mock responses', async (t) => {
  const postgres = new PGlite();
  await postgres.waitReady;
  t.after(() => postgres.close());
  const current = addOverrides(await seed());
  const source = productsFor(current);
  let updateCount = 0;
  const databaseNamespace = 'import_' + randomUUID().replaceAll('-', '');
  const query = async (sql, values) => {
    if (/^UPDATE public\.app_state /i.test(sql)) updateCount++;
    return (await postgres.query(sql, values)).rows;
  };
  const store = createNeonStore({ query, databaseNamespace, seedState: current });
  const original = await store.load();
  const backupDirectory = await temporary(t);
  const result = await importProducts(store, source, { apply: true, backupDirectory, expectedRevision: original.revision });
  assert.equal(result.applied, true);
  assert.equal(updateCount, 1);
  const freshStore = createNeonStore({ query, databaseNamespace });
  const persisted = await freshStore.load();
  assert.notEqual(String(persisted.revision), String(original.revision));
  assert.equal(persisted.state.products.length, 50);
  assert.deepEqual(JSON.parse(await fs.readFile(result.backupFile, 'utf8')), current);
  const app = createApp({ store: freshStore, dbFile: path.join(backupDirectory, 'never-created', 'db.json'),
    host: '127.0.0.1', port: 0, corsOrigins: [] });
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  const base = 'http://127.0.0.1:' + server.address().port;
  const list = await fetch(base + '/products', { signal: AbortSignal.timeout(15000) });
  assert.equal(list.status, 200);
  const rows = await list.json();
  assert.equal(rows.length, 50);
  for (const id of [1, 25, 50]) {
    const response = await fetch(base + '/products/' + id, { signal: AbortSignal.timeout(15000) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), persisted.state.products.find((product) => product.id === id));
  }
  const extra = await fetch(base + '/custom/message', { signal: AbortSignal.timeout(15000) });
  assert.deepEqual(await extra.json(), { oldMock: 'other-resource' });
  assert.equal(updateCount, 1, 'read requests must not write PostgreSQL');
  await assert.rejects(fs.stat(path.join(backupDirectory, 'never-created', 'db.json')), { code: 'ENOENT' });
});
