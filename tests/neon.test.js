'use strict';

const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
process.env.NODE_ENV = 'test';
const { createNeonStore } = require('../src/neon-store');
const { createApp } = require('../src/server');

const ORIGIN = 'http://localhost:5173';
const endpointApi = '/admin-api/mock/endpoints';
let pg;
let seed;
const namespace = () => `test_${randomUUID().replaceAll('-', '')}`;
const query = async (text, params) => (await pg.query(text, params)).rows;
const storeFor = (databaseNamespace, options = {}) => createNeonStore({ query, databaseNamespace, ...options });

before(async () => {
  pg = new PGlite();
  await pg.waitReady;
  seed = JSON.parse(await fs.readFile(path.join(__dirname, '..', 'seed', 'db.seed.json'), 'utf8'));
});
after(async () => { if (pg) await pg.close(); });

async function startServer(t, store, options = {}) {
  // This directory deliberately has no database file. Neon mode must not create one.
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sunglasses-neon-'));
  const dbFile = path.join(directory, 'not-created', 'db.json');
  const app = createApp({ store, databaseUrl: 'postgresql://unused.invalid/test', databaseNamespace: namespace(), dbFile,
    port: 0, host: '127.0.0.1', corsOrigins: [ORIGIN], ...options });
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  let closed = false;
  const context = {
    baseUrl: `http://127.0.0.1:${server.address().port}`, dbFile,
    async close() {
      if (closed) return;
      closed = true;
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeIdleConnections();
      });
    },
    async request(route, method = 'GET', body, headers = {}) {
      const response = await fetch(this.baseUrl + route, {
        method,
        headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000)
      });
      const text = await response.text();
      let data;
      try { data = JSON.parse(text); } catch { data = text; }
      return { status: response.status, data, text, headers: response.headers };
    }
  };
  t.after(async () => { await context.close(); await fs.rm(directory, { recursive: true, force: true }); });
  return context;
}

function expect(result, status) {
  assert.equal(result.status, status, JSON.stringify(result.data));
  return result.data;
}

function endpointConfig(overrides = {}) {
  return {
    name: 'Persistent conditional mock', method: 'POST', path: '/neon-rule/:id', mode: 'mock', enabled: true, delayMs: 0,
    responses: [
      { id: 'fallback', name: 'Fallback', status: 200, headers: {}, body: { matched: false } },
      { id: 'matched', name: 'Matched', status: 202, headers: { 'X-Persisted': 'yes' }, body: { matched: true, id: '{{params.id}}' },
        rules: [{ id: 'rule-1', name: 'Gold customers', enabled: true, conditions: { operator: 'AND', conditions: [
          { source: 'body', property: 'user.tier', comparator: 'equal', value: 'gold' },
          { source: 'query', property: 'active', comparator: 'equal', value: 'true' }
        ] } }] }
    ], defaultResponseId: 'fallback', ...overrides
  };
}

test('PostgreSQL initialization seeds once; new store instances retain committed data', async () => {
  const name = namespace();
  const first = storeFor(name);
  const original = await first.load();
  assert.deepEqual(original.state, seed);
  const changed = structuredClone(original.state);
  changed.products[0].name = 'Stored in PostgreSQL';
  assert.equal(await first.commit(original.revision, changed), true);
  const alternateSeed = structuredClone(seed);
  alternateSeed.products[0].name = 'A different valid seed';
  const second = storeFor(name, { seedState: alternateSeed });
  const persisted = await second.load();
  assert.equal(persisted.state.products[0].name, 'Stored in PostgreSQL');
  assert.notEqual(String(persisted.revision), String(original.revision));
  persisted.state.products[0].name = 'Caller mutation';
  assert.equal((await first.load()).state.products[0].name, 'Stored in PostgreSQL');
});

test('SQL compare-and-swap rejects stale snapshots and never overwrites a newer commit', async () => {
  const store = storeFor(namespace());
  const snapshot = await store.load();
  const left = structuredClone(snapshot.state);
  const right = structuredClone(snapshot.state);
  left.products[0].name = 'Left wins';
  right.products[1].name = 'Right wins';
  const committed = await Promise.all([store.commit(snapshot.revision, left), store.commit(snapshot.revision, right)]);
  assert.deepEqual(committed.sort(), [false, true]);
  const actual = (await store.load()).state;
  assert.ok(actual.products[0].name === 'Left wins' || actual.products[1].name === 'Right wins');
  assert.ok(!(actual.products[0].name === 'Left wins' && actual.products[1].name === 'Right wins'));
  assert.equal(await store.commit(snapshot.revision, seed), false);
});

