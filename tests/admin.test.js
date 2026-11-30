'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
process.env.NODE_ENV = 'test';
const { createApp } = require('../src/server');
const seedFile = path.join(__dirname, '..', 'seed', 'db.seed.json');

async function startServer(dbFile) {
  const app = createApp({ dbFile, port: 0, host: '127.0.0.1', corsOrigins: ['http://localhost:5173'] });
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  let closed = false;
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    async close() {
      if (closed) return;
      closed = true;
      await new Promise((resolve, reject) => { server.close((error) => error ? reject(error) : resolve()); server.closeIdleConnections(); });
    }
  };
}

async function setup(t, mutateSeed = () => {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sunglasses-admin-'));
  const dbFile = path.join(directory, 'db.json');
  const db = JSON.parse(await fs.readFile(seedFile, 'utf8'));
  await mutateSeed(db);
  await fs.writeFile(dbFile, JSON.stringify(db, null, 2));
  let running = await startServer(dbFile);
  const context = {
    dbFile, db, baseUrl: running.baseUrl,
    async restart() { await running.close(); running = await startServer(dbFile); this.baseUrl = running.baseUrl; },
    async request(url, method = 'GET', body) {
      const response = await fetch(`${this.baseUrl}${url}`, {
        method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000)
      });
      const text = await response.text(); let data;
      try { data = JSON.parse(text); } catch { data = text; }
      return { status: response.status, data, headers: response.headers };
    },
    async stored() { return JSON.parse(await fs.readFile(dbFile, 'utf8')); }
  };
  t.after(async () => { await running.close(); await fs.rm(directory, { recursive: true, force: true }); });
  return context;
}

async function schema(context, resource = 'products') {
  const response = await context.request(`/admin-api/schema/${resource}`);
  assert.equal(response.status, 200); assert.equal(response.data.resource, resource);
  assert.ok(Array.isArray(response.data.fields)); return response.data;
}
async function save(context, current, fields, expected = 200) {
  const response = await context.request(`/admin-api/schema/${current.resource}`, 'PUT', { fields, revision: current.revision });
  assert.equal(response.status, expected, JSON.stringify(response.data)); return response;
}
async function template(context, resource = 'products') {
  const response = await context.request(`/admin-api/template/${resource}`);
  assert.equal(response.status, 200, JSON.stringify(response.data)); assert.equal(response.data.id, undefined); return response.data;
}
async function addBrand(context) {
  const current = await schema(context);
  await save(context, current, [...current.fields, { name: 'brand', type: 'string', required: true, default: 'Demo' }]);
  return schema(context);
}

test('admin page, local assets and resource counts are available', async (t) => {
  const context = await setup(t);
  const page = await context.request('/admin');
  assert.equal(page.status, 200); assert.match(page.data, /<html/i);
  for (const asset of ['admin.css', 'admin.js']) assert.equal((await context.request(`/admin/${asset}`)).status, 200);
  const response = await context.request('/admin-api/resources'); assert.equal(response.status, 200);
  for (const name of ['products', 'categories', 'banners', 'reviews', 'orders']) {
    const resource = response.data.resources.find((item) => item.name === name);
    assert.equal(resource.count, context.db[name].length); assert.equal(typeof resource.label, 'string');
  }
  for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) assert.equal((await context.request('/adminSchema', method)).status, 404);
});

test('core field definitions are locked and numeric IDs remain protected', async (t) => {
  const context = await setup(t); const current = await schema(context);
  assert.equal(current.revision, 0);
  for (const name of ['id', 'name', 'price']) assert.equal(current.fields.find((field) => field.name === name).locked, true);
  for (const fields of [
    current.fields.filter((f) => f.name !== 'name'),
    current.fields.map((f) => f.name === 'name' ? { ...f, name: 'title', previousName: 'name' } : f),
    current.fields.map((f) => f.name === 'price' ? { ...f, type: 'string' } : f),
    current.fields.map((f) => f.name === 'name' ? { ...f, required: false } : f)
  ]) await save(context, current, fields, 400);
  const body = await template(context);
  assert.equal((await context.request('/products', 'POST', { ...body, id: '123' })).status, 400);
});

