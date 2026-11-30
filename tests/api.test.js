'use strict';

const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const ENTRY = path.join(ROOT, 'src', 'server.js');
const ORIGIN = 'http://localhost:5173';
const RESOURCES = ['products', 'categories', 'banners', 'reviews', 'orders'];
const clone = structuredClone;
let directory, server, seed;

function launch(dbFile) {
  return spawn(process.execPath, [ENTRY], {
    cwd: ROOT, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: '', DATABASE_NAMESPACE: 'tests', VERCEL: '', VERCEL_ENV: '', NODE_ENV: 'test', HOST: '127.0.0.1', PORT: '0', DB_FILE: dbFile, CORS_ORIGINS: ORIGIN }
  });
}

async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => {
    const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
    child.once('exit', () => { clearTimeout(timeout); resolve(); });
    child.kill('SIGTERM');
  });
}

async function start(dbFile) {
  const child = launch(dbFile);
  let output = '';
  const base = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`Server startup timed out. ${output}`)); }, 15000);
    child.stdout.on('data', (chunk) => {
      output += chunk;
      const match = output.match(/JSON Server listening on (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) { clearTimeout(timeout); resolve(match[1]); }
    });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.once('error', (error) => { clearTimeout(timeout); reject(error); });
    child.once('exit', (code) => { clearTimeout(timeout); reject(new Error(`Server exited (${code}). ${output}`)); });
  });
  return { child, base, stop: () => stop(child), request: (route, options) => request(base, route, options) };
}

async function request(base, route, options = {}) {
  const { body, ...rest } = options;
  const response = await fetch(`${base}${route}`, {
    ...rest, headers: { Origin: ORIGIN, ...rest.headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(10000)
  });
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : undefined; } catch { data = text; }
  return { status: response.status, headers: response.headers, data, text };
}
function status(result, expected) {
  assert.equal(result.status, expected, `Expected ${expected}; received ${result.status}: ${result.text}`);
  return result;
}
function withoutId(value) { const copy = clone(value); delete copy.id; return copy; }
function order() {
  const product = seed.products[0];
  const variant = product.variants.find((item) => item.stock > 0);
  return { items: [{ productId: product.id, productName: product.name, colorId: variant.colorId, size: variant.size, quantity: 1, unitPrice: product.price }], total: product.price, status: 'pending', createdAt: '2026-11-30T10:00:00.000Z' };
}

before(async () => {
  directory = await fs.mkdtemp(path.join(tmpdir(), 'sunglasses-api-'));
  server = await start(path.join(directory, 'db.json'));
  seed = JSON.parse(await fs.readFile(path.join(ROOT, 'seed', 'db.seed.json'), 'utf8'));
});
after(async () => {
  if (server) await server.stop();
  // This is the unique directory returned by mkdtemp, never DB_FILE from the environment.
  if (directory) await fs.rm(directory, { recursive: true, force: true });
});

test('all five collections return arrays; numeric details and original ten attributes are preserved', async () => {
  for (const resource of RESOURCES) assert.ok(Array.isArray(status(await server.request(`/${resource}`), 200).data));
  assert.equal(seed.products.length, 24);
  assert.deepEqual(seed.products.map((p) => p.id), Array.from({ length: 24 }, (_, i) => i + 1));
  const original = [
    ['Classic Black', 450000, true, true, false], ['Round Honey', 390000, true, false, true],
    ['Aviator Gold', 590000, true, true, false], ['Urban Olive', 490000, true, true, false],
    ['Round Noir', 420000, true, false, true], ['Everyday Black', 350000, true, false, true],
    ['Vintage Amber', 460000, false, true, false], ['Pilot Sunset', 650000, false, true, true],
    ['Weekend Green', 410000, false, true, true], ['Minimal Round', 380000, false, false, true]
  ];
  for (let index = 0; index < original.length; index++) {
    const product = status(await server.request(`/products/${index + 1}`), 200).data;
    assert.equal(product.id, index + 1);
    assert.deepEqual([product.name, product.price, product.isFeatured, product.isBestSeller, product.isNew], original[index]);
  }
});

