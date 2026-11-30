'use strict';

const { getConfig } = require('../src/config');
const { createNeonStore } = require('../src/neon-store');

async function main() {
  const config = getConfig();
  if (!config.databaseUrl) {
    const error = new Error('Set DATABASE_URL in .env before running db:init.');
    error.code = 'NEON_MISSING_URL';
    throw error;
  }
  const store = createNeonStore(config);
  // load also validates an existing snapshot; invalid data is never overwritten.
  const { revision } = await store.load();
  console.log(`Neon namespace "${store.namespace}" is ready (revision ${revision}). Existing data was preserved.`);
}

main().catch((error) => {
  console.error(error.code?.startsWith('NEON_') ? error.message : 'Cannot initialize Neon. Check .env and the database configuration.');
  process.exitCode = 1;
});
