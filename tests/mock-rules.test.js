'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
process.env.NODE_ENV = 'test';
const { createApp } = require('../src/server');
const seedFile = path.join(__dirname, '..', 'seed', 'db.seed.json');
const endpointApi = '/admin-api/mock/endpoints';

async function listen(dbFile) {
  const app = createApp({ dbFile, port: 0, host: '127.0.0.1', corsOrigins: [] });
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

async function setup(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sunglasses-rules-'));
  const dbFile = path.join(directory, 'db.json');
  const original = await fs.readFile(seedFile, 'utf8');
  await fs.writeFile(dbFile, original);
  let running = await listen(dbFile);
  const context = {
    directory, dbFile, original, seed: JSON.parse(original), baseUrl: running.baseUrl,
    async request(route, method = 'GET', body, headers = {}, raw = false) {
      const response = await fetch(this.baseUrl + route, {
        method,
        headers: { ...(body === undefined ? {} : { 'Content-Type': raw ? 'application/xml' : 'application/json' }), ...headers },
        body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(10000)
      });
      const text = await response.text();
      let data;
      try { data = JSON.parse(text); } catch { data = text; }
      return { status: response.status, data, text, headers: response.headers };
    },
    async restart() { await running.close(); running = await listen(dbFile); this.baseUrl = running.baseUrl; },
    async stored() { return JSON.parse(await fs.readFile(dbFile, 'utf8')); }
  };
  t.after(async () => { await running.close(); await fs.rm(directory, { recursive: true, force: true }); });
  return context;
}

const leaf = (source, property, comparator, value = '') => ({ source, property, comparator, value });
const group = (operator, ...conditions) => ({ operator, conditions });
const rule = (id, conditions, enabled = true) => ({ id, name: id, enabled, conditions });
const variant = (id, rules = []) => ({ id, name: id, status: 200, headers: {}, body: { response: id }, rules });
function configuration(rules = [], overrides = {}) {
  return {
    name: 'Rule test', method: 'POST', path: '/rule-match/:id', mode: 'mock', enabled: true, delayMs: 0,
    responses: [variant('fallback'), variant('matched', rules)], defaultResponseId: 'fallback', ...overrides
  };
}
async function create(context, body = configuration()) {
  const result = await context.request(endpointApi, 'POST', body);
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data;
}
async function get(context, id) {
  const result = await context.request(`${endpointApi}/${id}`);
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data;
}
async function update(context, current, overrides = {}, status = 200) {
  const result = await context.request(`${endpointApi}/${current.id}`, 'PUT', { ...current, ...overrides });
  assert.equal(result.status, status, JSON.stringify(result.data));
  return result.data;
}
async function expectResponse(context, body, expected, route = '/rule-match/42', headers = {}) {
  const result = await context.request(route, 'POST', body, headers);
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.response, expected);
  return result;
}

test('rules evaluate nested AND/OR groups and body dot/bracket paths over real requests', async (t) => {
  const context = await setup(t);
  await create(context, configuration([rule('nested', group('AND',
    leaf('body', 'region', 'equal', 'west'),
    group('OR', leaf('body', 'user.role', 'equal', 'admin'), group('AND',
      leaf('body', 'user.teams[0].name', 'equal', 'support'), leaf('body', 'active', 'equal', 'true')
    ))
  ))]));
  await expectResponse(context, { region: 'west', user: { role: 'admin' } }, 'matched');
  await expectResponse(context, { region: 'west', active: true, user: { teams: [{ name: 'support' }] } }, 'matched');
  await expectResponse(context, { region: 'west', active: false, user: { teams: [{ name: 'support' }] } }, 'fallback');
  await expectResponse(context, { region: 'east', active: true, user: { role: 'admin' } }, 'fallback');
  await expectResponse(context, {}, 'fallback');
});

