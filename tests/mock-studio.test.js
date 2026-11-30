'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
process.env.NODE_ENV = 'test';
const { createApp } = require('../src/server');
const seedFile = path.join(__dirname, '..', 'seed', 'db.seed.json');
const endpointApi = '/admin-api/mock/endpoints';

async function startServer(dbFile) {
  const app = createApp({ dbFile, port: 0, host: '127.0.0.1', corsOrigins: [] });
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    async close() {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeIdleConnections();
      });
    }
  };
}

async function setup(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sunglasses-studio-'));
  const dbFile = path.join(directory, 'db.json');
  const original = await fs.readFile(seedFile, 'utf8');
  await fs.writeFile(dbFile, original);
  let running = await startServer(dbFile);
  const context = {
    dbFile, original, db: JSON.parse(original), baseUrl: running.baseUrl,
    async restart() {
      await running.close();
      running = await startServer(dbFile);
      this.baseUrl = running.baseUrl;
    },
    async request(route, method = 'GET', body, extraHeaders = {}) {
      const response = await fetch(`${this.baseUrl}${route}`, {
        method, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...extraHeaders },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000)
      });
      const raw = await response.text();
      let data;
      try { data = JSON.parse(raw); } catch { data = raw; }
      return { status: response.status, data, raw, headers: response.headers };
    },
    async stored() { return JSON.parse(await fs.readFile(dbFile, 'utf8')); }
  };
  t.after(async () => { await running.close(); await fs.rm(directory, { recursive: true, force: true }); });
  return context;
}

function configuration(overrides = {}) {
  return {
    name: 'Demo endpoint', method: 'GET', path: '/demo-response', mode: 'mock', enabled: true, delayMs: 0,
    responses: [{ id: 'success', name: 'Success', status: 200, headers: {}, body: { message: 'Hello' } }],
    defaultResponseId: 'success', ...overrides
  };
}

async function create(context, body = configuration()) {
  const response = await context.request(endpointApi, 'POST', body);
  assert.equal(response.status, 201, JSON.stringify(response.data));
  return response.data;
}

async function get(context, id) {
  const response = await context.request(`${endpointApi}/${id}`);
  assert.equal(response.status, 200, JSON.stringify(response.data));
  return response.data;
}

async function update(context, current, overrides, expected = 200) {
  const response = await context.request(`${endpointApi}/${current.id}`, 'PUT', { ...current, ...overrides });
  assert.equal(response.status, expected, JSON.stringify(response.data));
  return response.data;
}

test('studio lists live native endpoints without rewriting the runtime database', async (t) => {
  const context = await setup(t);
  const list = await context.request(endpointApi);
  assert.equal(list.status, 200);
  assert.equal(list.data.endpoints.length, 30);
  assert.ok(list.data.endpoints.every((entry) => entry.native && entry.mode === 'live' && entry.revision === 0));
  assert.ok(list.data.endpoints.every((entry) => !Object.hasOwn(entry, 'responses') && !Object.hasOwn(entry, 'history')));
  assert.deepEqual((await context.request('/products')).data, context.db.products);
  assert.deepEqual((await context.request('/products?q=Black')).data.map((item) => item.id), [1, 6]);
  const native = await get(context, 'native-products-list');
  assert.deepEqual(native.responses[0].body, context.db.products);
  assert.equal(await fs.readFile(context.dbFile, 'utf8'), context.original);
});