test('24 detailed products have consistent colors, sizes, all variants, descriptions and sold-out examples', () => {
  for (const product of seed.products) {
    assert.equal(typeof product.shortDescription, 'string');
    assert.ok(product.shortDescription.length > 20);
    assert.ok(Number.isSafeInteger(product.price) && product.price >= 0);
    assert.ok(seed.categories.some((category) => category.id === product.categoryId));
    assert.ok(product.colors.length >= 2 && product.colors.length <= 3);
    assert.equal(new Set(product.colors.map((c) => c.id)).size, product.colors.length);
    assert.ok(product.sizes.length >= 2);
    const pairs = new Set();
    for (const color of product.colors) {
      assert.equal(typeof color.id, 'string');
      assert.match(color.hex, /^#[a-f0-9]{6}$/i);
      assert.ok(color.images.length >= 2);
      assert.ok(color.images.every((src) => typeof src === 'string'));
    }
    for (const variant of product.variants) {
      assert.ok(product.colors.some((color) => color.id === variant.colorId));
      assert.ok(product.sizes.includes(variant.size));
      assert.ok(Number.isSafeInteger(variant.stock) && variant.stock >= 0);
      const key = JSON.stringify([variant.colorId, variant.size]);
      assert.ok(!pairs.has(key)); pairs.add(key);
    }
    assert.equal(pairs.size, product.colors.length * product.sizes.length);
    assert.ok(product.variants.some((variant) => variant.stock > 0));
    assert.ok(product.variants.some((variant) => variant.stock === 0));
    assert.ok(product.descriptionSections.length >= 2);
    for (const section of product.descriptionSections) {
      assert.equal(typeof section.title, 'string');
      assert.ok(section.paragraphs.length >= 1 && section.paragraphs.length <= 2);
      assert.ok(section.paragraphs.every((text) => typeof text === 'string' && text.length > 30));
      assert.equal(typeof section.imageAlt, 'string');
    }
  }
});

test('q searches literal case-insensitive product-name substrings', async () => {
  for (const q of ['Black', 'black', 'BLACK', 'Round', 'Gold', 'đ', '.*', '[', '', 'gọng']) {
    const result = status(await server.request(`/products?q=${encodeURIComponent(q)}`), 200);
    const expected = seed.products.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()));
    assert.deepEqual(result.data.map((p) => p.id), expected.map((p) => p.id), `q=${q}`);
  }
  assert.deepEqual(status(await server.request('/products?q=Black'), 200).data.map((p) => p.id), [1, 6]);
  assert.deepEqual(status(await server.request('/products?q=Classic&name_like=Black$'), 200).data.map((p) => p.id), [1]);
});

test('category, all boolean flags, price ranges, combined filters and review filters work', async () => {
  const cases = [
    ['categoryId=1', (p) => p.categoryId === 1], ['isFeatured=true', (p) => p.isFeatured],
    ['isBestSeller=true', (p) => p.isBestSeller], ['isNew=true', (p) => p.isNew],
    ['price_gte=400000&price_lte=500000', (p) => p.price >= 400000 && p.price <= 500000],
    ['q=Black&categoryId=1&isFeatured=true&price_lte=400000', (p) => p.name.includes('Black') && p.categoryId === 1 && p.isFeatured && p.price <= 400000]
  ];
  for (const [query, filter] of cases) {
    const result = status(await server.request(`/products?${query}`), 200).data;
    assert.deepEqual(result.map((p) => p.id), seed.products.filter(filter).map((p) => p.id));
  }
  assert.deepEqual(status(await server.request('/reviews?productId=1'), 200).data, seed.reviews.filter((r) => r.productId === 1));
  assert.equal(status(await server.request('/banners/1'), 200).data.id, 1);
  assert.equal(status(await server.request('/categories/1'), 200).data.id, 1);
  const banners = status(await server.request('/banners?isActive=true&_sort=order&_order=asc'), 200).data;
  assert.ok(banners.length >= 3);
  assert.deepEqual(banners.map((b) => b.order), [1, 2, 3]);
});