test('query strings, decoded URL params and case-insensitive headers can jointly select a response', async (t) => {
  const context = await setup(t);
  await create(context, configuration([rule('sources', group('AND',
    leaf('query', 'plan', 'equal', 'pro'), leaf('params', 'id', 'equal', 'A B'),
    leaf('header', 'X-Customer-Tier', 'equal', 'gold'), leaf('body', 'items[0].sku', 'equal', 'SUN-01')
  ))]));
  const body = { items: [{ sku: 'SUN-01' }] };
  await expectResponse(context, body, 'matched', '/rule-match/A%20B?plan=pro', { 'x-customer-tier': 'gold' });
  await expectResponse(context, body, 'fallback', '/rule-match/A%20B?plan=free', { 'X-CUSTOMER-TIER': 'gold' });
  await expectResponse(context, body, 'fallback', '/rule-match/A%20B?plan=pro');
  await expectResponse(context, body, 'fallback', '/rule-match/different?plan=pro', { 'x-customer-tier': 'gold' });
});

test('JSONPath reads array entries and fails closed for missing paths', async (t) => {
  const context = await setup(t);
  await create(context, configuration([rule('json-path', group('AND',
    leaf('jsonpath', '$.order.items[0].sku', 'equal', 'SUN-42'),
    leaf('jsonpath', '$.order.items[1].price', 'gte', '100')
  ))]));
  await expectResponse(context, { order: { items: [{ sku: 'SUN-42' }, { price: 100 }] } }, 'matched');
  await expectResponse(context, { order: { items: [{ sku: 'SUN-42' }, { price: 99 }] } }, 'fallback');
  await expectResponse(context, { order: { items: [] } }, 'fallback');
});

test('comparators preserve false, zero and empty strings and distinguish missing properties', async (t) => {
  const context = await setup(t);
  let endpoint = await create(context);
  const cases = [
    ['equal', 'false', false, true], ['equal', '0', 0, true], ['equal', '', '', true],
    ['equal', '', undefined, false], ['notEqual', 'admin', 'guest', true], ['notEqual', 'admin', 'admin', false],
    ['includes', 'editor', ['user', 'editor'], true], ['includes', 'edit', ['editor'], false],
    ['contains', 'Scott', 'Michael Scott', true], ['contains', 'Dwight', 'Michael Scott', false],
    ['notContains', 'Dwight', 'Michael Scott', true], ['notContains', 'Scott', 'Michael Scott', false],
    ['startsWith', 'Michael', 'Michael Scott', true], ['startsWith', 'Scott', 'Michael Scott', false],
    ['endsWith', 'Scott', 'Michael Scott', true], ['endsWith', 'Michael', 'Michael Scott', false],
    ['regex', '^SUN-[0-9]{2}$', 'SUN-42', true], ['regex', '^SUN-[0-9]{2}$', 'xSUN-42', false],
    ['gt', '10', 11, true], ['gt', '10', 10, false], ['gte', '10', 10, true], ['gte', '10', 9, false],
    ['lt', '10', 9, true], ['lt', '10', 10, false], ['lte', '10', 10, true], ['lte', '10', 11, false],
    ['gt', '10', 'not a number', false], ['exists', '', false, true], ['exists', '', 0, true],
    ['exists', '', '', true], ['exists', '', undefined, false], ['notExists', '', undefined, true], ['notExists', '', '', false]
  ];
  for (const [comparator, value, actual, matches] of cases) {
    endpoint = await update(context, endpoint, {
      responses: [variant('fallback'), variant('matched', [rule('comparison', group('AND', leaf('body', 'value', comparator, value)))])]
    });
    const result = await context.request('/rule-match/42', 'POST', actual === undefined ? {} : { value: actual });
    assert.equal(result.data.response, matches ? 'matched' : 'fallback', JSON.stringify({ comparator, value, actual }));
  }
});

