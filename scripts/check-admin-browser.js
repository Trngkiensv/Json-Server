'use strict';

// Optional real-browser check using an installed Chromium/Edge executable.
// No browser dependencies are added to this small API project.
// Usage: node scripts/check-admin-browser.js [--neon] "C:\...\msedge.exe"
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn, fork } = require('node:child_process');
process.env.NODE_ENV = 'test';
const { createApp } = require('../src/server');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function connect(url) {
  const socket = new WebSocket(url); const pending = new Map(); const events = [];
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  let sequence = 0;
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const request = pending.get(message.id); if (!request) return;
      pending.delete(message.id); clearTimeout(request.timeout);
      if (message.error) request.reject(new Error(message.error.message)); else request.resolve(message.result);
    } else events.push(message);
  });
  return {
    events, close: () => socket.close(),
    send(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`Browser command timed out: ${method}`)); }, 10000);
        pending.set(id, { resolve, reject, timeout }); socket.send(JSON.stringify({ id, method, params }));
      });
    }
  };
}

async function launchNeonFixture(directory) {
  // Keep the PostgreSQL WASM runtime outside the CDP/WebSocket process.
  // The fixture uses a temporary in-memory database, never DATABASE_URL or .env.
  const child = fork(path.join(__dirname, '..', 'tests', 'helpers', 'neon-browser-server.js'), [directory], {
    windowsHide: true, execArgv: [], env: { NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc']
  });
  let output = '';
  const capture = (chunk) => { output = (output + chunk).slice(-3000); };
  child.stdout.on('data', capture); child.stderr.on('data', capture);
  async function close() {
    if (child.exitCode !== null || child.signalCode !== null) return;
    await new Promise((resolve) => {
      const timeout = setTimeout(() => child.kill(), 5000);
      child.once('exit', () => { clearTimeout(timeout); resolve(); });
      if (child.connected) child.send({ type: 'shutdown' }); else child.kill();
    });
  }
  try {
    const port = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { cleanup(); reject(new Error('PostgreSQL browser fixture startup timed out.')); }, 30000);
      const failed = (error) => { cleanup(); reject(error); };
      const exited = (code) => failed(new Error(`PostgreSQL browser fixture exited (${code}): ${output}`));
      const message = (value) => {
        if (value?.type === 'ready' && Number.isInteger(value.port) && value.port > 0) { cleanup(); resolve(value.port); }
        else if (value?.type === 'error') failed(new Error('PostgreSQL browser fixture could not start.'));
      };
      const cleanup = () => {
        clearTimeout(timeout); child.off('error', failed); child.off('exit', exited); child.off('message', message);
      };
      child.once('error', failed); child.once('exit', exited); child.on('message', message);
    });
    return { origin: `http://127.0.0.1:${port}`, close };
  } catch (error) { await close(); throw error; }
}