test('custom endpoints persist JSON responses, status, headers, delay and response variants', async (t) => {
  const context = await setup(t);
  let endpoint = await create(context, configuration({
    path: '/service-message', method: 'POST', delayMs: 140,
    responses: [
      { id: 'success', name: 'Created', status: 201, headers: { 'X-Demo': 'created' }, body: { nested: ['ok', 0, false, null] } },
      { id: 'failure', name: 'Unavailable', status: 503, headers: { 'Retry-After': '30' }, body: { error: 'Try again' } }
    ]
  }));
  const started = Date.now();
  const created = await context.request('/service-message', 'POST', { ignored: true });
  assert.equal(created.status, 201);
  assert.ok(Date.now() - started >= 110, 'Configured response delay should be observable over HTTP');
  assert.deepEqual(created.data, { nested: ['ok', 0, false, null] });
  assert.equal(created.headers.get('x-demo'), 'created');
  assert.match(created.headers.get('content-type'), /application\/json/);
  endpoint = await update(context, endpoint, { defaultResponseId: 'failure', delayMs: 0 });
  const failure = await context.request('/service-message', 'POST', {});
  assert.equal(failure.status, 503);
  assert.deepEqual(failure.data, { error: 'Try again' });
  assert.equal(failure.headers.get('retry-after'), '30');
  assert.equal((await context.request('/service-message')).status, 404);
  const disk = await fs.readFile(context.dbFile, 'utf8');
  await context.restart();
  assert.equal(await fs.readFile(context.dbFile, 'utf8'), disk);
  assert.deepEqual(await get(context, endpoint.id), endpoint);
  assert.equal((await context.request('/service-message', 'POST', {})).status, 503);
  assert.equal((await context.request(`${endpointApi}/${endpoint.id}`, 'DELETE')).status, 200);
  assert.equal((await context.request(`${endpointApi}/${endpoint.id}`)).status, 404);
  assert.equal((await context.request('/service-message', 'POST', {})).status, 404);
});

test('response bodies accept every JSON value and custom routes can be renamed or disabled', async (t) => {
  const context = await setup(t);
  let endpoint = await create(context);
  for (const body of [null, 'plain text', 42, false, [1, { arbitraryField: true }], { newShape: { count: 0 } }]) {
    endpoint = await update(context, endpoint, { responses: [{ ...endpoint.responses[0], body }] });
    assert.deepEqual((await context.request('/demo-response')).data, body);
  }
  endpoint = await update(context, endpoint, { path: '/renamed-response', method: 'PATCH', enabled: false });
  assert.equal((await context.request('/demo-response')).status, 404);
  assert.equal((await context.request('/renamed-response', 'PATCH', {})).status, 404);
  endpoint = await update(context, endpoint, { enabled: true });
  assert.deepEqual((await context.request('/renamed-response', 'PATCH', {})).data, { newShape: { count: 0 } });
});

test('native routes switch between mock and live while original resource data remains intact', async (t) => {
  const context = await setup(t);
  let endpoint = await get(context, 'native-products-list');
  endpoint = await update(context, endpoint, {
    mode: 'mock', responses: [{ id: 'mock', name: 'Custom catalog', status: 200, headers: {}, body: { items: [], total: 0 } }], defaultResponseId: 'mock'
  });
  assert.deepEqual((await context.request('/products')).data, { items: [], total: 0 });
  assert.deepEqual((await context.request('/products/1')).data, context.db.products[0]);
  assert.deepEqual((await context.stored()).products, context.db.products);
  endpoint = await update(context, endpoint, { mode: 'live' });
  assert.deepEqual((await context.request('/products')).data, context.db.products);
  await update(context, endpoint, { path: '/other-products' }, 400);
  await update(context, endpoint, { method: 'HEAD' }, 400);
  const post = await get(context, 'native-products-create');
  await update(context, post, { mode: 'mock', responses: [{ ...post.responses[0], body: { accepted: true } }] });
  assert.deepEqual((await context.request('/products', 'POST', { arbitrary: 'mock payload' })).data, { accepted: true });
  assert.deepEqual((await context.stored()).products, context.db.products);
  assert.equal((await context.request(`${endpointApi}/${endpoint.id}`, 'DELETE')).status, 200);
  assert.equal((await get(context, endpoint.id)).revision, 0);
  assert.equal((await get(context, endpoint.id)).mode, 'live');
  assert.deepEqual((await context.request('/products')).data, context.db.products);
});