test('disabled rules are skipped, rules within a response are OR, and the first matching response wins', async (t) => {
  const context = await setup(t);
  const match = group('AND', leaf('query', 'type', 'equal', 'vip'));
  let endpoint = await create(context, configuration([], { responses: [
    variant('fallback', [rule('ignored-default', match)]),
    variant('disabled', [rule('off', match, false)]),
    variant('first', [rule('no-match', group('AND', leaf('query', 'type', 'equal', 'other'))), rule('yes-match', match)]),
    variant('second', [rule('also-match', match)])
  ] }));
  await expectResponse(context, {}, 'first', '/rule-match/42?type=vip');
  await expectResponse(context, {}, 'fallback', '/rule-match/42?type=regular');
  endpoint = await update(context, endpoint, { responses: [endpoint.responses[0], endpoint.responses[3], endpoint.responses[2], endpoint.responses[1]] });
  await expectResponse(context, {}, 'second', '/rule-match/42?type=vip');
  endpoint = await update(context, endpoint, { defaultResponseId: 'second' });
  // The former default becomes eligible once another response is the fallback.
  await expectResponse(context, {}, 'fallback', '/rule-match/42?type=vip');
  await expectResponse(context, {}, 'second', '/rule-match/42?type=regular');
});

test('matched responses retain their own status, headers and parameter substitutions', async (t) => {
  const context = await setup(t);
  const selected = variant('matched', [rule('failure', group('AND', leaf('query', 'fail', 'equal', 'yes')))]);
  selected.status = 429; selected.headers = { 'Retry-After': '60', 'X-Rule-Result': 'limited' };
  selected.body = { error: 'Too many requests', id: '{{params.id}}' };
  await create(context, configuration([], { responses: [variant('fallback'), selected] }));
  const response = await context.request('/rule-match/demo?fail=yes', 'POST', {});
  assert.equal(response.status, 429); assert.equal(response.headers.get('retry-after'), '60');
  assert.equal(response.headers.get('x-rule-result'), 'limited');
  assert.deepEqual(response.data, { error: 'Too many requests', id: 'demo' });
  await expectResponse(context, {}, 'fallback', '/rule-match/demo');
});

test('regex rules handle nested quantifiers safely on adversarial request text', async (t) => {
  const context = await setup(t);
  await create(context, configuration([rule('linear-regex', group('AND', leaf('body', 'value', 'regex', '^(a+)+$')))]));
  await expectResponse(context, { value: 'aaaa' }, 'matched');
  const started = Date.now();
  await expectResponse(context, { value: 'a'.repeat(20000) + '!' }, 'fallback');
  assert.ok(Date.now() - started < 3000, 'Regex matching should remain bounded for nested quantifiers');
});

test('XML tag and XPath sources match parsed XML requests', async (t) => {
  const context = await setup(t);
  await create(context, configuration([rule('xml', group('AND',
    leaf('xml', 'name', 'equal', 'Michael Scott'),
    leaf('xpath', '/order/customer/name', 'equal', 'Michael Scott'),
    leaf('xpath', '/order/total', 'gte', '100')
  ))]));
  const matched = await context.request('/rule-match/42', 'POST', '<order><customer><name>Michael Scott</name></customer><total>120</total></order>', {}, true);
  assert.equal(matched.status, 200); assert.equal(matched.data.response, 'matched');
  const fallback = await context.request('/rule-match/42', 'POST', '<order><customer><name>Dwight Schrute</name></customer><total>120</total></order>', {}, true);
  assert.equal(fallback.status, 200); assert.equal(fallback.data.response, 'fallback');
});