test('required defaults migrate existing data and apply to new records without overriding false or zero', async (t) => {
  const context = await setup(t); let current = await addBrand(context);
  await save(context, current, [...current.fields,
    { name: 'activeDemo', type: 'boolean', required: true, default: false },
    { name: 'points', type: 'integer', required: true, default: 0 }
  ]);
  assert.ok((await context.request('/products')).data.every((p) => p.brand === 'Demo' && p.activeDemo === false && p.points === 0));
  const body = await template(context); delete body.brand; delete body.activeDemo; delete body.points;
  const created = await context.request('/products', 'POST', body); assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.brand, 'Demo'); assert.equal(created.data.activeDemo, false); assert.equal(created.data.points, 0);
  const patched = await context.request(`/products/${created.data.id}`, 'PATCH', { price: 456000 });
  assert.equal(patched.status, 200); assert.equal(patched.data.brand, 'Demo');
  assert.equal((await context.request('/products/1', 'PATCH', { brand: 42 })).status, 400);
});

test('custom field rename/delete migrates values and removed names cannot be reintroduced', async (t) => {
  const context = await setup(t); let current = await addBrand(context);
  await context.request('/products/1', 'PATCH', { brand: 'Existing brand' });
  await save(context, current, current.fields.map((f) => f.name === 'brand' ? { ...f, name: 'manufacturer', previousName: 'brand' } : f));
  let stored = await context.stored();
  assert.equal(stored.products[0].manufacturer, 'Existing brand'); assert.ok(stored.products.every((p) => !Object.hasOwn(p, 'brand')));
  assert.equal((await context.request('/products/1', 'PATCH', { brand: 'old' })).status, 400);
  current = await schema(context);
  await save(context, current, current.fields.filter((f) => f.name !== 'manufacturer'));
  stored = await context.stored(); assert.ok(stored.products.every((p) => !Object.hasOwn(p, 'manufacturer')));
  assert.equal((await context.request('/products/1', 'PATCH', { manufacturer: 'old' })).status, 400);
  await context.restart();
  assert.ok((await context.request('/products')).data.every((p) => !Object.hasOwn(p, 'manufacturer')));
});

test('changed defaults only fill absent values', async (t) => {
  const context = await setup(t); const current = await addBrand(context);
  await context.request('/products/1', 'PATCH', { brand: 'Custom value' });
  await save(context, current, current.fields.map((f) => f.name === 'brand' ? { ...f, default: 'New default' } : f));
  assert.equal((await context.request('/products/1')).data.brand, 'Custom value');
  assert.equal((await context.request('/products/2')).data.brand, 'Demo');
  const body = await template(context); delete body.brand;
  assert.equal((await context.request('/products', 'POST', body)).data.brand, 'New default');
});

test('invalid migrations, names and stale revisions preserve the complete runtime file', async (t) => {
  const context = await setup(t); let current = await schema(context);
  let before = await fs.readFile(context.dbFile, 'utf8');
  for (const field of [
    { name: 'requiredNote', type: 'string', required: true },
    { name: 'customFlag', type: 'boolean', required: true, default: 'yes' },
    ...['__proto__', 'constructor', 'prototype', 'bad-name', '1name'].map((name) => ({ name, type: 'string', required: false }))
  ]) {
    await save(context, current, [...current.fields, field], 400);
    assert.equal(await fs.readFile(context.dbFile, 'utf8'), before);
  }
  await save(context, current, [...current.fields, current.fields[0]], 400);
  const stale = current; current = await addBrand(context); before = await fs.readFile(context.dbFile, 'utf8');
  await save(context, current, current.fields.map((f) => f.name === 'brand' ? { ...f, type: 'integer', default: 1 } : f), 400);
  await save(context, current, current.fields.map((f) => f.name === 'brand' ? { ...f, name: 'sku', previousName: 'brand' } : f), 400);
  await save(context, stale, stale.fields, 409);
  assert.equal(await fs.readFile(context.dbFile, 'utf8'), before);
});