test('dynamic routes substitute params and query values with static route precedence and method isolation', async (t) => {
  const context = await setup(t);
  const dynamic = await create(context, configuration({
    path: '/customers/:id', responses: [{ id: 'success', name: 'Customer', status: 200, headers: {}, body: {
      id: '{{params.id}}', greeting: 'Hello {{query.name}}', nested: ['{{params.id}}', '{{query.absent}}'], preserved: 7
    } }]
  }));
  assert.deepEqual((await context.request('/customers/A%20B?name=Mai')).data, {
    id: 'A B', greeting: 'Hello Mai', nested: ['A B', ''], preserved: 7
  });
  await create(context, configuration({ path: '/customers/me', responses: [{ id: 'success', name: 'Me', status: 200, headers: {}, body: { static: true } }] }));
  assert.deepEqual((await context.request('/customers/me')).data, { static: true });
  assert.equal((await context.request('/customers/me/extra')).status, 404);
  assert.equal((await context.request('/customers/A', 'POST', {})).status, 404);
  const post = await create(context, configuration({ path: '/customers/:key', method: 'POST' }));
  assert.equal((await context.request('/customers/A', 'POST', {})).status, 200);
  const duplicate = await context.request(endpointApi, 'POST', configuration({ path: '/customers/:other' }));
  assert.equal(duplicate.status, 409);
  await update(context, post, { method: 'GET' }, 409);
  assert.equal((await get(context, dynamic.id)).revision, 1);
});

test('invalid route, response and header configurations leave the complete file unchanged', async (t) => {
  const context = await setup(t);
  const before = await fs.readFile(context.dbFile, 'utf8');
  const invalid = [
    { path: 'missing-slash' }, { path: '/admin/hijack' }, { path: '/db' }, { path: '/mockStudio' },
    { path: '/users/:id/:id' }, { path: '/users/:constructor' }, { path: '/users?sort=name' },
    { path: '/users#fragment' }, { method: 'TRACE' }, { mode: 'live' }, { enabled: 'true' },
    { delayMs: -1 }, { delayMs: 10001 }, { delayMs: 1.5 }, { responses: [] },
    { defaultResponseId: 'missing' }, { name: '' }
  ];
  for (const overrides of invalid) {
    const result = await context.request(endpointApi, 'POST', configuration(overrides));
    assert.equal(result.status, 400, JSON.stringify(overrides));
    assert.equal(await fs.readFile(context.dbFile, 'utf8'), before);
  }
  const validResponse = configuration().responses[0];
  const responses = [
    { ...validResponse, status: 199 }, { ...validResponse, status: 600 },
    { ...validResponse, headers: { 'Content-Length': '100' } },
    { ...validResponse, headers: { 'Content-Encoding': 'gzip' } },
    { ...validResponse, headers: { 'Access-Control-Allow-Origin': '*' } },
    { ...validResponse, headers: { 'Set-Cookie': 'secret=value' } },
    { ...validResponse, headers: { 'X-Demo': 'unsafe\r\nInjected: yes' } },
    { ...validResponse, headers: { 'X-Demo': 5 } }
  ];
  const noBody = { ...validResponse }; delete noBody.body; responses.push(noBody);
  for (const response of responses) {
    assert.equal((await context.request(endpointApi, 'POST', configuration({ responses: [response] }))).status, 400);
    assert.equal(await fs.readFile(context.dbFile, 'utf8'), before);
  }
  assert.equal((await context.request(endpointApi, 'POST', configuration({ responses: [validResponse, validResponse] }))).status, 400);
  assert.equal((await context.request(endpointApi, 'POST', configuration({ path: '/products' }))).status, 409);
  assert.equal(await fs.readFile(context.dbFile, 'utf8'), before);
});