test('malformed XML and DTD/entity input fail closed without expanding local files or crashing', async (t) => {
  const context = await setup(t);
  const secretFile = path.join(context.directory, 'xml-secret.txt');
  await fs.writeFile(secretFile, 'PRIVATE_RULE_TEST_MARKER');
  await create(context, configuration([rule('missing-xml', group('OR',
    leaf('xml', 'missing', 'notExists'), leaf('xpath', '/order/customer/name', 'equal', 'PRIVATE_RULE_TEST_MARKER')
  ))]));
  const xmlInputs = [
    '<order><customer>',
    '<order><customer></order>',
    `<!DOCTYPE order [<!ENTITY secret SYSTEM "${pathToFileURL(secretFile).href}">]><order><customer><name>&secret;</name></customer></order>`,
    '<!DOCTYPE order [<!ENTITY a "expanded">]><order>&a;</order>'
  ];
  for (const xml of xmlInputs) {
    const result = await context.request('/rule-match/42', 'POST', xml, {}, true);
    assert.equal(result.status, 200, xml); assert.equal(result.data.response, 'fallback', xml);
    assert.doesNotMatch(result.text, /PRIVATE_RULE_TEST_MARKER/);
  }
  const healthy = await context.request('/health');
  assert.equal(healthy.status, 200); assert.deepEqual(healthy.data, { status: 'ok' });
});

test('live native CRUD bypasses response rules and continues persisting validated records', async (t) => {
  const context = await setup(t);
  const endpoint = await get(context, 'native-products-update');
  await update(context, endpoint, { responses: [
    variant('fallback'), variant('mock-rule', [rule('always', group('AND', leaf('header', 'accept', 'exists')))])
  ], defaultResponseId: 'fallback' });
  const changed = await context.request('/products/1', 'PATCH', { name: 'Live name after adding rules' });
  assert.equal(changed.status, 200); assert.equal(changed.data.name, 'Live name after adding rules');
  assert.equal(changed.data.response, undefined);
  assert.equal((await context.stored()).products[0].name, changed.data.name);
  assert.equal((await context.request('/admin-api/data/products/1')).data.name, changed.data.name);
});

test('rule edits participate in revisions, history, restore and restart persistence', async (t) => {
  const context = await setup(t);
  const firstRule = rule('version-one', group('AND', leaf('query', 'version', 'equal', '1')));
  let endpoint = await create(context, configuration([firstRule]));
  const initial = structuredClone(endpoint);
  const secondRule = rule('version-two', group('AND', leaf('query', 'version', 'equal', '2')));
  endpoint = await update(context, endpoint, { responses: [variant('fallback'), variant('matched', [secondRule])] });
  assert.equal(endpoint.revision, initial.revision + 1);
  assert.deepEqual(endpoint.history[0].endpoint.responses[1].rules, [firstRule]);
  const beforeConflict = await fs.readFile(context.dbFile, 'utf8');
  await update(context, initial, { name: 'Stale rule edit' }, 409);
  assert.equal(await fs.readFile(context.dbFile, 'utf8'), beforeConflict);
  await expectResponse(context, {}, 'fallback', '/rule-match/42?version=1');
  await expectResponse(context, {}, 'matched', '/rule-match/42?version=2');
  endpoint = await update(context, endpoint, { ...endpoint.history[0].endpoint, revision: endpoint.revision });
  assert.deepEqual(endpoint.responses[1].rules, [firstRule]);
  await expectResponse(context, {}, 'matched', '/rule-match/42?version=1');
  await expectResponse(context, {}, 'fallback', '/rule-match/42?version=2');
  const beforeRestart = await fs.readFile(context.dbFile, 'utf8');
  await context.restart();
  assert.equal(await fs.readFile(context.dbFile, 'utf8'), beforeRestart);
  assert.deepEqual(await get(context, endpoint.id), endpoint);
  await expectResponse(context, {}, 'matched', '/rule-match/42?version=1');
});

test('saved endpoints without a rules property remain compatible and do not change on restart', async (t) => {
  const context = await setup(t);
  const legacy = configuration([], { method: 'GET', path: '/legacy-no-rules', responses: [variant('fallback')] });
  delete legacy.responses[0].rules;
  const endpoint = await create(context, legacy);
  assert.equal((await context.request('/legacy-no-rules')).data.response, 'fallback');
  const before = await fs.readFile(context.dbFile, 'utf8');
  await context.restart();
  assert.equal(await fs.readFile(context.dbFile, 'utf8'), before);
  assert.deepEqual(await get(context, endpoint.id), endpoint);
  assert.equal((await context.request('/legacy-no-rules')).data.response, 'fallback');
});