test('price and name sort in both directions', async () => {
  for (const field of ['price', 'name']) for (const direction of ['asc', 'desc']) {
    const result = status(await server.request(`/products?_sort=${field}&_order=${direction}`), 200).data;
    const values = result.map((p) => p[field]);
    const expected = seed.products.map((p) => p[field]).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    if (direction === 'desc') expected.reverse();
    assert.deepEqual(values, expected);
  }
});

test('pagination stays an array and exposes total count and navigation headers to React', async () => {
  const result = status(await server.request('/products?_page=1&_limit=8'), 200);
  assert.ok(Array.isArray(result.data)); assert.equal(result.data.length, 8);
  assert.equal(result.headers.get('x-total-count'), '24');
  assert.match(result.headers.get('link'), /rel="next"/);
  assert.match(result.headers.get('link'), /rel="last"/);
  assert.equal(result.headers.get('access-control-allow-origin'), ORIGIN);
  assert.match(result.headers.get('access-control-expose-headers').toLowerCase(), /x-total-count/);
  assert.match(result.headers.get('access-control-expose-headers').toLowerCase(), /link/);
  const second = status(await server.request('/products?_page=2&_limit=8'), 200);
  assert.deepEqual(second.data.map((p) => p.id), [9, 10, 11, 12, 13, 14, 15, 16]);
  const searched = status(await server.request('/products?q=Black&_page=1&_limit=1'), 200);
  assert.equal(searched.data[0].id, 1); assert.equal(searched.headers.get('x-total-count'), '2');
});

test('health, missing resources, CORS preflight and disallowed browser origins have meaningful responses', async () => {
  assert.deepEqual(status(await server.request('/health'), 200).data, { status: 'ok' });
  for (const resource of RESOURCES) for (const id of ['999999', 'unknown', '0', '-1']) {
    status(await server.request(`/${resource}/${id}`), 404);
  }
  status(await server.request('/unknown'), 404);
  status(await server.request('/products', { method: 'OPTIONS', headers: { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } }), 204);
  status(await server.request('/products', { headers: { Origin: 'https://unconfigured.example' } }), 403);
  assert.equal((await fetch(`${server.base}/products`)).status, 200); // Nonbrowser requests do not require Origin.
});