test('revision conflicts protect saved edits and bounded history can restore an earlier configuration', async (t) => {
  const context = await setup(t);
  let endpoint = await create(context);
  const first = structuredClone(endpoint);
  endpoint = await update(context, endpoint, { name: 'Second version', responses: [{ ...endpoint.responses[0], body: { version: 2 } }] });
  assert.equal(endpoint.revision, 2);
  assert.equal(endpoint.history.length, 1);
  assert.deepEqual(endpoint.history[0].endpoint.responses, first.responses);
  assert.ok(!Object.hasOwn(endpoint.history[0].endpoint, 'history'));
  const before = await fs.readFile(context.dbFile, 'utf8');
  await update(context, first, { name: 'Stale save' }, 409);
  assert.equal(await fs.readFile(context.dbFile, 'utf8'), before);
  const snapshot = endpoint.history[0].endpoint;
  endpoint = await update(context, endpoint, { ...snapshot, revision: endpoint.revision });
  assert.equal(endpoint.revision, 3);
  assert.equal(endpoint.name, first.name);
  assert.deepEqual((await context.request('/demo-response')).data, first.responses[0].body);
  for (let index = 0; index < 12; index++) endpoint = await update(context, endpoint, { name: `Saved version ${index}` });
  assert.equal(endpoint.history.length, 10);
  assert.equal(endpoint.history[0].endpoint.revision, endpoint.revision - 1);
  await context.restart();
  assert.deepEqual((await get(context, endpoint.id)).history, endpoint.history);
});

test('HEAD inherits GET response headers, explicit HEAD wins, and 204/205/304 have empty bodies', async (t) => {
  const context = await setup(t);
  let endpoint = await create(context, configuration({ path: '/head-demo', responses: [
    { id: 'success', name: 'GET result', status: 200, headers: { 'X-Method': 'get' }, body: { content: 'not in HEAD' } }
  ] }));
  const inherited = await context.request('/head-demo', 'HEAD');
  assert.equal(inherited.status, 200); assert.equal(inherited.raw, ''); assert.equal(inherited.headers.get('x-method'), 'get');
  await create(context, configuration({ path: '/head-demo', method: 'HEAD', responses: [
    { id: 'success', name: 'HEAD result', status: 202, headers: { 'X-Method': 'head' }, body: { ignored: true } }
  ] }));
  const explicit = await context.request('/head-demo', 'HEAD');
  assert.equal(explicit.status, 202); assert.equal(explicit.raw, ''); assert.equal(explicit.headers.get('x-method'), 'head');
  assert.equal((await context.request('/head-demo')).status, 200);
  for (const status of [204, 205, 304]) {
    endpoint = await update(context, endpoint, { responses: [{ ...endpoint.responses[0], status }] });
    const result = await context.request('/head-demo');
    assert.equal(result.status, status); assert.equal(result.raw, '');
  }
});

test('request logs are bounded, exclude request secrets and reset after restart', async (t) => {
  const context = await setup(t);
  const first = await create(context, configuration({ path: '/logged-request', method: 'POST' }));
  const second = await create(context, configuration({ path: '/other-log' }));
  for (let index = 0; index < 55; index++) {
    assert.equal((await context.request('/logged-request?token=private-query', 'POST', { password: 'private-body' }, { Authorization: 'Bearer private-header' })).status, 200);
  }
  const recent = (await context.request(`/admin-api/mock/logs/${first.id}`)).data.logs;
  assert.equal(recent.length, 50);
  assert.ok(recent.every((entry) => entry.endpointId === first.id && entry.path === '/logged-request' && entry.method === 'POST' && entry.status === 200 && entry.mode === 'mock'));
  assert.ok(recent.every((entry) => Number.isFinite(entry.durationMs) && !Number.isNaN(Date.parse(entry.createdAt))));
  assert.doesNotMatch(JSON.stringify(recent), /private-query|private-body|private-header|password|Authorization/);
  for (let index = 0; index < 160; index++) await context.request('/other-log');
  assert.equal((await context.request(`/admin-api/mock/logs/${first.id}`)).data.logs.length, 40);
  assert.equal((await context.request(`/admin-api/mock/logs/${second.id}`)).data.logs.length, 50);
  await context.restart();
  assert.deepEqual((await context.request(`/admin-api/mock/logs/${first.id}`)).data.logs, []);
});

