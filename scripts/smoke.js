'use strict';

// Explicitly invoked remote/local smoke check. Creates only its own temporary category.
async function main() {
  if (!process.argv[2]) throw new Error('Usage: node scripts/smoke.js API_BASE_URL [--keep]');
  const configured = new URL(process.argv[2]);
  if (!['http:', 'https:'].includes(configured.protocol) || configured.pathname !== '/' || configured.search || configured.hash) {
    throw new Error('Supply the API origin, for example http://localhost:3000');
  }
  const base = configured.origin;
  const keep = process.argv.includes('--keep');
  async function request(route, method = 'GET', body) {
    const response = await fetch(`${base}${route}`, {
      method, signal: AbortSignal.timeout(15000),
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    });
    const data = await response.json();
    return { status: response.status, data };
  }
  const health = await request('/health');
  if (health.status !== 200 || health.data.status !== 'ok') throw new Error('Health check failed.');
  const products = await request('/products?_page=1&_limit=2');
  if (products.status !== 200 || !Array.isArray(products.data)) throw new Error('Product array check failed.');
  const existing = await request('/categories');
  if (existing.status !== 200 || !existing.data[0]) throw new Error('A category is needed as the smoke template.');
  const { id: _id, ...template } = existing.data[0];
  const created = await request('/categories', 'POST', { ...template, name: 'Temporary smoke category', slug: `smoke-${Date.now()}` });
  if (created.status !== 201 || !Number.isSafeInteger(created.data.id)) throw new Error(`POST failed: ${JSON.stringify(created)}`);
  const route = `/categories/${created.data.id}`;
  try {
    const read = await request(route);
    if (read.status !== 200 || read.data.id !== created.data.id) throw new Error('Created record could not be read.');
    console.log(`GET health/products and POST/GET category passed: ${base}${route}`);
    if (keep) console.log(`Record kept for persistence testing. Restart/redeploy, GET this URL, then DELETE it: ${base}${route}`);
  } finally {
    if (!keep) {
      const removed = await request(route, 'DELETE');
      if (removed.status !== 200 || (await request(route)).status !== 404) throw new Error(`DELETE check failed; inspect ${base}${route}`);
      console.log('DELETE passed; subsequent GET returned 404.');
    }
  }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
