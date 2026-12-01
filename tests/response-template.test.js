'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
process.env.NODE_ENV = 'test';
const { createApp } = require('../src/server');
const templates = require('../public/admin/response-template');
const seedFile = path.join(__dirname, '..', 'seed', 'db.seed.json');
const endpointApi = '/admin-api/mock/endpoints';

const reviewTemplate = `{
  "id": 104,
  "productId": {{body.productId}},
  "userName": "{{body.userName}}",
  "rating": {{body.rating}},
  "title": "{{body.title}}",
  "comment": "{{body.comment}}",
  "color": "{{body.color}}",
  "size": "{{body.size}}",
  "images": [],
  "createdAt": "{{body.createdAt}}"
}`;

async function listen(options) {
  const app = createApp({ port: 0, host: '127.0.0.1', corsOrigins: [], ...options });
  const server = await new Promise((resolve, reject) => {
    const running = app.listen(0, '127.0.0.1', () => resolve(running));
    running.once('error', reject);
  });
  let closed = false;
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    async close() {
      if (closed) return;
      closed = true;
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeIdleConnections();
      });
    }
  };
}

async function setup(t, config = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sunglasses-template-'));
  const dbFile = path.join(directory, 'db.json');
  const original = await fs.readFile(seedFile, 'utf8');
  if (!config.store) await fs.writeFile(dbFile, original);
  let running = await listen({ dbFile, ...config });
  const context = {
    dbFile, original, baseUrl: running.baseUrl,
    async close() { await running.close(); },
    async restart(overrides = {}) {
      await running.close();
      running = await listen({ dbFile, ...config, ...overrides });
      this.baseUrl = running.baseUrl;
    },
    async request(route, method = 'GET', body) {
      const response = await fetch(this.baseUrl + route, {
        method,
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15000)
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

function variant(bodyTemplate, overrides = {}) {
  return { id: 'success', name: 'Templated response', status: 201, headers: {}, body: null, bodyTemplate, ...overrides };
}
function configuration(responses = [variant(reviewTemplate)], overrides = {}) {
  return {
    name: 'Response template test', method: 'POST', path: '/template-review/:id', mode: 'mock',
    enabled: true, delayMs: 0, responses, defaultResponseId: responses[0].id, ...overrides
  };
}
async function create(context, body = configuration()) {
  const result = await context.request(endpointApi, 'POST', body);
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}
async function update(context, current, overrides) {
  const result = await context.request(`${endpointApi}/${current.id}`, 'PUT', { ...current, ...overrides });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data;
}

test('template parser and formatter retain raw tokens while static JSON remains ordinary JSON', () => {
  const parsed = templates.parse(reviewTemplate);
  assert.equal(parsed.hasRawTokens, true);
  assert.equal(parsed.isTemplate, true);
  assert.equal(parsed.value, null);
  const formatted = templates.format(reviewTemplate);
  assert.match(formatted, /"productId": \{\{body\.productId\}\}/);
  const context = { body: { productId: 7, rating: 4, userName: 'Mai' }, params: {}, query: {} };
  assert.deepEqual(templates.render(formatted, context), templates.render(reviewTemplate, context));
  for (const value of [null, false, 0, 'literal text', [], { arbitrary: [1, null] }]) {
    const result = templates.parse(JSON.stringify(value));
    assert.deepEqual(result.value, value);
    assert.equal(result.hasRawTokens, false);
    assert.equal(result.isTemplate, false);
  }
  assert.equal(templates.parse('"{{body.userName}}"').isTemplate, true);
});

test('template values preserve JSON types and quote interpolation is escaped without evaluation', () => {
  const text = '{"raw":{{body.value}},"quoted":"before {{body.value}} after","name":"{{body.name}}","literal":"{{other.name}}"}';
  const name = 'Mai "Nguyễn" \\ shop\nKính 🕶 {{query.secret}}';
  for (const value of [4.5, true, false, null, ['a', 2], { nested: ['ok'] }, 'plain text']) {
    const result = templates.render(text, { body: { value, name }, params: {}, query: { secret: 'DO NOT INSERT' } });
    assert.deepEqual(result.raw, value);
    assert.equal(result.quoted, `before ${typeof value === 'object' ? JSON.stringify(value) : String(value)} after`);
    assert.equal(result.name, name);
    assert.equal(result.literal, '{{other.name}}');
    assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  }
});

test('template paths read nested own properties and missing values have predictable defaults', () => {
  const source = '{"rating":{{body.review.rating}},"first":{{body.images[0]}},"missing":{{body.missing}},"empty":"{{body.missing}}","id":"{{params.id}}","q":"{{query.name}}"}';
  const result = templates.render(source, { body: { review: { rating: 0 }, images: ['first.png'] }, params: { id: 'A B' }, query: { name: 'Kính' } });
  assert.deepEqual(result, { rating: 0, first: 'first.png', missing: null, empty: '', id: 'A B', q: 'Kính' });
  assert.deepEqual(templates.render('{{body}}', { body: [false, { id: 3 }] }), [false, { id: 3 }]);
  const body = Object.create({ inherited: 'private' });
  body.present = 'ok';
  assert.deepEqual(templates.render('{"inherited":{{body.inherited}},"present":{{body.present}}}', { body }), { inherited: null, present: 'ok' });
});

test('template parser refuses executable expressions, raw keys, malformed JSON and prototype paths', () => {
  for (const source of [
    '{"x":{{body.rating + 1}}}', '{"x":{{process.env.SECRET}}}', '{"x":{{body.constructor}}}',
    '{"x":"{{body.__proto__.secret}}"}', '{"x":{{body.review.prototype}}}',
    '{{body.key}}: 1', '{ {{body.key}}: 1 }', '{"x":{{body.x}} trailing}', '{"x":{{body.x}',
    '{"x":{{body.fn()}}}', '{"x":{{body["constructor"]}}}', '{"x": NaN}', '{"x":1,}'
  ]) assert.throws(() => templates.parse(source), undefined, source);
  assert.equal({}.polluted, undefined);
});

test('HTTP mock accepts the user review template and preserves numeric fields and escaped strings', async (t) => {
  const context = await setup(t);
  const saved = await create(context);
  assert.equal(saved.responses[0].bodyTemplate, reviewTemplate);
  assert.equal(saved.responses[0].body, null);
  const body = {
    productId: 8, rating: 4.5, userName: 'Mai "Nguyễn"', title: 'Kính \\ đẹp',
    comment: 'Dòng 1\nDòng 2 🕶 {{body.productId}}', color: 'Đen', size: 'M', createdAt: '2026-12-01T00:00:00.000Z'
  };
  const result = await context.request('/template-review/104', 'POST', body);
  assert.equal(result.status, 201, JSON.stringify(result.data));
  assert.deepEqual(result.data, { id: 104, ...body, images: [] });
  assert.equal(typeof result.data.productId, 'number');
  assert.equal(typeof result.data.rating, 'number');
  assert.match(result.headers.get('content-type'), /application\/json/);
  assert.deepEqual((await context.stored()).reviews, JSON.parse(context.original).reviews, 'Mock response must not create a real review');
});

test('HTTP raw templates return primitive, array, object and missing values as valid JSON', async (t) => {
  const context = await setup(t);
  const endpoint = await create(context, configuration([variant('{{body.value}}')]));
  for (const value of [false, 0, null, 'string "\\\n🕶', [1, false], { nested: [null, true] }]) {
    const result = await context.request('/template-review/1', 'POST', { value });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    assert.deepEqual(result.data, value);
  }
  assert.equal((await context.request('/template-review/1', 'POST', {})).data, null);
  await update(context, endpoint, { responses: [variant('{"raw":{{body.review.rating}},"missing":{{body.missing}},"label":"{{body.missing}}","id":"{{params.id}}","name":"{{query.name}}"}')] });
  assert.deepEqual((await context.request('/template-review/A%20B?name=Mai', 'POST', { review: { rating: 0 } })).data, { raw: 0, missing: null, label: '', id: 'A B', name: 'Mai' });
});

test('legacy JSON responses support quoted body interpolation and params/query compatibility', async (t) => {
  const context = await setup(t);
  const body = { productId: '{{body.productId}}', greeting: 'Hi {{body.user.name}}', id: '{{params.id}}', query: '{{query.tag}}', nested: ['{{body.value}}', 7], literal: '{{unknown.name}}' };
  await create(context, configuration([{ id: 'success', name: 'Legacy JSON', status: 200, headers: {}, body }]));
  const result = await context.request('/template-review/42?tag=sale', 'POST', { productId: 4, user: { name: 'Mai "A"' }, value: '{{params.id}}' });
  assert.equal(result.status, 200);
  assert.deepEqual(result.data, { productId: '4', greeting: 'Hi Mai "A"', id: '42', query: 'sale', nested: ['{{params.id}}', 7], literal: '{{unknown.name}}' });
});

test('invalid template updates and creations leave the existing database and revision unchanged', async (t) => {
  const context = await setup(t);
  const endpoint = await create(context);
  const original = await fs.readFile(context.dbFile, 'utf8');
  for (const bodyTemplate of [
    '{"x":{{body.rating + 1}}}', '{"x":{{process.env.SECRET}}}', '{ {{body.key}}: 1 }',
    '{"x":"{{body.constructor.prototype.polluted}}"}', '{"x":{{body.x}} trailing}',
    '{"x":{{body.x}', 42, {}, []
  ]) {
    const response = await context.request(`${endpointApi}/${endpoint.id}`, 'PUT', { ...endpoint, responses: [variant(bodyTemplate)] });
    assert.equal(response.status, 400, JSON.stringify({ bodyTemplate, result: response.data }));
    assert.equal(await fs.readFile(context.dbFile, 'utf8'), original);
    const creation = await context.request(endpointApi, 'POST', configuration([variant(bodyTemplate)], { path: '/invalid-template' }));
    assert.equal(creation.status, 400, JSON.stringify(creation.data));
    assert.equal(await fs.readFile(context.dbFile, 'utf8'), original);
  }
  assert.equal((await context.request(`${endpointApi}/${endpoint.id}`)).data.revision, endpoint.revision);
  assert.equal({}.polluted, undefined);
});

test('template source, history and restored response survive a file-backed server restart', async (t) => {
  const context = await setup(t);
  const first = await create(context);
  const replacement = '{"message":"Saved {{body.userName}}","rating":{{body.rating}}}';
  const second = await update(context, first, { responses: [variant(replacement)] });
  assert.equal(second.history[0].endpoint.responses[0].bodyTemplate, reviewTemplate);
  const stale = await context.request(`${endpointApi}/${first.id}`, 'PUT', { ...first, responses: [variant('{"stale":true}')] });
  assert.equal(stale.status, 409);
  await context.restart();
  const persisted = (await context.request(`${endpointApi}/${first.id}`)).data;
  assert.equal(persisted.responses[0].bodyTemplate, replacement);
  assert.equal(persisted.history[0].endpoint.responses[0].bodyTemplate, reviewTemplate);
  assert.deepEqual((await context.request('/template-review/1', 'POST', { userName: 'Mai', rating: 5 })).data, { message: 'Saved Mai', rating: 5 });
  const restored = await update(context, persisted, { responses: persisted.history[0].endpoint.responses });
  assert.equal(restored.responses[0].bodyTemplate, reviewTemplate);
  assert.equal((await context.request('/template-review/1', 'POST', { productId: 8, rating: 3 })).data.productId, 8);
});

test('a conditional rule selects and renders its response template with the current request body', async (t) => {
  const context = await setup(t);
  await create(context, configuration([
    { id: 'fallback', name: 'Fallback', status: 200, headers: {}, body: { matched: false } },
    variant('{"matched":true,"name":"{{body.user.name}}","rating":{{body.rating}},"id":"{{params.id}}"}', {
      id: 'matched', status: 202,
      rules: [{ id: 'gold', name: 'Gold users', enabled: true, conditions: { operator: 'AND', conditions: [
        { source: 'body', property: 'user.tier', comparator: 'equal', value: 'gold' }
      ] } }]
    })
  ]));
  const result = await context.request('/template-review/12', 'POST', { user: { name: 'Mai', tier: 'gold' }, rating: 4 });
  assert.equal(result.status, 202);
  assert.deepEqual(result.data, { matched: true, name: 'Mai', rating: 4, id: '12' });
  assert.deepEqual((await context.request('/template-review/12', 'POST', { user: { tier: 'silver' } })).data, { matched: false });
});

test('HEAD and no-content statuses keep template response bodies empty', async (t) => {
  const context = await setup(t);
  let endpoint = await create(context, configuration([variant('{"id":"{{params.id}}"}', { status: 200 })], { method: 'GET' }));
  assert.deepEqual((await context.request('/template-review/4')).data, { id: '4' });
  const head = await context.request('/template-review/4', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.raw, '');
  for (const status of [204, 205, 304]) {
    endpoint = await update(context, endpoint, { responses: [variant('{{body.value}}', { status })] });
    const response = await context.request('/template-review/4');
    assert.equal(response.status, status);
    assert.equal(response.raw, '');
  }
});

test('PostgreSQL JSONB persists raw response templates across app and store instances', async (t) => {
  const { PGlite } = require('@electric-sql/pglite');
  const { createNeonStore } = require('../src/neon-store');
  const pg = new PGlite();
  await pg.waitReady;
  t.after(async () => { await pg.close(); });
  const databaseNamespace = `template_${randomUUID().replaceAll('-', '')}`;
  const makeStore = () => createNeonStore({ databaseNamespace, query: async (text, params) => (await pg.query(text, params)).rows });
  const store = makeStore();
  const context = await setup(t, { store });
  const created = await create(context);
  let endpoint = await update(context, created, { responses: [variant('{"original":{{body.productId}},"name":"{{body.userName}}"}')] });
  await context.restart({ store: makeStore() });
  endpoint = (await context.request(`${endpointApi}/${endpoint.id}`)).data;
  assert.equal(endpoint.responses[0].bodyTemplate, '{"original":{{body.productId}},"name":"{{body.userName}}"}');
  assert.equal(endpoint.history[0].endpoint.responses[0].bodyTemplate, reviewTemplate);
  const result = await context.request('/template-review/7', 'POST', { productId: 7, userName: 'Mai "Nguyễn"' });
  assert.equal(result.status, 201);
  assert.deepEqual(result.data, { original: 7, name: 'Mai "Nguyễn"' });
  const before = await makeStore().load();
  const invalid = await context.request(`${endpointApi}/${endpoint.id}`, 'PUT', { ...endpoint, responses: [variant('{"x":{{body.constructor}}}')] });
  assert.equal(invalid.status, 400);
  assert.deepEqual(await makeStore().load(), before, 'Invalid template must not commit a JSONB snapshot');
  await assert.rejects(fs.access(context.dbFile), { code: 'ENOENT' });
  await context.close();
});
