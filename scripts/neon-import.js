'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { getConfig, ROOT } = require('../src/config');
const { createNeonStore } = require('../src/neon-store');

async function main() {
  const config = getConfig();
  if (!config.databaseUrl) throw new Error('Set DATABASE_URL in .env before running db:import.');
  if (process.argv.length > 3) throw new Error('Usage: npm run db:import -- path/to/db.json');
  const sourceFile = path.resolve(ROOT, process.argv[2] || 'data/db.json');
  let state;
  try { state = JSON.parse(fs.readFileSync(sourceFile, 'utf8')); }
  catch { throw new Error('Cannot read the local JSON database. Check the import file path and JSON syntax.'); }
  const store = createNeonStore(config);
  await store.importState(state);
  console.log(`Imported local JSON into unused Neon namespace "${store.namespace}". The source file was preserved.`);
}

main().catch((error) => {
  const safeCodes = ['NEON_INVALID_STATE', 'NEON_NAMESPACE_EXISTS', 'NEON_DATABASE_ERROR', 'NEON_INVALID_NAMESPACE', 'NEON_INVALID_URL'];
  // Only our own error messages are printed; raw driver errors may contain secrets.
  console.error(safeCodes.includes(error.code) || !error.code ? error.message : 'Cannot import into Neon. Check the database configuration.');
  process.exitCode = 1;
});