test('studio metadata is private to management routes and malformed stored metadata fails startup safely', async (t) => {
  const context = await setup(t);
  await create(context);
  for (const route of ['/mockStudio', '/mockStudio/endpoints', '/db']) {
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      assert.equal((await context.request(route, method, method === 'GET' ? undefined : {})).status, 404);
    }
  }
  const stored = await context.stored();
  stored.mockStudio.endpoints[0].responses[0].headers = { 'Content-Length': '999' };
  await fs.writeFile(context.dbFile, JSON.stringify(stored));
  const before = await fs.readFile(context.dbFile, 'utf8');
  assert.throws(() => createApp({ dbFile: context.dbFile, corsOrigins: [] }), /Invalid database/);
  assert.equal(await fs.readFile(context.dbFile, 'utf8'), before);
});

test('failed studio persistence preserves saved endpoint configuration and all resource records', async (t) => {
  const context = await setup(t);
  const endpoint = await create(context);
  const before = await fs.readFile(context.dbFile, 'utf8');
  const replacement = t.mock.method(require('node:fs'), 'renameSync', () => { throw new Error('Simulated studio write failure'); });
  const logging = t.mock.method(console, 'error', () => {});
  try { await update(context, endpoint, { name: 'Unsaved name' }, 500); }
  finally { replacement.mock.restore(); logging.mock.restore(); }
  assert.equal(await fs.readFile(context.dbFile, 'utf8'), before);
  assert.deepEqual(await get(context, endpoint.id), endpoint);
  assert.deepEqual((await context.request('/products')).data, context.db.products);
});

test('data management aliases read and write validated real records while public endpoints serve mocks', async (t) => {
  const context = await setup(t);
  const schema = (await context.request('/admin-api/schema/products')).data;
  const savedSchema = await context.request('/admin-api/schema/products', 'PUT', {
    revision: schema.revision,
    fields: [...schema.fields, { name: 'brand', type: 'string', required: true, default: 'Default brand' }]
  });
  assert.equal(savedSchema.status, 200, JSON.stringify(savedSchema.data));
  const list = await get(context, 'native-products-list');
  await update(context, list, {
    mode: 'mock', responses: [{ ...list.responses[0], body: { marker: 'static catalog' } }]
  });
  const replace = await get(context, 'native-products-replace');
  await update(context, replace, {
    mode: 'mock', responses: [{ ...replace.responses[0], body: { marker: 'static write' } }]
  });
  assert.deepEqual((await context.request('/products')).data, { marker: 'static catalog' });
  const initial = await context.request('/admin-api/data/products');
  assert.equal(initial.status, 200); assert.equal(initial.data.length, context.db.products.length);
  assert.ok(initial.data.every((item) => item.brand === 'Default brand'));
  assert.deepEqual((await context.request('/admin-api/data/products?q=Black')).data.map((item) => item.id), [1, 6]);
  assert.equal((await context.request('/admin-api/data/products/1', 'HEAD')).status, 200);
  const first = (await context.request('/admin-api/data/products/1')).data;
  assert.deepEqual((await context.request('/products/1', 'PUT', { ignored: 'mock payload' })).data, { marker: 'static write' });
  assert.deepEqual((await context.request('/admin-api/data/products/1')).data, first);
  const replacement = { ...first, name: 'Edited through the real data dashboard' }; delete replacement.brand;
  const changed = await context.request('/admin-api/data/products/1', 'PUT', replacement);
  assert.equal(changed.status, 200, JSON.stringify(changed.data));
  assert.equal(changed.data.name, replacement.name); assert.equal(changed.data.brand, 'Default brand');
  const beforeInvalid = await fs.readFile(context.dbFile, 'utf8');
  for (const invalid of [{ brand: 42 }, { price: -1 }, { id: 999 }]) {
    assert.equal((await context.request('/admin-api/data/products/1', 'PATCH', invalid)).status, 400);
    assert.equal(await fs.readFile(context.dbFile, 'utf8'), beforeInvalid);
  }
  const newRecord = { ...first, name: 'Created through the real data dashboard' }; delete newRecord.id; delete newRecord.brand;
  const created = await context.request('/admin-api/data/products', 'POST', newRecord);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.brand, 'Default brand');
  const patched = await context.request(`/admin-api/data/products/${created.data.id}`, 'PATCH', { price: 123000 });
  assert.equal(patched.status, 200); assert.equal(patched.data.price, 123000);
  assert.equal((await context.request(`/admin-api/data/products/${created.data.id}`, 'DELETE')).status, 200);
  assert.equal((await context.request(`/admin-api/data/products/${created.data.id}`)).status, 404);
  for (const route of ['/admin-api/data/mockStudio', '/admin-api/data/products/1/nested']) {
    assert.equal((await context.request(route)).status, 404);
  }
  assert.deepEqual((await context.request('/products')).data, { marker: 'static catalog' });
  assert.deepEqual((await context.request('/products/1', 'PUT', {})).data, { marker: 'static write' });
  const stored = await context.stored();
  assert.equal(stored.products.length, context.db.products.length);
  assert.equal(stored.products[0].name, replacement.name);
  assert.deepEqual(stored.categories, context.db.categories);
  assert.equal(stored.mockStudio.endpoints.length, 2);
  const beforeRestart = await fs.readFile(context.dbFile, 'utf8');
  await context.restart();
  assert.equal(await fs.readFile(context.dbFile, 'utf8'), beforeRestart);
  assert.equal((await context.request('/admin-api/data/products/1')).data.name, replacement.name);
  assert.deepEqual((await context.request('/products')).data, { marker: 'static catalog' });
  assert.deepEqual((await context.request('/products/1', 'PUT', {})).data, { marker: 'static write' });
});