test('all supported custom field types are enforced through regular REST writes', async (t) => {
  const context = await setup(t); const current = await schema(context);
  const cases = [
    ['customText', 'string', 'hello', 12], ['customNumber', 'number', 1.5, '1.5'],
    ['customInteger', 'integer', 2, 2.5], ['customFlag', 'boolean', true, 'true'],
    ['customList', 'array', ['one'], {}], ['customObject', 'object', { note: 'ok' }, []],
    ['customDate', 'datetime', '2026-11-30T00:00:00.000Z', 'yesterday']
  ];
  await save(context, current, [...current.fields, ...cases.map(([name, type]) => ({ name, type, required: false }))]);
  for (const [name, , valid, invalid] of cases) {
    assert.equal((await context.request('/products/1', 'PATCH', { [name]: valid })).status, 200);
    assert.equal((await context.request('/products/1', 'PATCH', { [name]: invalid })).status, 400);
    assert.deepEqual((await context.request('/products/1')).data[name], valid);
  }
});

test('schema/defaults and migrated records persist after a new application instance', async (t) => {
  const context = await setup(t); const expected = await addBrand(context);
  const before = await fs.readFile(context.dbFile, 'utf8'); await context.restart();
  assert.equal(await fs.readFile(context.dbFile, 'utf8'), before);
  assert.deepEqual(await schema(context), expected);
  assert.ok((await context.request('/products')).data.every((p) => p.brand === 'Demo'));
  const body = await template(context); delete body.brand;
  assert.equal((await context.request('/products', 'POST', body)).data.brand, 'Demo');
});

test('templates create valid records even for empty products/orders resources', async (t) => {
  const context = await setup(t, (db) => { db.products = []; db.reviews = []; });
  const body = await template(context);
  assert.equal((await context.request('/products', 'POST', body)).status, 201);
  const order = await template(context, 'orders');
  assert.equal((await context.request('/orders', 'POST', order)).status, 201);
  assert.equal((await context.request('/admin-api/schema/unknown')).status, 404);
});

test('malformed stored schema fails startup without replacing data', async (t) => {
  const context = await setup(t); const stored = await context.stored();
  stored.adminSchema = { version: 1, resources: { products: { revision: 1, fields: [{ name: 'price', type: 'string', required: false }] } } };
  await fs.writeFile(context.dbFile, JSON.stringify(stored));
  assert.throws(() => createApp({ dbFile: context.dbFile, corsOrigins: [] }), /Invalid database/);
  assert.deepEqual(await context.stored(), stored);
});

test('same-origin browser admin writes work without adding the API origin to CORS_ORIGINS', async (t) => {
  const context = await setup(t); const current = await schema(context);
  const response = await fetch(`${context.baseUrl}/admin-api/schema/products`, {
    method: 'PUT', headers: { Origin: context.baseUrl, 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision: current.revision, fields: current.fields })
  });
  assert.equal(response.status, 200, await response.text());
});

test('a failed atomic file replacement leaves schema, records and disk unchanged', async (t) => {
  const context = await setup(t); const current = await schema(context);
  const before = await fs.readFile(context.dbFile, 'utf8');
  const originalRecords = (await context.request('/products')).data;
  const syncFs = require('node:fs');
  const replacement = t.mock.method(syncFs, 'renameSync', () => { throw new Error('Simulated volume write failure'); });
  const logging = t.mock.method(console, 'error', () => {});
  try {
    await save(context, current, [...current.fields, { name: 'brand', type: 'string', required: true, default: 'Demo' }], 500);
  } finally { replacement.mock.restore(); logging.mock.restore(); }
  assert.equal(await fs.readFile(context.dbFile, 'utf8'), before);
  assert.deepEqual(await schema(context), current);
  assert.deepEqual((await context.request('/products')).data, originalRecords);
});