async function main() {
  const args = process.argv.slice(2);
  const browserPath = args.find((arg) => arg !== '--neon');
  const neonMode = args.includes('--neon');
  if (!browserPath) throw new Error('Supply the path of an installed Chrome/Edge executable.');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sunglasses-browser-'));
  let server, browser, cdp, neonFixture;
  try {
    const config = { dbFile: path.join(directory, 'db.json'), host: '127.0.0.1', port: 0, corsOrigins: ['http://localhost:5173'] };
    let origin;
    if (neonMode) {
      neonFixture = await launchNeonFixture(directory);
      origin = neonFixture.origin;
      console.log('Browser: using isolated PostgreSQL/PGlite state through the Neon adapter.');
    } else {
      const app = createApp(config);
      server = await new Promise((resolve) => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
      origin = `http://127.0.0.1:${server.address().port}`;
    }
    const profile = path.join(directory, 'browser-profile');
    browser = spawn(browserPath, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1440,1000', 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let browserLog = ''; browser.stderr.on('data', (chunk) => { browserLog += chunk; });
    browser.on('error', (error) => { browserLog += error.message; });
    let port;
    for (let attempt = 0; attempt < 100; attempt++) {
      try { port = Number((await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]); break; } catch {}
      if (browser.exitCode !== null) throw new Error(`Browser exited: ${browserLog.slice(-1500)}`);
      await delay(100);
    }
    if (!port) throw new Error(`Browser did not start: ${browserLog.slice(-1500)}`);
    // A fresh target avoids attaching to Chromium's initial tab while its renderer starts.
    const page = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    cdp = await connect(page.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable'); await cdp.send('Page.enable');
    const evaluate = async (expression) => {
      const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ': ' + result.exceptionDetails.exception?.description);
      return result.result.value;
    };
    const waitFor = async (expression, label) => {
      for (let attempt = 0; attempt < 80; attempt++) { if (await evaluate(expression)) return; await delay(100); }
      throw new Error(`UI timed out: ${label}`);
    };
    await cdp.send('Page.navigate', { url: `${origin}/admin/data.html` });
    await waitFor('document.querySelectorAll("#resources-list [data-resource]").length === 5', 'resource sidebar');
    await waitFor('document.body.textContent.includes("Classic Black")', 'loaded product table');
    console.log('Browser: admin loaded all resources and rendered products.');
    // UI-specific interactions are kept in a small helper below so selectors are reviewable.
    await exerciseUI({ evaluate, waitFor, cdp, origin });
    await exerciseStudio({ evaluate, waitFor, cdp, origin });
    await exerciseRules({ evaluate, waitFor, cdp, origin });
    await exerciseTemplates({ evaluate, waitFor, cdp, origin });
    const exceptions = cdp.events.filter((event) => event.method === 'Runtime.exceptionThrown');
    assert.equal(exceptions.length, 0, 'Browser JavaScript exceptions occurred.');
    console.log('Browser checks passed without JavaScript exceptions.');
  } finally {
    if (cdp) cdp.close();
    if (browser && browser.exitCode === null) {
      await new Promise((resolve) => { const timeout = setTimeout(resolve, 5000); browser.once('exit', () => { clearTimeout(timeout); resolve(); }); browser.kill(); });
    }
    if (server) await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
    if (neonFixture) await neonFixture.close();
    const resolved = path.resolve(directory);
    assert.equal(path.dirname(resolved).toLowerCase(), path.resolve(os.tmpdir()).toLowerCase());
    // Chromium's child processes can release the temporary profile slightly later.
    await fs.rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
}

async function exerciseUI({ evaluate, waitFor, cdp }) {
  const click = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const fill = (selector, value) => evaluate(`(() => {const el=document.querySelector(${JSON.stringify(selector)}); el.value=${JSON.stringify(value)}; el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const api = (resource) => evaluate(`fetch('/${resource}').then(r=>r.json())`);
  await fill('#search-input', 'Black');
  assert.equal(await evaluate('document.querySelectorAll("#table-body tr").length'), 2);
  await fill('#search-input', ''); await click('#page-next');
  assert.equal(await evaluate('document.querySelector("#table-body tr").dataset.recordId'), '11');
  await click('#page-prev'); await click('#add-record');
  await waitFor('document.querySelector("#record-dialog").open', 'create dialog');
  await fill('[name="name"]', 'Browser demo product');
  await click('#record-submit');
  await waitFor('!document.querySelector("#record-dialog").open', 'create product');
  const created = (await api('products')).find((record) => record.name === 'Browser demo product');
  assert.ok(created && typeof created.id === 'number');
  await fill('#search-input', 'Browser demo product');
  await waitFor('document.querySelectorAll("#table-body tr").length === 1', 'created product row');
  await click('[aria-label="Sửa bản ghi #' + created.id + '"]');
  await click('#record-json-tab');
  await fill('#record-json', JSON.stringify({ ...created, price: -1 })); await click('#record-submit');
  await waitFor('!document.querySelector("#record-error").hidden', 'invalid price feedback');
  assert.equal((await api('products/' + created.id)).price, created.price);
  await fill('#record-json', JSON.stringify({ ...created, price: 477000 })); await click('#record-submit');
  await waitFor('!document.querySelector("#record-dialog").open', 'JSON update');
  assert.equal((await api('products/' + created.id)).price, 477000);
  await waitFor('document.querySelector("#table-body").textContent.includes("477.000")', 'updated row');
  await click('[aria-label="Xóa bản ghi #' + created.id + '"]'); await click('#confirm-accept');
  await waitFor('document.querySelector("#resource-count").textContent === "24"', 'delete refresh');
  assert.equal(await evaluate(`fetch('/products/${created.id}').then(r=>r.status)`), 404);
  await fill('#search-input', '');
  console.log('Browser: search, pagination, create, JSON edit, validation and delete passed.');

  await click('#tab-schema'); await click('#schema-add');
  await fill('#schema-body tr:last-child .schema-name', 'brand');
  await fill('#schema-body tr:last-child .schema-default', JSON.stringify('Browser Brand'));
  await click('#schema-body tr:last-child .schema-checkbox'); await click('#schema-save');
  await waitFor('document.querySelector("#schema-dirty").textContent === "Cấu trúc đã được lưu" && !!document.querySelector("tr[data-field=brand]")', 'save added field');
  assert.ok((await api('products')).every((record) => record.brand === 'Browser Brand'));
  assert.ok(await evaluate('document.querySelector("tr[data-field=price] .schema-name").disabled'));
  await fill('tr[data-field=brand] .schema-name', 'manufacturer'); await click('#schema-save');
  await waitFor('!!document.querySelector("tr[data-field=manufacturer]") && document.querySelector("#schema-dirty").textContent === "Cấu trúc đã được lưu"', 'rename field');
  assert.ok((await api('products')).every((record) => record.manufacturer === 'Browser Brand' && !Object.hasOwn(record, 'brand')));
  await click('tr[data-field=manufacturer] .danger');
  await waitFor('document.querySelector("#confirm-dialog").open', 'remove field confirmation');
  await click('#confirm-accept');
  await waitFor('!document.querySelector("tr[data-field=manufacturer]") && !document.querySelector("#schema-save").disabled', 'field marked for removal');
  await click('#schema-save');
  await waitFor('document.querySelector("#schema-dirty").textContent === "Cấu trúc đã được lưu" && !document.querySelector("tr[data-field=manufacturer]")', 'remove field');
  assert.ok((await api('products')).every((record) => !Object.hasOwn(record, 'manufacturer')));
  console.log('Browser: custom field defaults, protected core fields, rename and delete passed.');

  await click('[data-resource=orders]'); await click('#tab-records');
  await waitFor('!document.querySelector("#records-empty").hidden && !document.querySelector("#add-record").disabled', 'empty orders state');
  await click('#add-record'); await waitFor('document.querySelector("#record-dialog").open', 'order form');
  await click('#record-submit'); await waitFor('!document.querySelector("#record-dialog").open', 'order creation');
  assert.equal((await api('orders')).length, 1);
  await click('[data-resource=banners]');
  await waitFor('!document.querySelector("#add-record").disabled && document.querySelector("#resource-title").textContent === "Banner" && document.querySelector("#table-body tr")?.dataset.recordId === "1"', 'banner table');
  await click('[aria-label="Sửa bản ghi #1"]'); await click('#record-submit');
  await waitFor('!document.querySelector("#record-dialog").open', 'optional banner form field');
  console.log('Browser: empty-resource order creation and optional-field banner editing passed.');

  await click('[data-resource=products]');
  await waitFor('document.querySelector("#table-body").textContent.includes("Classic Black")', 'return to products');
  await evaluate('document.querySelector("#toast-region").replaceChildren(); window.scrollTo(0,0)');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  const screenshots = path.join(__dirname, '..', 'data');
  const desktop = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await fs.writeFile(path.join(screenshots, 'admin-desktop.png'), Buffer.from(desktop.data, 'base64'));
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.ok(await evaluate('document.documentElement.scrollWidth <= 392'), 'Mobile page should not overflow horizontally.');
  const mobile = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await fs.writeFile(path.join(screenshots, 'admin-mobile.png'), Buffer.from(mobile.data, 'base64'));
  console.log('Browser: desktop/mobile layouts passed; screenshots in data/admin-desktop.png and data/admin-mobile.png.');
}

async function exerciseStudio({ evaluate, waitFor, cdp, origin }) {
  const click = (selector) => evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
  const fill = (selector, value, type = 'input') => evaluate('(() => {const el=document.querySelector(' + JSON.stringify(selector) + '); el.value=' + JSON.stringify(value) + '; el.dispatchEvent(new Event(' + JSON.stringify(type) + ',{bubbles:true}));})()');
  const api = (route) => evaluate('fetch(' + JSON.stringify(route) + ').then(async r=>({status:r.status, body:await r.json(), headers:Object.fromEntries(r.headers)}))');
  const saved = () => waitFor('document.querySelector("#save-state").dataset.state === "saved"', 'studio save');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.navigate', { url: origin + '/admin/' });
  await waitFor('document.querySelectorAll(".endpoint-item").length === 30 && document.querySelector("#endpoint-name").value', 'studio endpoint list');
  await click('#try-endpoint');
  await waitFor('document.querySelector("#try-status").textContent === "200" && !document.querySelector("#try-endpoint").disabled', 'live API request');
  assert.equal(JSON.parse(await evaluate('document.querySelector("#try-output").textContent')).length, 24);

  await click('#new-endpoint'); await waitFor('document.querySelector("#endpoint-dialog").open', 'new endpoint dialog');
  await fill('#create-name', 'User profile');
  await fill('#create-path', '/demo/users/:id'); await click('#create-submit');
  await waitFor('!document.querySelector("#endpoint-dialog").open && document.querySelector("#endpoint-path").value === "/demo/users/:id"', 'endpoint created');
  const body = { id: '{{params.id}}', name: 'Alex Nguyen', email: 'alex@example.com', source: '{{query.source}}', profile: { role: 'customer', verified: true }, preferences: { style: 'classic', color: 'black' }, orders: [{ id: 101, status: 'delivered' }] };
  await fill('#response-body', JSON.stringify(body));
  await fill('#response-status', '201'); await fill('#endpoint-delay', '80');
  await click('#tab-headers'); await fill('#response-headers', '{"X-Mock-Studio":"browser-check"}');
  await click('#save-endpoint'); await saved();
  const result = await api('/demo/users/42?source=browser');
  assert.equal(result.status, 201); assert.equal(result.body.id, '42'); assert.equal(result.body.source, 'browser');
  assert.equal(result.headers['x-mock-studio'], 'browser-check');
  await fill('#endpoint-name', 'User profile (autosaved)'); await saved();
  assert.equal((await api('/admin-api/mock/endpoints')).body.endpoints.find((item) => item.path === '/demo/users/:id').name, 'User profile (autosaved)');
  await fill('#endpoint-name', 'User profile');
  await evaluate('for (let count=0; count<3; count++) document.querySelector("#save-endpoint").click()');
  await saved(); assert.ok(await evaluate('document.querySelector("#editor-error").hidden'));

  await click('#tab-body'); await fill('#response-body', '{"unfinished":');
  await waitFor('!document.querySelector("#editor-error").hidden', 'invalid response JSON feedback');
  await delay(1100);
  assert.equal((await api('/demo/users/42')).body.name, 'Alex Nguyen', 'Invalid JSON must preserve the last saved response.');
  await fill('#response-body', JSON.stringify(body)); await click('#format-json');
  assert.ok((await evaluate('document.querySelector("#response-body").value')).includes('\n'));
  await click('#save-endpoint'); await saved();

  await click('#add-response'); await waitFor('document.querySelector("#response-dialog").open', 'response dialog');
  await fill('#create-response-name', 'User not found'); await fill('#create-response-status', '404');
  await click('#response-create-form button.primary-button');
  await waitFor('!document.querySelector("#response-dialog").open && document.querySelector("#response-status").value === "404"', 'response variant created');
  await click('#set-default'); await click('#save-endpoint'); await saved();
  assert.equal((await api('/demo/users/99')).status, 404);
  await fill('#try-path', '/demo/users/99'); await click('#try-endpoint');
  await waitFor('document.querySelector("#try-status").textContent === "404" && !document.querySelector("#try-endpoint").disabled', 'mock error response in playground');
  await click('#tab-logs'); await waitFor('document.querySelectorAll(".log-item").length >= 3', 'request logs');
  await click('#tab-history'); assert.ok(await evaluate('document.querySelectorAll(".history-item").length >= 1'));
  await click('.history-item button'); await waitFor('document.querySelector("#confirm-dialog").open', 'restore confirmation');
  await click('#confirm-action'); await saved();
  await waitFor('document.querySelector("#response-status").value === "201"', 'restored response');
  assert.equal((await api('/demo/users/42')).status, 201);
  console.log('Browser: studio create, JSON validation/autosave, status/delay/headers, response variants, history restore and logs passed.');

  await click('#tab-body'); await fill('#try-path', '/demo/users/42?source=playground'); await click('#try-endpoint');
  await waitFor('document.querySelector("#try-status").textContent === "201" && !document.querySelector("#try-endpoint").disabled', 'restored request');
  await evaluate('document.querySelector("#toast-region").replaceChildren(); window.scrollTo(0,0)');
  assert.ok(await evaluate('document.documentElement.scrollWidth <= 1442'), 'Studio desktop should not overflow.');
  const directory = path.join(__dirname, '..', 'data');
  const desktop = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await fs.writeFile(path.join(directory, 'studio-desktop.png'), Buffer.from(desktop.data, 'base64'));
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.ok(await evaluate('document.documentElement.scrollWidth <= 392'), 'Studio mobile should not overflow.');
  const mobile = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await fs.writeFile(path.join(directory, 'studio-mobile.png'), Buffer.from(mobile.data, 'base64'));

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await click('[data-endpoint-id="native-products-list"]');
  await waitFor('document.querySelector("#endpoint-mode").value === "live"', 'native live mode');
  assert.ok(await evaluate('document.querySelector("#response-body").readOnly'));
  await click('#enable-mock'); await fill('#response-body', '{"items":[],"custom":true}');
  await click('#save-endpoint'); await saved();
  assert.deepEqual((await api('/products')).body, { items: [], custom: true });
  await cdp.send('Page.navigate', { url: origin + '/admin/data.html' });
  await waitFor('document.querySelector("#table-body")?.textContent.includes("Classic Black")', 'real-data dashboard with public mock enabled');
  assert.equal((await api('/products')).body.custom, true);
  await cdp.send('Page.navigate', { url: origin + '/admin/' });
  await waitFor('document.querySelector("#endpoint-mode")?.value === "mock" && document.querySelector("#endpoint-path").value === "/products"', 'persisted native mock in studio');
  await click('#delete-endpoint'); await waitFor('document.querySelector("#confirm-dialog").open', 'reset native dialog'); await click('#confirm-action');
  await waitFor('document.querySelector("#endpoint-mode").value === "live" && document.querySelector("#save-state").dataset.state === "saved"', 'native endpoint reset');
  assert.equal((await api('/products')).body.length, 24);
  console.log('Browser: native mock switch/reset and responsive studio layouts passed; screenshots in data/studio-*.png.');
}

async function exerciseRules({ evaluate, waitFor, cdp, origin }) {
  const click = (selector) => evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
  const fill = (selector, value, event = 'input') => evaluate('(() => {const el=document.querySelector(' + JSON.stringify(selector) + '); el.value=' + JSON.stringify(value) + '; el.dispatchEvent(new Event(' + JSON.stringify(event) + ',{bubbles:true}));})()');
  const saved = () => waitFor('document.querySelector("#save-state").dataset.state === "saved"', 'rule configuration save');
  const condition = (index, source, property, comparator, value) => evaluate('(() => { const row=document.querySelectorAll("#rule-dialog .rule-condition")[' + index + ']; const values=' + JSON.stringify({ source, property, comparator, value }) + '; for(const [key,value] of Object.entries(values)){const input=row.querySelector(".rule-"+key); input.value=value; input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));}})()');
  await click('#new-endpoint'); await waitFor('document.querySelector("#endpoint-dialog").open', 'conditional endpoint dialog');
  await fill('#create-name', 'Conditional user response'); await fill('#create-method', 'POST', 'change'); await fill('#create-path', '/rule-demo/users/:id');
  await click('#create-submit');
  await waitFor('!document.querySelector("#endpoint-dialog").open && document.querySelector("#endpoint-path").value === "/rule-demo/users/:id"', 'conditional endpoint created');
  await fill('#response-body', '{"result":"fallback"}'); await click('#save-endpoint'); await saved();
  await click('#add-response'); await waitFor('document.querySelector("#response-dialog").open', 'conditional response dialog');
  await fill('#create-response-name', 'Michael Scott'); await fill('#create-response-status', '202'); await click('#response-create-form button.primary-button');
  await waitFor('!document.querySelector("#response-dialog").open && document.querySelector("#response-status").value === "202"', 'conditional response created');
  await fill('#response-body', '{"result":"matched","manager":"Michael Scott"}'); await click('#save-endpoint'); await saved();
  await click('#tab-rules'); await click('#new-rule'); await waitFor('document.querySelector("#rule-dialog").open', 'rule editor opened');
  await fill('#rule-name', 'Manager at Dunder Mifflin');
  await condition(0, 'body', 'user.name', 'equal', 'Michael Scott');
  assert.ok((await evaluate('document.querySelector("#rule-preview").textContent')).includes('Michael Scott'));
  assert.ok(await evaluate('(() => { const color=getComputedStyle(document.body).backgroundColor; const match=color.match(/[0-9]+/g); return match && Number(match[0])<70 && Number(match[1])<70 && Number(match[2])<70; })()'), 'Studio should have a dark background.');
  const directory = path.join(__dirname, '..', 'data');
  const screenshot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await fs.writeFile(path.join(directory, 'rules-desktop.png'), Buffer.from(screenshot.data, 'base64'));
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.ok(await evaluate('document.documentElement.scrollWidth <= 392'), 'Mobile rule editor should not overflow.');
  const mobile = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await fs.writeFile(path.join(directory, 'rules-mobile.png'), Buffer.from(mobile.data, 'base64'));
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await evaluate('document.querySelector("#rule-dialog .rule-group").querySelector("[data-action=add-condition]").click()');
  await condition(1, 'query', 'tenant', 'equal', 'dunder');
  await evaluate('document.querySelector("#rule-dialog .rule-group").querySelector("[data-action=add-group]").click()');
  await waitFor('document.querySelectorAll("#rule-dialog .rule-group").length === 2', 'nested condition group');
  await evaluate('document.querySelectorAll("#rule-dialog .rule-group")[1].querySelector("[data-operator=OR]").click()');
  await condition(2, 'header', 'X-Team', 'equal', 'Sales');
  await evaluate('document.querySelectorAll("#rule-dialog .rule-group")[1].querySelector("[data-action=add-condition]").click()');
  await condition(3, 'params', 'id', 'equal', '42');
  await click('#rule-save'); await waitFor('!document.querySelector("#rule-dialog").open', 'rule created'); await saved();
  assert.equal(await evaluate('document.querySelectorAll(".rule-card").length'), 1);
  await fill('#try-path', '/rule-demo/users/7?tenant=dunder');
  await fill('#try-body', '{"user":{"name":"Michael Scott"}}'); await fill('#try-request-headers', '{"X-Team":"Sales"}');
  await click('#try-endpoint'); await waitFor('document.querySelector("#try-status").textContent === "202" && !document.querySelector("#try-endpoint").disabled', 'AND OR conditions matched in playground');
  assert.equal(JSON.parse(await evaluate('document.querySelector("#try-output").textContent')).result, 'matched');
  await fill('#try-body', '{"user":{"name":"Dwight Schrute"}}'); await click('#try-endpoint');
  await waitFor('document.querySelector("#try-status").textContent === "200" && !document.querySelector("#try-endpoint").disabled', 'unmatched conditions use fallback');
  assert.equal(JSON.parse(await evaluate('document.querySelector("#try-output").textContent')).result, 'fallback');
  await fill('#try-body', '{"user":{"name":"Michael Scott"}}'); await fill('#try-request-headers', '{}'); await fill('#try-path', '/rule-demo/users/42?tenant=dunder'); await click('#try-endpoint');
  await waitFor('document.querySelector("#try-status").textContent === "202" && !document.querySelector("#try-endpoint").disabled', 'nested OR uses URL parameter');
  await click('.rule-card [data-action=toggle-rule]'); await saved(); await click('#try-endpoint');
  await waitFor('document.querySelector("#try-status").textContent === "200" && !document.querySelector("#try-endpoint").disabled', 'disabled rule falls back');
  await click('.rule-card [data-action=toggle-rule]'); await saved();
  await click('.rule-card [data-action=edit-rule]'); await waitFor('document.querySelector("#rule-dialog").open', 'rule edit dialog');
  await condition(0, 'body', 'user.name', 'regex', '[');
  await click('#rule-save'); await waitFor('document.querySelector("#rule-dialog").open && !document.querySelector("#rule-error").hidden && document.querySelector("#rule-error").textContent', 'invalid regex stays in editor');
  await click('#rule-cancel');
  await click('#try-endpoint'); await waitFor('document.querySelector("#try-status").textContent === "202" && !document.querySelector("#try-endpoint").disabled', 'cancelled invalid draft preserves saved rule');
  await evaluate('window.__ruleOriginalFetch=window.fetch; window.fetch=(...args)=>String(args[0]).endsWith("/admin-api/mock/rules/validate") ? new Promise(resolve=>setTimeout(resolve,400)).then(()=>window.__ruleOriginalFetch(...args)) : window.__ruleOriginalFetch(...args)');
  await click('.rule-card [data-action=edit-rule]'); await fill('#rule-name', 'Cancelled pending change'); await click('#rule-save');
  await waitFor('document.querySelector("#rule-save").disabled', 'rule validation pending');
  assert.ok(await evaluate('document.querySelector("#rule-name").disabled'), 'Pending validation must protect draft inputs.');
  await click('#rule-cancel'); await delay(30); await click('#new-rule'); await fill('#rule-name', 'New draft after cancellation');
  await delay(700);
  assert.ok(await evaluate('document.querySelector("#rule-dialog").open'), 'A cancelled validation must not close a later dialog.');
  assert.equal(await evaluate('document.querySelector("#rule-name").value'), 'New draft after cancellation');
  assert.ok(!(await evaluate('document.querySelector(".rule-card").textContent')).includes('Cancelled pending change'));
  await click('#rule-cancel');
  await evaluate('window.fetch=window.__ruleOriginalFetch; delete window.__ruleOriginalFetch');
  await cdp.send('Page.navigate', { url: origin + '/admin/' });
  await waitFor('document.querySelectorAll(".endpoint-item").length === 32', 'rule endpoint retained after refresh');
  await click('[data-endpoint-id="' + await evaluate('fetch("/admin-api/mock/endpoints").then(r=>r.json()).then(r=>r.endpoints.find(e=>e.path==="/rule-demo/users/:id").id)') + '"]');
  await waitFor('document.querySelector("#endpoint-path").value === "/rule-demo/users/:id"', 'conditional endpoint reloaded');
  const responseId = await evaluate('fetch("/admin-api/mock/endpoints").then(r=>r.json()).then(r=>r.endpoints.find(e=>e.path==="/rule-demo/users/:id").id).then(id=>fetch("/admin-api/mock/endpoints/"+id)).then(r=>r.json()).then(e=>e.responses.find(r=>r.name==="Michael Scott").id)');
  await fill('#response-select', responseId, 'change'); await click('#tab-rules');
  assert.equal(await evaluate('document.querySelectorAll(".rule-card").length'), 1);
  console.log('Browser: dark theme, rule builder AND/OR groups, body/query/header/URL matching, fallback, toggles, invalid drafts and refresh persistence passed; screenshots in data/rules-*.png.');
}

async function exerciseTemplates({ evaluate, waitFor, cdp, origin }) {
  const click = (selector) => evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
  const fill = (selector, value, event = 'input') => evaluate('(() => {const el=document.querySelector(' + JSON.stringify(selector) + '); el.value=' + JSON.stringify(value) + '; el.dispatchEvent(new Event(' + JSON.stringify(event) + ',{bubbles:true}));})()');
  const saved = () => waitFor('document.querySelector("#save-state").dataset.state === "saved"', 'template save');
  const endpoint = () => evaluate('fetch("/admin-api/mock/endpoints").then(r=>r.json()).then(r=>r.endpoints.find(e=>e.path==="/template/reviews")).then(e=>fetch("/admin-api/mock/endpoints/"+e.id)).then(r=>r.json())');
  const template = '{"id":104,"productId":{{body.productId}},"userName":"{{body.userName}}","rating":{{body.rating}},"title":"{{body.title}}","comment":"{{body.comment}}","color":"{{body.color}}","size":"{{body.size}}","images":[],"createdAt":"{{body.createdAt}}"}';
  const body = { productId: 7, userName: 'Mai "Nguyễn" \\ shop\n{{query.literal}}', rating: 5, title: 'Kính đẹp', comment: 'Đã nhận hàng', color: 'Đen', size: 'M', createdAt: '2026-12-01T12:00:00.000Z' };
  await click('#new-endpoint'); await waitFor('document.querySelector("#endpoint-dialog").open', 'template endpoint dialog');
  await fill('#create-name', 'Review template'); await fill('#create-method', 'POST', 'change'); await fill('#create-path', '/template/reviews'); await click('#create-submit');
  await waitFor('!document.querySelector("#endpoint-dialog").open && document.querySelector("#endpoint-path").value === "/template/reviews"', 'template endpoint created');
  await click('#tab-body'); await fill('#response-body', template); await fill('#response-status', '201');
  assert.ok((await evaluate('document.querySelector("#json-validity").textContent')).includes('Template hợp lệ'));
  await click('#format-json');
  const formatted = await evaluate('document.querySelector("#response-body").value');
  assert.match(formatted, /"productId": \{\{body\.productId\}\}/);
  await click('#save-endpoint'); await saved();
  let stored = await endpoint();
  assert.equal(stored.responses[0].bodyTemplate, formatted); assert.equal(stored.responses[0].body, null);
  await fill('#try-body', JSON.stringify(body)); await click('#try-endpoint');
  await waitFor('document.querySelector("#try-status").textContent === "201" && !document.querySelector("#try-endpoint").disabled', 'typed template playground response');
  const result = JSON.parse(await evaluate('document.querySelector("#try-output").textContent'));
  assert.deepEqual(result, { id: 104, ...body, images: [] });
  assert.equal(typeof result.productId, 'number'); assert.equal(typeof result.rating, 'number');

  await fill('#response-body', '{"productId":{{body.productId}}1}');
  await waitFor('!document.querySelector("#editor-error").hidden', 'invalid template feedback');
  await delay(1100);
  assert.equal((await endpoint()).revision, stored.revision, 'Invalid template must preserve saved data.');
  await fill('#response-body', formatted); await click('#save-endpoint'); await saved();
  await cdp.send('Page.navigate', { url: origin + '/admin/' });
  await waitFor('document.querySelectorAll(".endpoint-item").length === 33 && document.querySelector("#endpoint-name").value', 'template retained after refresh');
  stored = await endpoint(); await click('[data-endpoint-id="' + stored.id + '"]');
  await waitFor('document.querySelector("#endpoint-path").value === "/template/reviews"', 'template editor reloaded');
  assert.equal(await evaluate('document.querySelector("#response-body").value'), formatted);

  await fill('#response-body', '{"plain":true}'); await click('#save-endpoint'); await saved();
  stored = await endpoint();
  assert.equal(Object.hasOwn(stored.responses[0], 'bodyTemplate'), false, 'Switching to JSON clears the old template.');
  assert.deepEqual(stored.responses[0].body, { plain: true });
  await click('#tab-history'); await click('.history-item button');
  await waitFor('document.querySelector("#confirm-dialog").open', 'template history restore dialog');
  await click('#confirm-action'); await saved();
  await waitFor('document.querySelector("#response-body").value.includes("{{body.productId}}")', 'template restored from history');
  assert.equal((await endpoint()).responses[0].bodyTemplate, formatted);
  await click('#tab-body');
  assert.ok(await evaluate('document.documentElement.scrollWidth <= 1442'), 'Template desktop should not overflow.');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.ok(await evaluate('document.documentElement.scrollWidth <= 392'), 'Template hint should fit on mobile.');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  console.log('Browser: review template paste, typed response, escaping, Format, invalid draft protection, refresh, JSON switch and history restore passed.');
}

main().catch((error) => { console.error(error.stack); process.exitCode = 1; });