test('simultaneous initialization and separate namespaces preserve isolated seed snapshots', async () => {
  const one = namespace();
  const two = namespace();
  const [left, right] = await Promise.all([storeFor(one).load(), storeFor(one).load()]);
  assert.equal(String(left.revision), String(right.revision));
  const changed = structuredClone(left.state);
  changed.products[0].name = 'Only namespace one';
  assert.equal(await storeFor(one).commit(left.revision, changed), true);
  assert.deepEqual((await storeFor(two).load()).state, seed);
  assert.equal((await storeFor(one).load()).state.products[0].name, 'Only namespace one');
});

test('invalid database mutations are rejected before SQL commit and leave durable state intact', async () => {
  const store = storeFor(namespace());
  const before = await store.load();
  for (const mutate of [
    (state) => { state.products[0].price = -1; },
    (state) => { state.products[1].id = state.products[0].id; },
    (state) => { state.adminSchema = { version: 1, resources: { products: { revision: 1, fields: [{ name: 'price', type: 'string' }] } } }; },
    (state) => { state.mockStudio = { version: 1, endpoints: [{ id: 'invalid' }] }; }
  ]) {
    const invalid = structuredClone(before.state);
    mutate(invalid);
    await assert.rejects(store.commit(before.revision, invalid));
    assert.deepEqual(await store.load(), before);
  }
});

test('malformed loaded PostgreSQL JSON is refused instead of being reseeded', async () => {
  const name = namespace();
  const store = storeFor(name);
  const original = await store.load();
  // Corrupt the actual SQL row rather than mocking a SQL query result.
  await pg.query('UPDATE app_state SET state = $1::jsonb WHERE namespace = $2', [JSON.stringify({ products: 'broken' }), name]);
  await assert.rejects(store.load());
  await assert.rejects(storeFor(name).load());
  const rows = await query('SELECT state FROM app_state WHERE namespace = $1', [name]);
  assert.deepEqual(rows[0].state, { products: 'broken' });
  assert.ok(original.state.products.length > 0);
});

test('importState preserves local records and metadata and refuses an existing namespace', async () => {
  const name = namespace();
  const local = structuredClone(seed);
  local.products[0].name = 'Imported local data';
  const target = storeFor(name);
  await target.importState(local);
  assert.deepEqual((await storeFor(name).load()).state, local);
  await assert.rejects(target.importState(seed), { code: 'NEON_NAMESPACE_EXISTS' });
  assert.deepEqual((await target.load()).state, local);
});

test('invalid namespace and malformed import cannot create or overwrite a stored database', async () => {
  for (const name of ['', '../wrong', 'space name', 'x'.repeat(81), 'x;DROP TABLE app_state']) {
    assert.throws(() => storeFor(name), { code: 'NEON_INVALID_NAMESPACE' });
  }
  const name = namespace();
  const target = storeFor(name);
  await assert.rejects(target.importState({ products: [] }), { code: 'NEON_INVALID_STATE' });
  const initialized = await target.load();
  assert.deepEqual(initialized.state, seed);
});

test('separate HTTP application instances observe durable CRUD without touching DB_FILE', async (t) => {
  const name = namespace();
  const first = await startServer(t, storeFor(name));
  const second = await startServer(t, storeFor(name));
  const template = expect(await first.request('/admin-api/template/products'), 200);
  template.name = 'Created through first instance';
  const created = expect(await first.request('/products', 'POST', template), 201);
  assert.equal(created.id, 25);
  assert.equal(expect(await second.request('/products/25'), 200).name, template.name);
  expect(await second.request('/products/25', 'PATCH', { name: 'Changed through second instance' }), 200);
  assert.equal(expect(await first.request('/products/25'), 200).name, 'Changed through second instance');
  await first.close();
  const cold = await startServer(t, storeFor(name));
  assert.equal(expect(await cold.request('/products/25'), 200).name, 'Changed through second instance');
  expect(await cold.request('/products/25', 'DELETE'), 200);
  expect(await second.request('/products/25'), 404);
  for (const context of [first, second, cold]) await assert.rejects(fs.stat(context.dbFile), { code: 'ENOENT' });
  assert.equal((await storeFor(name).load()).state.products.length, seed.products.length);
});

