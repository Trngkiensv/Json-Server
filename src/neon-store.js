'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { neon } = require('@neondatabase/serverless');
const { SEED_FILE } = require('./config');
const { validateDatabase } = require('./database');

const SCHEMA_SQL = fs.readFileSync(path.join(__dirname, '..', 'sql', '001-neon.sql'), 'utf8');
const READ_SQL = 'SELECT state, revision::text AS revision FROM public.app_state WHERE namespace = $1';
const INSERT_SQL = 'INSERT INTO public.app_state (namespace, state) VALUES ($1, $2::jsonb) ON CONFLICT (namespace) DO NOTHING RETURNING revision::text AS revision';
const COMMIT_SQL = 'UPDATE public.app_state SET state = $3::jsonb, revision = revision + 1, updated_at = now() WHERE namespace = $1 AND revision = $2::bigint RETURNING revision::text AS revision';

function storeError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function serializeState(state) {
  let serialized;
  try {
    if (validateDatabase(state).length) throw new Error('Invalid state');
    serialized = JSON.stringify(state);
    if (validateDatabase(JSON.parse(serialized)).length) throw new Error('Invalid JSON state');
  } catch {
    throw storeError('NEON_INVALID_STATE', 'Invalid application state; existing database data was preserved.');
  }
  return serialized;
}

function revisionText(revision) {
  const value = typeof revision === 'bigint' ? revision.toString() : String(revision);
  if ((typeof revision === 'number' && !Number.isSafeInteger(revision)) || !/^\d+$/.test(value) || BigInt(value) > 9223372036854775807n) {
    throw storeError('NEON_INVALID_REVISION', 'Database revision must be a non-negative bigint value.');
  }
  return value;
}

/**
 * HTTP-only Neon persistence. No database snapshots are cached between requests.
 * config.query is an injectable async (text, params) => rows adapter for PostgreSQL tests.
 */
function createNeonStore(config = {}) {
  const namespace = config.databaseNamespace ?? 'sunglasses';
  if (typeof namespace !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(namespace)) {
    throw storeError('NEON_INVALID_NAMESPACE', 'DATABASE_NAMESPACE must contain 1–80 letters, digits, underscores or hyphens and begin with a letter or digit.');
  }
  let query = config.query;
  if (!query) {
    let connection;
    try {
      connection = new URL(config.databaseUrl);
      if (!['postgres:', 'postgresql:'].includes(connection.protocol) || !connection.hostname || !connection.username || !connection.pathname.slice(1)) throw new Error('Invalid URL');
      const sql = neon(config.databaseUrl);
      query = (text, params) => sql.query(text, params, {
        fetchOptions: { signal: AbortSignal.timeout(10000) },
      });
    } catch {
      throw storeError('NEON_INVALID_URL', 'Set DATABASE_URL to a valid Neon PostgreSQL connection string.');
    }
  }
  if (typeof query !== 'function') throw storeError('NEON_INVALID_QUERY', 'PostgreSQL query adapter must be a function.');

  async function execute(text, params = []) {
    try {
      const result = await query(text, params);
      const rows = Array.isArray(result) ? result : result?.rows;
      if (!Array.isArray(rows)) throw new Error('Invalid PostgreSQL result');
      return rows;
    } catch (original) {
      // Driver error messages can contain connection credentials or SQL values.
      const error = storeError('NEON_DATABASE_ERROR', 'Database operation failed; check the Neon connection and retry.');
      if (typeof original?.code === 'string' && /^[A-Z0-9]{5}$/.test(original.code)) error.sqlState = original.code;
      throw error;
    }
  }

  async function ensureSchema() {
    // PostgreSQL can race on pg_type even with CREATE TABLE IF NOT EXISTS.
    // A concurrent instance that wins creation makes the next attempt harmless.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await execute(SCHEMA_SQL);
        return;
      } catch (error) {
        if (!['42P07', '23505'].includes(error.sqlState) || attempt === 2) throw error;
      }
    }
  }

  function readSeed() {
    let seed;
    try {
      seed = config.seedState ?? JSON.parse(fs.readFileSync(config.seedFile || SEED_FILE, 'utf8'));
    } catch {
      throw storeError('NEON_INVALID_SEED', 'Cannot read the seed database; existing database data was preserved.');
    }
    return serializeState(seed);
  }

  let initialization;
  async function initialize() {
    if (!initialization) {
      initialization = (async () => {
        let rows;
        try {
          // Existing deployments require only SELECT/UPDATE permissions at runtime.
          rows = await execute(READ_SQL, [namespace]);
        } catch (error) {
          if (error.sqlState !== '42P01') throw error;
          await ensureSchema();
          rows = await execute(READ_SQL, [namespace]);
        }
        if (!rows.length) await execute(INSERT_SQL, [namespace, readSeed()]);
      })().catch((error) => {
        initialization = undefined;
        throw error;
      });
    }
    await initialization;
  }

  async function load() {
    await initialize();
    const rows = await execute(READ_SQL, [namespace]);
    if (rows.length !== 1) throw storeError('NEON_STATE_MISSING', 'Application state is missing; initialize the database namespace again.');
    const state = rows[0].state;
    serializeState(state);
    return { state, revision: revisionText(rows[0].revision) };
  }

  async function commit(expectedRevision, nextState) {
    const revision = revisionText(expectedRevision);
    const serialized = serializeState(nextState);
    await initialize();
    const rows = await execute(COMMIT_SQL, [namespace, revision, serialized]);
    return rows.length === 1;
  }

  async function importState(state) {
    const serialized = serializeState(state);
    await ensureSchema();
    const rows = await execute(INSERT_SQL, [namespace, serialized]);
    if (!rows.length) {
      throw storeError('NEON_NAMESPACE_EXISTS', 'This database namespace already contains data. Import was stopped without replacing it. Use a new DATABASE_NAMESPACE to import.');
    }
    return { revision: revisionText(rows[0].revision) };
  }

  return { namespace, load, commit, initialize, ensureInitialized: initialize, importState };
}

module.exports = { createNeonStore, SCHEMA_SQL };