test('pagination links preserve HTTPS behind the deployment proxy', async () => {
  const page = status(await server.request('/products?_page=1&_limit=8', { headers: { 'X-Forwarded-Proto': 'https' } }), 200);
  assert.match(page.headers.get('link'), /<https:\/\//);
});

test('all referenced image URLs load from this API as images', async () => {
  const images = new Set();
  function visit(value) {
    if (typeof value === 'string' && value.startsWith('/images/')) images.add(value);
    else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  }
  visit(seed);
  assert.ok(images.size >= 150);
  for (const image of images) {
    const result = status(await server.request(image), 200);
    assert.match(result.headers.get('content-type'), /^image\//);
    assert.match(result.text, /PLACEHOLDER - DEMO/);
  }
});

test('each resource supports real POST, GET, PATCH, PUT, DELETE and subsequent reads', async () => {
  const cases = [
    ['products', { ...withoutId(seed.products[0]), name: 'Integration Sunglasses', marker: 'remove with PUT' }, { price: 460000 }],
    ['categories', { ...withoutId(seed.categories[0]), name: 'Integration Category', slug: 'integration-category' }, { name: 'Updated Category' }],
    ['banners', { ...withoutId(seed.banners[0]), title: 'Integration Banner' }, { isActive: false }],
    ['reviews', { ...withoutId(seed.reviews[0]), author: 'Integration reviewer (demo)' }, { rating: 3 }],
    ['orders', order(), { status: 'cancelled' }]
  ];
  for (const [resource, payload, patch] of cases) {
    const created = status(await server.request(`/${resource}`, { method: 'POST', body: payload }), 201).data;
    assert.ok(Number.isSafeInteger(created.id) && created.id > 0);
    const route = `/${resource}/${created.id}`;
    assert.deepEqual(status(await server.request(route), 200).data, created);
    assert.ok(status(await server.request(`/${resource}`), 200).data.some((record) => record.id === created.id));
    const changed = status(await server.request(route, { method: 'PATCH', body: patch }), 200).data;
    for (const [key, value] of Object.entries(patch)) assert.deepEqual(changed[key], value);
    const replacement = { ...changed }; delete replacement.marker;
    const replaced = status(await server.request(route, { method: 'PUT', body: replacement }), 200).data;
    assert.deepEqual(replaced, replacement);
    assert.deepEqual(status(await server.request(route), 200).data, replacement);
    status(await server.request(route, { method: 'DELETE' }), 200);
    status(await server.request(route), 404);
    assert.ok(!status(await server.request(`/${resource}`), 200).data.some((record) => record.id === created.id));
  }
});

test('duplicate IDs conflict and ID changes are rejected', async () => {
  for (const resource of RESOURCES.filter((r) => r !== 'orders')) {
    status(await server.request(`/${resource}`, { method: 'POST', body: seed[resource][0] }), 409);
    status(await server.request(`/${resource}/1`, { method: 'PATCH', body: { id: 1000 } }), 400);
  }
});

test('invalid product bodies, IDs, category references, images, stock and variant combinations are rejected', async () => {
  for (const body of [[], null, true, 42, 'invalid']) status(await server.request('/products', { method: 'POST', body }), 400);
  for (const id of [-1, 0, 1.5, Number.MAX_SAFE_INTEGER + 1, '123']) {
    status(await server.request('/products', { method: 'POST', body: { ...seed.products[0], id } }), 400);
  }
  const bad = [
    { price: -1 }, { price: '450000' }, { categoryId: 9999 }, { image: [] },
    { variants: 'invalid' }, { descriptionSections: [] }, { isNew: 'true' }
  ];
  const original = seed.products[0];
  for (const change of bad) status(await server.request('/products/1', { method: 'PATCH', body: change }), 400);
  for (const key of ['colorId', 'size', 'stock']) {
    const variants = clone(original.variants); variants[0][key] = key === 'stock' ? -1 : 'missing';
    status(await server.request('/products/1', { method: 'PATCH', body: { variants } }), 400);
  }
  const duplicates = clone(original.variants); duplicates[1] = duplicates[0];
  status(await server.request('/products/1', { method: 'PATCH', body: { variants: duplicates } }), 400);
  status(await server.request('/products/1', { method: 'PUT', body: { name: 'incomplete' } }), 400);
  assert.deepEqual(status(await server.request('/products/1'), 200).data, original);
});

test('validation protects every other resource and category deletion does not orphan products', async () => {
  for (const [resource, body] of [
    ['categories', { ...withoutId(seed.categories[0]), slug: '' }],
    ['banners', { ...withoutId(seed.banners[0]), order: -1 }],
    ['reviews', { ...withoutId(seed.reviews[0]), rating: 6 }],
    ['reviews', { ...withoutId(seed.reviews[0]), productId: 9999 }]
  ]) status(await server.request(`/${resource}`, { method: 'POST', body }), 400);
  status(await server.request('/categories/1', { method: 'DELETE' }), 409);
});

test('order totals, quantities, variants and sensitive fields are validated without inventory transactions', async () => {
  const payload = order();
  const stockBefore = seed.products[0].variants;
  for (const body of [
    { ...payload, total: 1 }, { ...payload, items: [] }, { ...payload, createdAt: 'invalid' },
    { ...payload, cardNumber: 'demo-not-allowed' },
    { ...payload, items: [{ ...payload.items[0], quantity: 0 }] },
    { ...payload, items: [{ ...payload.items[0], productId: 9999 }] },
    { ...payload, items: [{ ...payload.items[0], colorId: 'missing' }] }
  ]) status(await server.request('/orders', { method: 'POST', body }), 400);
  const created = status(await server.request('/orders', { method: 'POST', body: payload }), 201).data;
  assert.deepEqual(status(await server.request('/products/1'), 200).data.variants, stockBefore);
  status(await server.request(`/orders/${created.id}`, { method: 'DELETE' }), 200);
});

test('malformed JSON and missing JSON Content-Type fail meaningfully', async () => {
  const invalid = await fetch(`${server.base}/products`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad json' });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error, 'Malformed JSON request body.');
  const plain = await fetch(`${server.base}/products`, { method: 'POST', body: '{}' });
  assert.equal(plain.status, 415); await plain.text();
});

test('created, updated and deleted records persist across fresh server processes', async () => {
  const dbFile = path.join(directory, 'restart.json');
  let instance = await start(dbFile);
  try {
    const created = status(await instance.request('/categories', { method: 'POST', body: { ...withoutId(seed.categories[0]), name: 'Persisted', slug: 'persisted' } }), 201).data;
    status(await instance.request('/products/1', { method: 'PATCH', body: { price: 451000 } }), 200);
    status(await instance.request('/products/24', { method: 'DELETE' }), 200);
    await instance.stop();
    const before = await fs.readFile(dbFile, 'utf8');
    instance = await start(dbFile);
    assert.equal(await fs.readFile(dbFile, 'utf8'), before, 'Startup must not rewrite existing data.');
    assert.equal(status(await instance.request(`/categories/${created.id}`), 200).data.name, 'Persisted');
    assert.equal(status(await instance.request('/products/1'), 200).data.price, 451000);
    status(await instance.request('/products/24'), 404);
  } finally { await instance.stop(); }
});

test('corrupt existing databases fail startup and are never overwritten', async () => {
  const dbFile = path.join(directory, 'corrupt.json');
  const content = '{ deliberately invalid JSON';
  await fs.writeFile(dbFile, content);
  await assert.rejects(start(dbFile), /Server exited/);
  assert.equal(await fs.readFile(dbFile, 'utf8'), content);
});

test('reset refuses production, missing confirmation, and a database outside local data/', async () => {
  const script = path.join(ROOT, 'scripts', 'reset-db.js');
  for (const [env, args] of [
    [{ NODE_ENV: 'production' }, ['--confirm']], [{ NODE_ENV: 'development' }, []],
    [{ NODE_ENV: 'development', DB_FILE: path.join(directory, 'db.json') }, ['--confirm']]
  ]) {
    const result = spawnSync(process.execPath, [script, ...args], { cwd: ROOT, env: { ...process.env, DATABASE_URL: '', VERCEL: '', ...env }, windowsHide: true, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
  }
});

test('explicit development reset restores the seed and preserves a backup in an isolated local directory', async () => {
  const localTemporary = await fs.mkdtemp(path.join(ROOT, 'data', 'reset-test-'));
  const dbFile = path.join(localTemporary, 'db.json');
  const previous = '{"developmentTest":true}';
  try {
    await fs.writeFile(dbFile, previous);
    const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'reset-db.js'), '--confirm'], {
      cwd: ROOT, env: { ...process.env, DATABASE_URL: '', VERCEL: '', NODE_ENV: 'development', DB_FILE: dbFile }, windowsHide: true, encoding: 'utf8'
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(await fs.readFile(dbFile, 'utf8')), seed);
    const backup = (await fs.readdir(localTemporary)).find((filename) => filename.endsWith('.bak'));
    assert.ok(backup);
    assert.equal(await fs.readFile(path.join(localTemporary, backup), 'utf8'), previous);
  } finally { await fs.rm(localTemporary, { recursive: true, force: true }); }
});

test('the documented smoke command verifies and cleans up its own temporary record', () => {
  const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'smoke.js'), server.base], {
    cwd: ROOT, windowsHide: true, encoding: 'utf8', timeout: 30000
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /DELETE passed; subsequent GET returned 404/);
});