test('schema migrations, defaults, conditional mocks and history survive cold instances', async (t) => {
  const name = namespace();
  const first = await startServer(t, storeFor(name));
  const schema = expect(await first.request('/admin-api/schema/products'), 200);
  expect(await first.request('/admin-api/schema/products', 'PUT', { revision: schema.revision,
    fields: [...schema.fields, { name: 'brand', type: 'string', required: true, default: 'Neon demo' }] }), 200);
  const endpoint = expect(await first.request(endpointApi, 'POST', endpointConfig()), 201);
  const changed = expect(await first.request(`${endpointApi}/${endpoint.id}`, 'PUT', { ...endpoint, name: 'Saved revision' }), 200);
  assert.equal(changed.history.length, 1);
  await first.close();
  const cold = await startServer(t, storeFor(name));
  assert.ok(expect(await cold.request('/products'), 200).every((product) => product.brand === 'Neon demo'));
  assert.ok(expect(await cold.request('/admin-api/schema/products'), 200).fields.some((field) => field.name === 'brand'));
  const persisted = expect(await cold.request(`${endpointApi}/${endpoint.id}`), 200);
  assert.deepEqual(persisted, changed);
  const matched = await cold.request('/neon-rule/42?active=true', 'POST', { user: { tier: 'gold' } });
  assert.deepEqual(expect(matched, 202), { matched: true, id: '42' });
  assert.equal(matched.headers.get('x-persisted'), 'yes');
  assert.deepEqual(expect(await cold.request('/neon-rule/42?active=false', 'POST', { user: { tier: 'gold' } }), 200), { matched: false });
  const template = expect(await cold.request('/admin-api/template/products'), 200);
  delete template.brand;
  assert.equal(expect(await cold.request('/products', 'POST', template), 201).brand, 'Neon demo');
  expect(await cold.request(`${endpointApi}/${endpoint.id}`, 'PUT', endpoint), 409);
});

