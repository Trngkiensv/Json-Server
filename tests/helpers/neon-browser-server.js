'use strict';

// Private browser-test fixture: no .env or real Neon connection is loaded.
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { createNeonStore } = require('../../src/neon-store');
const { createApp } = require('../../src/server');

let postgres;
let server;
let stopping;

async function shutdown() {
  if (stopping) return stopping;
  stopping = (async () => {
    if (server) await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
    if (postgres) await postgres.close();
    if (process.connected) process.disconnect();
  })();
  return stopping;
}

async function main() {
  if (!process.send || !process.argv[2]) throw new Error('This fixture requires its browser-test parent.');
  postgres = new PGlite();
  await postgres.waitReady;
  const store = createNeonStore({ databaseNamespace: 'browser', query: async (text, params) => (await postgres.query(text, params)).rows });
  await store.load();
  const app = createApp({ store, dbFile: path.join(process.argv[2], 'never-created', 'db.json'),
    host: '127.0.0.1', port: 0, corsOrigins: ['http://localhost:5173'] });
  server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  process.send({ type: 'ready', port: server.address().port });
}

process.on('message', (message) => { if (message?.type === 'shutdown') shutdown().catch(() => { process.exitCode = 1; }); });
process.on('disconnect', () => shutdown().catch(() => { process.exitCode = 1; }));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => shutdown().catch(() => { process.exitCode = 1; }));

main().catch(async () => {
  if (process.connected) process.send({ type: 'error' });
  process.exitCode = 1;
  await shutdown();
});