test('invalid rules are rejected atomically, including unsafe properties, regex and size/depth limits', async (t) => {
  const context = await setup(t);
  const validLeaf = leaf('body', 'user.name', 'equal', 'Michael Scott');
  const validRule = rule('valid', group('AND', validLeaf));
  const deep = group('AND', group('AND', group('AND', group('AND', group('AND', validLeaf)))));
  const invalidRules = [
    null, {}, 'rule', [null],
    [{ ...validRule, enabled: 'true' }], [{ ...validRule, name: '' }], [{ ...validRule, id: '' }],
    [validRule, { ...validRule }],
    [{ ...validRule, conditions: { operator: 'XOR', conditions: [validLeaf] } }],
    [{ ...validRule, conditions: { operator: 'AND', conditions: [] } }],
    [{ ...validRule, conditions: { operator: 'AND', conditions: 'not-an-array' } }],
    [rule('bad-source', group('AND', { ...validLeaf, source: 'cookie' }))],
    [rule('bad-comparator', group('AND', { ...validLeaf, comparator: 'execute' }))],
    [rule('bad-value', group('AND', { ...validLeaf, value: 42 }))],
    [rule('prototype', group('AND', leaf('body', 'user.__proto__.name', 'exists')))],
    [rule('constructor', group('AND', leaf('body', 'constructor.name', 'exists')))],
    [rule('bracket-prototype', group('AND', leaf('body', 'user["__proto__"]', 'exists')))],
    [rule('regex-syntax', group('AND', leaf('body', 'name', 'regex', '[')))],
    [rule('regex-backreference', group('AND', leaf('body', 'name', 'regex', '(a)\\1')))],
    [rule('regex-lookaround', group('AND', leaf('body', 'name', 'regex', '(?=a)')))],
    [rule('jsonpath-script', group('AND', leaf('jsonpath', '$.users[?(@.admin)]', 'exists')))],
    [rule('xpath-function', group('AND', leaf('xpath', 'document("file:///private.xml")', 'exists')))],
    [rule('deep', deep)],
    [rule('many-leaves', group('AND', ...Array.from({ length: 51 }, () => validLeaf)))],
    Array.from({ length: 11 }, (_, index) => rule('many-' + index, group('AND', validLeaf))),
    [rule('long-property', group('AND', leaf('body', 'a'.repeat(301), 'exists')))],
    [rule('long-value', group('AND', leaf('body', 'name', 'equal', 'a'.repeat(1001))))],
    [rule('long-regex', group('AND', leaf('body', 'name', 'regex', 'a'.repeat(301))))]
  ];
  const endpoint = await create(context, configuration([validRule]));
  const before = await fs.readFile(context.dbFile, 'utf8');
  for (const rules of invalidRules) {
    const responses = [variant('fallback'), { ...variant('matched'), rules }];
    const created = await context.request(endpointApi, 'POST', configuration([], { path: '/invalid-rule', responses }));
    assert.equal(created.status, 400, JSON.stringify(rules));
    const changed = await context.request(`${endpointApi}/${endpoint.id}`, 'PUT', { ...endpoint, responses });
    assert.equal(changed.status, 400, JSON.stringify(rules));
    assert.equal(await fs.readFile(context.dbFile, 'utf8'), before, 'Invalid rules must leave the database file unchanged');
  }
  assert.deepEqual(await get(context, endpoint.id), endpoint);
  await expectResponse(context, { user: { name: 'Michael Scott' } }, 'matched');
  assert.deepEqual((await context.stored()).products, context.seed.products);
});