test('broad custom GET and HEAD routes respect reserved paths and more specific native routes', async (t) => {
  const context = await setup(t);
  for (const [method, status] of [['GET', 218], ['HEAD', 219]]) {
    await create(context, configuration({
      method, path: '/:section/:key', responses: [{
        id: 'success', name: 'Broad route', status, headers: { 'X-Catch-All': method }, body: { catchAll: true }
      }]
    }));
  }
  const ordinary = await context.request('/ordinary/item');
  assert.equal(ordinary.status, 218); assert.deepEqual(ordinary.data, { catchAll: true });
  const ordinaryHead = await context.request('/ordinary/item', 'HEAD');
  assert.equal(ordinaryHead.status, 219); assert.equal(ordinaryHead.headers.get('x-catch-all'), 'HEAD');
  assert.equal(ordinaryHead.raw, '');
  const nativeDetail = await context.request('/products/1');
  assert.equal(nativeDetail.status, 200); assert.deepEqual(nativeDetail.data, context.db.products[0]);
  const nativeHead = await context.request('/products/1', 'HEAD');
  assert.equal(nativeHead.status, 200); assert.equal(nativeHead.headers.get('x-catch-all'), null);
  assert.equal((await context.request('/products/999999', 'HEAD')).status, 404);
  for (const reserved of ['admin-api', 'admin', 'images', 'health', 'db', 'adminSchema', 'mockStudio']) {
    for (const spelling of [reserved, reserved.toUpperCase()]) {
      for (const method of ['GET', 'HEAD']) {
        const result = await context.request(`/${spelling}/missing-studio-test-route`, method);
        assert.equal(result.status, 404, `${method} ${spelling} must not be captured by a mock route`);
        assert.equal(result.headers.get('x-catch-all'), null);
      }
      assert.equal((await context.request(endpointApi, 'POST', configuration({ path: `/${spelling}/forbidden` }))).status, 400);
    }
  }
  assert.equal((await context.request('/admin-api/resources')).status, 200);
  assert.equal((await context.request('/admin/data.html')).status, 200);
  assert.deepEqual((await context.request('/health')).data, { status: 'ok' });
});
