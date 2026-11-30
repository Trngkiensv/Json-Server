'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
process.env.NODE_ENV = 'test';
const { getConfig } = require('../src/config');
const { createApp } = require('../src/server');
const run = promisify(execFile);
const ROOT = path.resolve(__dirname, '..');
const DATABASE_URL = 'postgresql://test-user:example@ep-test.us-east-1.aws.neon.tech/test-db?sslmode=require';

test('Vercel requires PostgreSQL configuration and selects separate preview and production namespaces', () => {
  assert.throws(() => getConfig({ VERCEL: '1' }), /DATABASE_URL is required/);
  const production = getConfig({ VERCEL: '1', VERCEL_ENV: 'production', DATABASE_URL });
  const preview = getConfig({ VERCEL: '1', VERCEL_ENV: 'preview', DATABASE_URL });
  assert.equal(production.databaseNamespace, 'sunglasses');
  assert.equal(preview.databaseNamespace, 'sunglasses-preview');
  assert.equal(production.databaseUrl, DATABASE_URL);
  assert.equal(production.isVercel, true);
  assert.equal(getConfig({ DATABASE_URL }).databaseNamespace, 'sunglasses');
  assert.equal(getConfig({ VERCEL: '1', VERCEL_ENV: 'preview', DATABASE_URL, DATABASE_NAMESPACE: 'branch_42' }).databaseNamespace, 'branch_42');
  const local = getConfig({});
  assert.equal(local.databaseUrl, undefined);
  assert.equal(local.isVercel, false);
});

test('invalid database URLs and namespace values fail configuration without echoing credentials', () => {
  for (const value of ['https://secret-user:secret-password@example.com/db', 'not-a-url', 'postgresql:///db', 'postgresql://user@example.com']) {
    assert.throws(() => getConfig({ DATABASE_URL: value }), (error) => {
      assert.match(error.message, /DATABASE_URL/);
      assert.doesNotMatch(error.message, /secret-user|secret-password/);
      return true;
    });
  }
  for (const value of ['wrong namespace', '../data', 'test;DROP TABLE app_state', 'a'.repeat(81)]) {
    assert.throws(() => getConfig({ DATABASE_URL, DATABASE_NAMESPACE: value }), /DATABASE_NAMESPACE/);
  }
});

test('direct application creation on Vercel cannot fall back to a JSON file', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sunglasses-deploy-guard-'));
  const dbFile = path.join(directory, 'db.json');
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  assert.throws(() => createApp({ isVercel: true, dbFile, corsOrigins: [] }), /DATABASE_URL is required/);
  await assert.rejects(fs.stat(dbFile), { code: 'ENOENT' });
});

test('the deployed entry returns safe 503 responses when DATABASE_URL is missing and creates no database file', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sunglasses-vercel-entry-'));
  const dbFile = path.join(directory, 'db.json');
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const script = [
    "const app = require('./app');",
    "const server = app.listen(0, '127.0.0.1', async () => {",
    '  try {',
    '    const results = [];',
    "    for (const route of ['/health', '/products', '/admin/']) {",
    "      const response = await fetch('http://127.0.0.1:' + server.address().port + route);",
    '      results.push({ status: response.status, body: await response.json() });',
    '    }',
    '    process.stdout.write(JSON.stringify(results));',
    '  } catch { process.exitCode = 1; }',
    '  finally { server.close(); server.closeIdleConnections(); }',
    '});'
  ].join('\n');
  // Do not load .env or forward DATABASE_URL / secrets from the parent process.
  const { stdout, stderr } = await run(process.execPath, ['-e', script], {
    cwd: ROOT, windowsHide: true, timeout: 15000,
    env: { NODE_ENV: 'test', VERCEL: '1', DATABASE_URL: '', DB_FILE: dbFile, PORT: '0', HOST: '127.0.0.1' }
  });
  assert.equal(stderr, '');
  const results = JSON.parse(stdout);
  assert.equal(results.length, 3);
  for (const result of results) {
    assert.equal(result.status, 503);
    assert.match(result.body.error, /configuration|DATABASE_URL/i);
    assert.doesNotMatch(JSON.stringify(result.body), /\.js:\d|postgresql:\/\//);
  }
  await assert.rejects(fs.stat(dbFile), { code: 'ENOENT' });
});