test('the endpoint condition limit counts leaves across separate responses', async (t) => {
  const context = await setup(t);
  const conditions = Array.from({ length: 26 }, (_, index) => leaf('query', 'field' + index, 'exists'));
  const first = variant('first', [rule('first-rule', group('AND', ...conditions))]);
  const second = variant('second', [rule('second-rule', group('AND', ...conditions))]);
  const endpoint = await create(context, configuration([], { responses: [variant('fallback'), first] }));
  const before = await fs.readFile(context.dbFile, 'utf8');
  await update(context, endpoint, { responses: [...endpoint.responses, second] }, 400);
  assert.equal(await fs.readFile(context.dbFile, 'utf8'), before);
  assert.deepEqual(await get(context, endpoint.id), endpoint);
});

test('rule validation previews accept valid drafts and reject invalid drafts without persisting anything', async (t) => {
  const context = await setup(t);
  const before = await fs.readFile(context.dbFile, 'utf8');
  const rules = [rule('preview', group('AND', leaf('body', 'name', 'regex', '^Michael')))];
  const draftEndpoint = { ...configuration(rules), id: 'preview-endpoint', native: false, revision: 0, history: [] };
  for (const body of [{ rules }, { endpoint: draftEndpoint }]) {
    const valid = await context.request('/admin-api/mock/rules/validate', 'POST', body);
    assert.equal(valid.status, 200, JSON.stringify(valid.data)); assert.equal(valid.data.valid, true);
    assert.equal(await fs.readFile(context.dbFile, 'utf8'), before);
  }
  const invalidRegex = [rule('bad-regex', group('AND', leaf('body', 'name', 'regex', '(?=Michael)')))];
  const conditions = Array.from({ length: 26 }, (_, index) => leaf('query', 'field' + index, 'exists'));
  const tooManyConditions = { ...draftEndpoint, responses: [variant('fallback'),
    variant('first', [rule('first', group('AND', ...conditions))]),
    variant('second', [rule('second', group('AND', ...conditions))])
  ] };
  const invalidEndpoint = { ...draftEndpoint, responses: configuration(invalidRegex).responses };
  for (const body of [{ rules: invalidRegex }, { endpoint: invalidEndpoint }, { endpoint: tooManyConditions }]) {
    const invalid = await context.request('/admin-api/mock/rules/validate', 'POST', body);
    assert.equal(invalid.status, 400, JSON.stringify(invalid.data));
    assert.ok(Array.isArray(invalid.data.details) && invalid.data.details.length > 0);
    assert.equal(await fs.readFile(context.dbFile, 'utf8'), before);
  }
  assert.deepEqual((await context.request('/products')).data, context.seed.products);
});

test('the rule catalog describes available sources, comparators and engine limits without writes', async (t) => {
  const context = await setup(t);
  const catalog = await context.request('/admin-api/mock/rules/catalog');
  assert.equal(catalog.status, 200);
  for (const source of ['body', 'query', 'params', 'header', 'jsonpath', 'xml', 'xpath']) {
    assert.ok(catalog.data.sources.includes(source), source);
  }
  for (const comparator of ['equal', 'notEqual', 'includes', 'contains', 'notContains', 'startsWith', 'endsWith', 'regex', 'gt', 'gte', 'lt', 'lte', 'exists', 'notExists']) {
    assert.ok(catalog.data.comparators.includes(comparator), comparator);
  }
  assert.equal(catalog.data.regexEngine, 'RE2');
  assert.equal(catalog.data.limits.maxDepth, 4);
  assert.equal(catalog.data.limits.maxConditions, 50);
  assert.equal(catalog.data.limits.maxRulesPerResponse, 10);
  assert.equal(await fs.readFile(context.dbFile, 'utf8'), context.original);
});

