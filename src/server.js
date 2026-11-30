'use strict';

const path = require('node:path');
const jsonServer = require('json-server');
const bodyParser = require('body-parser');
const { ROOT, RESOURCES, getConfig } = require('./config');
const { prepareDatabase } = require('./database');
const { validateResource, isObject, isId } = require('./validation');
const { applyDefaults } = require('./schema');
const { mountAdmin, saveMigration } = require('./admin');
const { mountStudio } = require('./mock-studio');
const { createRemoteState } = require('./remote-state');

function cors(origins) {
  return (req, res, next) => {
    const origin = req.get('Origin');
    res.vary('Origin');
    if (origin) {
      if (origins.includes('*')) res.set('Access-Control-Allow-Origin', '*');
      else if (origins.includes(origin) || origin === `${req.protocol}://${req.get('host')}`) res.set('Access-Control-Allow-Origin', origin);
      else return res.status(403).json({ error: 'Origin is not allowed by CORS_ORIGINS.' });
    }
    res.set('Access-Control-Expose-Headers', 'X-Total-Count, Link, Location');
    if (req.method === 'OPTIONS') {
      const requestedHeaders = req.get('Access-Control-Request-Headers');
      if (requestedHeaders && (requestedHeaders.length > 2000 || !requestedHeaders.split(',').every((header) => /^[!#$%&'*+\-.^_\x60|~0-9A-Za-z]+$/.test(header.trim())))) return res.status(400).json({ error: 'Invalid preflight request headers.' });
      res.vary('Access-Control-Request-Headers');
      res.set('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS');
      res.set('Access-Control-Allow-Headers', requestedHeaders || 'Content-Type, Accept');
      res.set('Access-Control-Max-Age', '600');
      return res.sendStatus(204);
    }
    next();
  };
}

function createApp(config) {
  const remote = Boolean(config.store || config.databaseUrl);
  if (config.isVercel && !remote) throw new Error('DATABASE_URL is required on Vercel.');
  if (!remote) prepareDatabase(config.dbFile);
  const app = jsonServer.create();
  if (remote) app.disable('etag');
  const sessions = remote ? createRemoteState(config.store || require('./neon-store').createNeonStore(config)) : null;
  const router = sessions ? sessions.router : jsonServer.router(config.dbFile);
  const persist = sessions ? sessions.persist : saveMigration;
  app.disable('x-powered-by');
  // Deployment proxies terminate HTTPS. Preserve HTTPS in Link/Location.
  app.set('trust proxy', 1);
  app.use(cors(config.corsOrigins));
  app.use(jsonServer.defaults({
    noCors: true,
    static: path.join(ROOT, 'public'),
    bodyParser: false,
    logger: process.env.NODE_ENV !== 'test'
  }));
  if (remote) app.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.get('/health', sessions ? sessions.health : (_req, res) => res.json({ status: 'ok' }));
  app.get('/', (_req, res) => res.json({
    name: 'Sunglasses demo API', resources: RESOURCES, health: '/health', admin: '/admin/'
  }));
  app.use(jsonServer.bodyParser);
  app.use(bodyParser.text({ type: ['application/xml', 'text/xml', 'application/*+xml', 'text/plain'], limit: '100kb' }));
  if (sessions) app.use((req, res, next) => { sessions.middleware(req, res, next).catch(next); });
  // The data dashboard always reads/writes records, even when public routes
  // serve static mock responses. Reuse the same resource validation and router.
  app.use((req, res, next) => {
    const prefix = '/admin-api/data';
    if (!req.path.startsWith(prefix + '/')) return next();
    const resource = req.path.slice(prefix.length + 1).split('/')[0];
    if (!RESOURCES.includes(resource)) return res.status(404).json({ error: 'Resource not found.' });
    req.adminData = true;
    req.url = req.url.slice(prefix.length);
    next();
  });
  mountStudio(app, router, config, persist);
  mountAdmin(app, router, config, persist);

  // Let JSON Server perform all filtering, sorting and pagination. Only q changes:
  // escape RegExp syntax and map q to name_like for literal product-name search.
  app.use((req, res, next) => {
    if ((req.method === 'GET' || req.method === 'HEAD') && /^\/products\/?$/.test(req.path) && req.query.q !== undefined) {
      if (typeof req.query.q !== 'string') return res.status(400).json({ error: 'q must be a single string.' });
      const literal = req.query.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const existing = req.query.name_like;
      if (existing !== undefined && typeof existing !== 'string') return res.status(400).json({ error: 'name_like must be a single string.' });
      req.query.name_like = existing === undefined ? literal : `^(?=[\\s\\S]*${literal})(?=[\\s\\S]*(?:${existing}))[\\s\\S]*$`;
      delete req.query.q;
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(req.query)) {
        for (const entry of Array.isArray(value) ? value : [value]) query.append(key, entry);
      }
      req.url = `${req.path}?${query}`;
    }
    next();
  });

  app.use((req, res, next) => {
    const parts = req.path.split('/').filter(Boolean);
    const resource = parts[0];
    if (!RESOURCES.includes(resource)) {
      return res.status(404).json({ error: 'Resource not found.' });
    }
    // The documented API uses collection and item routes. Restrict nested write
    // routes so JSON Server cannot bypass the same resource validation.
    if (parts.length > 2) return res.status(404).json({ error: 'Use /resource or /resource/:id routes.' });
    const collection = router.db.get(resource).value();
    const id = parts[1] === undefined ? undefined : Number(parts[1]);
    const current = id === undefined ? undefined : collection.find((item) => item.id === id);
    if (parts[1] !== undefined && (!/^\d+$/.test(parts[1]) || !isId(id) || !current)) {
      return res.status(404).json({ error: `${resource} record not found.` });
    }
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    const methodAllowed = id === undefined ? req.method === 'POST' : ['PUT', 'PATCH', 'DELETE'].includes(req.method);
    if (!methodAllowed) {
      res.set('Allow', id === undefined ? 'GET, HEAD, POST, OPTIONS' : 'GET, HEAD, PUT, PATCH, DELETE, OPTIONS');
      return res.status(405).json({ error: 'Method not allowed for this route.' });
    }
    if (req.method === 'DELETE') {
      if (resource === 'categories' && router.db.get('products').some({ categoryId: id }).value()) {
        return res.status(409).json({ error: 'Move or delete products in this category first.' });
      }
      return next();
    }
    if (!req.is('application/json')) return res.status(415).json({ error: 'Use Content-Type: application/json.' });
    if (!isObject(req.body)) return res.status(400).json({ error: 'Body must be a JSON object.' });
    const candidate = applyDefaults(resource, req.method === 'PATCH' ? { ...current, ...req.body } : { ...req.body }, router.db.getState());
    if (id !== undefined) {
      if (candidate.id !== undefined && candidate.id !== id) return res.status(400).json({ error: 'id cannot be changed.' });
      candidate.id = id;
    } else if (candidate.id === undefined) {
      candidate.id = Math.max(0, ...collection.map((item) => item.id)) + 1;
    }
    const errors = validateResource(resource, candidate, router.db.getState());
    if (errors.length) return res.status(400).json({ error: 'Validation failed.', details: errors });
    if (id === undefined && collection.some((item) => item.id === candidate.id)) {
      return res.status(409).json({ error: `id ${candidate.id} already exists in ${resource}.` });
    }
    req.body = candidate;
    next();
  });

  app.use(router);
  app.use((error, _req, res, _next) => {
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON request body.' });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request body is too large.' });
    console.error(error.message);
    res.status(error.status >= 400 && error.status < 500 ? error.status : 500)
      .json({ error: error.status >= 400 && error.status < 500 ? error.message : 'API request failed.' });
  });
  return app;
}

function start() {
  const config = getConfig();
  const app = createApp(config);
  const server = app.listen(config.port, config.host, () => {
    console.log(`JSON Server listening on http://${config.host}:${server.address().port}`);
    console.log(config.databaseUrl || config.store ? `Runtime database: Neon PostgreSQL (${config.databaseNamespace || 'sunglasses'})` : `Runtime database: ${config.dbFile}`);
  });
  server.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
  let stopping = false;
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => {
      if (stopping) return;
      stopping = true;
      console.log(`${signal}: closing HTTP server.`);
      server.close(() => process.exit(0));
      server.closeIdleConnections();
      setTimeout(() => { server.closeAllConnections(); process.exit(1); }, 10000).unref();
    });
  }
  return server;
}

if (require.main === module) {
  try { start(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}

module.exports = { createApp, start };
