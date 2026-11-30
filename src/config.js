'use strict';

const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SEED_FILE = path.join(ROOT, 'seed', 'db.seed.json');
const RESOURCES = ['products', 'categories', 'banners', 'reviews', 'orders'];

function getConfig(env = process.env) {
  const rawPort = env.PORT ?? '3000';
  if (!/^\d+$/.test(rawPort) || Number(rawPort) > 65535) {
    throw new Error('PORT must be an integer between 0 and 65535.');
  }
  const databaseUrl = env.DATABASE_URL?.trim() || undefined;
  const isVercel = env.VERCEL === '1';
  if (isVercel && !databaseUrl) throw new Error('DATABASE_URL is required on Vercel. Configure a Neon PostgreSQL connection.');
  if (databaseUrl) {
    try {
      const parsed = new URL(databaseUrl);
      if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname || !parsed.username || parsed.pathname.length < 2) throw new Error();
    } catch { throw new Error('DATABASE_URL must be a valid PostgreSQL connection string.'); }
  }
  const databaseNamespace = env.DATABASE_NAMESPACE || (env.VERCEL_ENV === 'preview' ? 'sunglasses-preview' : 'sunglasses');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(databaseNamespace)) throw new Error('DATABASE_NAMESPACE must contain 1–80 letters, digits, underscores or hyphens.');
  const dbFile = path.resolve(ROOT, env.DB_FILE || 'data/db.json');
  if (dbFile.toLowerCase() === SEED_FILE.toLowerCase()) {
    throw new Error('DB_FILE must not point to the committed seed database.');
  }
  const corsOrigins = (env.CORS_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',').map((origin) => origin.trim()).filter(Boolean);
  if (!corsOrigins.length || corsOrigins.some((origin) => {
    if (origin === '*') return corsOrigins.length !== 1;
    try { return new URL(origin).origin !== origin; } catch { return true; }
  })) {
    throw new Error('CORS_ORIGINS must contain comma-separated exact origins, or a single *.');
  }
  return { port: Number(rawPort), host: env.HOST || '0.0.0.0', dbFile, corsOrigins, databaseUrl, databaseNamespace, isVercel };
}

module.exports = { ROOT, SEED_FILE, RESOURCES, getConfig };