test('custom request headers pass browser CORS preflight while invalid header tokens are rejected', async (t) => {
  const context = await setup(t);
  await create(context, configuration([rule('customer-header', group('AND', leaf('header', 'x-customer-tier', 'equal', 'gold')))]));
  const before = await fs.readFile(context.dbFile, 'utf8');
  const requestedHeaders = 'Content-Type, X-Customer-Tier, Authorization';
  const preflight = await context.request('/rule-match/42', 'OPTIONS', undefined, {
    Origin: context.baseUrl, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': requestedHeaders
  });
  assert.equal(preflight.status, 204); assert.equal(preflight.text, '');
  assert.equal(preflight.headers.get('access-control-allow-origin'), context.baseUrl);
  assert.equal(preflight.headers.get('access-control-allow-headers'), requestedHeaders);
  assert.match(preflight.headers.get('access-control-allow-methods'), /POST/);
  const varied = preflight.headers.get('vary').toLowerCase().split(',').map((part) => part.trim());
  assert.ok(varied.includes('origin')); assert.ok(varied.includes('access-control-request-headers'));
  await expectResponse(context, {}, 'matched', '/rule-match/42', { Origin: context.baseUrl, 'x-customer-tier': 'gold' });
  for (const invalid of ['Content-Type, X Invalid', 'Content-Type,', 'x'.repeat(2001)]) {
    const rejected = await context.request('/rule-match/42', 'OPTIONS', undefined, {
      Origin: context.baseUrl, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': invalid
    });
    assert.equal(rejected.status, 400, invalid);
  }
  const forbidden = await context.request('/rule-match/42', 'OPTIONS', undefined, {
    Origin: 'https://not-authorized.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': requestedHeaders
  });
  assert.equal(forbidden.status, 403); assert.equal(forbidden.headers.get('access-control-allow-origin'), null);
  assert.equal(await fs.readFile(context.dbFile, 'utf8'), before);
});

test('request logs identify matched rules and fallback responses while excluding request secrets', async (t) => {
  const context = await setup(t);
  const endpoint = await create(context, configuration([rule('vip-rule', group('AND', leaf('query', 'mode', 'equal', 'vip')))]));
  await expectResponse(context, { password: 'PRIVATE_RULE_BODY' }, 'matched', '/rule-match/log?mode=vip&token=PRIVATE_RULE_QUERY', { Authorization: 'Bearer PRIVATE_RULE_HEADER' });
  await expectResponse(context, {}, 'fallback', '/rule-match/log?mode=regular');
  const logs = (await context.request(`/admin-api/mock/logs/${endpoint.id}`)).data.logs;
  assert.equal(logs.length, 2);
  assert.equal(logs[0].responseId, 'fallback'); assert.equal(logs[0].ruleId, null);
  assert.equal(logs[1].responseId, 'matched'); assert.equal(logs[1].ruleId, 'vip-rule');
  assert.ok(logs.every((entry) => entry.path === '/rule-match/log' && entry.mode === 'mock'));
  assert.doesNotMatch(JSON.stringify(logs), /PRIVATE_RULE_BODY|PRIVATE_RULE_QUERY|PRIVATE_RULE_HEADER|password|Authorization/);
  await context.request('/products/1');
  const live = (await context.request('/admin-api/mock/logs/native-products-detail')).data.logs;
  assert.equal(live.length, 1); assert.equal(live[0].mode, 'live');
  assert.equal(live[0].responseId, null); assert.equal(live[0].ruleId, null);
});

test('malformed stored rules and history snapshots fail startup without rewriting the file', async (t) => {
  const context = await setup(t);
  let endpoint = await create(context, configuration([rule('initial', group('AND', leaf('query', 'v', 'equal', '1')))]));
  endpoint = await update(context, endpoint, { name: 'Saved history' });
  const baseline = await context.stored();
  for (const inHistory of [false, true]) {
    const corrupted = structuredClone(baseline);
    const target = inHistory ? corrupted.mockStudio.endpoints[0].history[0].endpoint : corrupted.mockStudio.endpoints[0];
    target.responses[1].rules[0].conditions.operator = 'EXEC';
    await fs.writeFile(context.dbFile, JSON.stringify(corrupted));
    const before = await fs.readFile(context.dbFile, 'utf8');
    assert.throws(() => createApp({ dbFile: context.dbFile, corsOrigins: [] }), /Invalid database/);
    assert.equal(await fs.readFile(context.dbFile, 'utf8'), before);
  }
});
