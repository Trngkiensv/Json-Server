'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { SEED_FILE, RESOURCES } = require('./config');
const { validateResource, isId } = require('./validation');
const { validateSchemaState } = require('./schema');
const { validateStudio } = require('./mock-studio');

function validateDatabase(db) {
  const errors = [];
  if (!db || typeof db !== 'object' || Array.isArray(db)) {
    return ['Database must be a JSON object.'];
  }
  for (const resource of RESOURCES) {
    if (!Array.isArray(db[resource])) errors.push(`${resource} must be an array.`);
  }
  if (errors.length) return errors;
  errors.push(...validateSchemaState(db));
  errors.push(...validateStudio(db));
  if (errors.length) return errors;
  for (const resource of RESOURCES) {
    const ids = new Set();
    for (const item of db[resource]) {
      if (!isId(item?.id)) errors.push(`${resource}: id must be a positive safe integer.`);
      if (ids.has(item?.id)) errors.push(`${resource}: duplicate id ${item?.id}.`);
      ids.add(item?.id);
      errors.push(...validateResource(resource, item, db, { historical: true })
        .map((error) => `${resource}/${item?.id}: ${error}`));
    }
  }
  return errors;
}

function prepareDatabase(dbFile) {
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  try {
    // Exclusive creation prevents a restart (or a concurrent startup) from replacing data.
    fs.copyFileSync(SEED_FILE, dbFile, fs.constants.COPYFILE_EXCL);
    console.log(`Initialized runtime database: ${dbFile}`);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  let db;
  try {
    db = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read database ${dbFile}; existing data was preserved. ${error.message}`);
  }
  const errors = validateDatabase(db);
  if (errors.length) {
    throw new Error(`Invalid database ${dbFile}; existing data was preserved:\n${errors.join('\n')}`);
  }
  return db;
}

module.exports = { prepareDatabase, validateDatabase };
