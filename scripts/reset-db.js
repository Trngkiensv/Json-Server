'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ROOT, SEED_FILE, getConfig } = require('../src/config');

try {
  if (process.env.NODE_ENV && process.env.NODE_ENV !== 'development') {
    throw new Error('Reset is allowed only with NODE_ENV=development (or unset).');
  }
  if (!process.argv.includes('--confirm')) {
    throw new Error('This replaces local demo data. To reset explicitly: npm run db:reset -- --confirm');
  }
  const { dbFile, databaseUrl } = getConfig();
  if (databaseUrl) throw new Error('db:reset applies only to local JSON files. Choose a new DATABASE_NAMESPACE for fresh Neon demo data.');
  const localData = path.join(ROOT, 'data');
  const relative = path.relative(localData, dbFile);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Development reset is restricted to files inside this repository\'s data/ directory.');
  }
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  if (!fs.realpathSync(path.dirname(dbFile)).startsWith(fs.realpathSync(localData) + path.sep) &&
      fs.realpathSync(path.dirname(dbFile)) !== fs.realpathSync(localData)) {
    throw new Error('Reset target must resolve inside the local data/ directory.');
  }
  if (fs.existsSync(dbFile) && fs.lstatSync(dbFile).isSymbolicLink()) throw new Error('Reset refuses symbolic link targets.');
  if (fs.existsSync(dbFile)) {
    const backup = `${dbFile}.${Date.now()}.bak`;
    fs.copyFileSync(dbFile, backup, fs.constants.COPYFILE_EXCL);
    console.log(`Backup saved: ${backup}`);
  }
  fs.copyFileSync(SEED_FILE, dbFile);
  console.log(`Local database reset: ${dbFile}. Restart the development server to reload it.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