test('simultaneous POSTs return one conflict; an explicit retry receives a distinct numeric ID', async (t) => {
  const durable = storeFor(namespace());
  await durable.load();
  let armed = false;
  let arrivals = 0;
  let release;
  const barrier = new Promise((resolve) => { release = resolve; });
  const store = {
    async load() {
      const result = await durable.load();
      if (armed && arrivals < 2) {
        arrivals += 1;
        if (arrivals === 2) release();
        await barrier;
      }
      return result;
    },
    commit: (revision, state) => durable.commit(revision, state)
  };
  const context = await startServer(t, store);
  const template = expect(await context.request('/admin-api/template/products'), 200);
  armed = true;
  const results = await Promise.all([
    context.request('/products', 'POST', { ...template, name: 'Concurrent A' }),
    context.request('/products', 'POST', { ...template, name: 'Concurrent B' })
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
  const rejected = results.find((result) => result.status === 409);
  assert.equal(rejected.headers.get('location'), null);
  assert.equal(rejected.headers.get('etag'), null);
  const accepted = results.find((result) => result.status === 201).data;
  const retry = expect(await context.request('/products', 'POST', { ...template, name: 'Explicit retry' }), 201);
  assert.notEqual(retry.id, accepted.id);
  const state = (await durable.load()).state;
  assert.equal(state.products.length, seed.products.length + 2);
  assert.equal(new Set(state.products.map((product) => product.id)).size, state.products.length);
});

test('failed commits return 503 without leaking successful payloads or success headers', async (t) => {
  const durable = storeFor(namespace());
  const before = await durable.load();
  const context = await startServer(t, {
    load: () => durable.load(),
    commit: async () => { throw new Error('postgresql://secret:do-not-leak@unreachable.invalid/db'); }
  });
  const template = expect(await context.request('/admin-api/template/products'), 200);
  for (const [route, method, body] of [
    ['/products', 'POST', { ...template, name: 'Must not claim saved' }],
    ['/products/1', 'PATCH', { name: 'Must not claim updated' }],
    ['/products/1', 'DELETE', undefined],
    [endpointApi, 'POST', endpointConfig()]
  ]) {
    const result = await context.request(route, method, body, { Origin: ORIGIN });
    expect(result, 503);
    assert.equal(result.headers.get('location'), null);
    assert.equal(result.headers.get('etag'), null);
    assert.equal(result.headers.get('access-control-allow-origin'), ORIGIN);
    assert.doesNotMatch(result.text, /do-not-leak|Must not claim|postgresql:\/\//);
  }
  assert.deepEqual(await durable.load(), before);
});

test('large gzip-eligible responses are released only after a successful SQL commit', async (t) => {
  const durable = storeFor(namespace());
  const before = await durable.load();
  const failed = await startServer(t, {
    load: () => durable.load(), commit: async () => { throw new Error('Simulated unavailable database'); }
  });
  const template = expect(await failed.request('/admin-api/template/products'), 200);
  template.shortDescription = 'Compressible response that must remain private until committed. '.repeat(400);
  const result = await failed.request('/products', 'POST', template, { 'Accept-Encoding': 'gzip' });
  expect(result, 503);
  assert.equal(result.headers.get('location'), null);
  assert.equal(result.headers.get('etag'), null);
  assert.doesNotMatch(result.text, /Compressible response/);
  assert.deepEqual(await durable.load(), before);

  const success = await startServer(t, durable);
  const created = await success.request('/products', 'POST', template, { 'Accept-Encoding': 'gzip' });
  assert.equal(expect(created, 201).shortDescription, template.shortDescription);
  assert.equal(created.headers.get('content-encoding'), 'gzip');
  assert.equal((await durable.load()).state.products.find((product) => product.id === created.data.id).shortDescription, template.shortDescription);
});

test('failed loads return a safe 503 while the static admin remains available', async (t) => {
  const context = await startServer(t, {
    load: async () => { throw new Error('DATABASE_URL password-secret'); },
    commit: async () => { assert.fail('A failed load must not commit'); }
  });
  for (const route of ['/products', endpointApi, '/admin-api/schema/products', '/health']) {
    const result = await context.request(route);
    expect(result, 503);
    assert.doesNotMatch(result.text, /password-secret|DATABASE_URL/);
  }
  assert.match(expect(await context.request('/admin/'), 200), /<html/i);
});

test('invalid REST and metadata writes do not advance PostgreSQL revision', async (t) => {
  const store = storeFor(namespace());
  const context = await startServer(t, store);
  const before = await store.load();
  expect(await context.request('/products/1', 'PATCH', { price: -1 }), 400);
  const schema = expect(await context.request('/admin-api/schema/products'), 200);
  expect(await context.request('/admin-api/schema/products', 'PUT', { revision: schema.revision,
    fields: schema.fields.map((field) => field.name === 'price' ? { ...field, type: 'string' } : field) }), 400);
  expect(await context.request(endpointApi, 'POST', endpointConfig({ path: '/admin/unsafe' })), 400);
  assert.deepEqual(await store.load(), before);
});

test('Neon mode preserves literal search, filtering, pagination, HEAD and CORS', async (t) => {
  const store = storeFor(namespace());
  const context = await startServer(t, store);
  const before = await store.load();
  assert.deepEqual(expect(await context.request('/products?q=Black'), 200).map((product) => product.id), [1, 6]);
  assert.deepEqual(expect(await context.request('/products?q=.*'), 200), []);
  const page = await context.request('/products?isFeatured=true&_sort=price&_order=desc&_page=1&_limit=2');
  const expected = seed.products.filter((product) => product.isFeatured).sort((a, b) => b.price - a.price);
  assert.deepEqual(expect(page, 200).map((product) => product.id), expected.slice(0, 2).map((product) => product.id));
  assert.equal(page.headers.get('x-total-count'), String(expected.length));
  assert.match(page.headers.get('link'), /rel="next"/);
  const head = await context.request('/products?_page=1&_limit=3', 'HEAD');
  expect(head, 200);
  assert.equal(head.text, '');
  assert.equal(head.headers.get('x-total-count'), String(seed.products.length));
  const allowed = await context.request('/products', 'GET', undefined, { Origin: ORIGIN });
  expect(allowed, 200);
  assert.equal(allowed.headers.get('access-control-allow-origin'), ORIGIN);
  expect(await context.request('/products', 'GET', undefined, { Origin: 'https://forbidden.example' }), 403);
  const preflight = await context.request('/products', 'OPTIONS', undefined, { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-customer-tier' });
  expect(preflight, 204);
  assert.match(preflight.headers.get('access-control-allow-headers'), /x-customer-tier/);
  for (const route of ['/db', '/mockStudio', '/adminSchema']) expect(await context.request(route), 404);
  assert.deepEqual(await store.load(), before);
});

test('explicit Neon test database supports a durable cross-instance round trip', {
  skip: !process.env.NEON_TEST_DATABASE_URL
}, async (t) => {
  // Never use the application's DATABASE_URL for an automated test. The explicitly
  // supplied test database gets one isolated namespace, removed in the finalizer.
  const { neon } = require('@neondatabase/serverless');
  const testUrl = process.env.NEON_TEST_DATABASE_URL;
  const name = namespace();
  const liveQuery = neon(testUrl);
  t.after(async () => {
    await liveQuery.query('DELETE FROM app_state WHERE namespace = $1', [name]);
  });
  const first = createNeonStore({ databaseUrl: testUrl, databaseNamespace: name });
  const second = createNeonStore({ databaseUrl: testUrl, databaseNamespace: name });
  const snapshot = await first.load();
  const changed = structuredClone(snapshot.state);
  changed.products[0].name = 'Isolated Neon integration test';
  assert.equal(await first.commit(snapshot.revision, changed), true);
  assert.equal((await second.load()).state.products[0].name, 'Isolated Neon integration test');
  assert.equal(await second.commit(snapshot.revision, seed), false);
});
