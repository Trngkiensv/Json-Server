'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const jsonServer = require('json-server');
const { validateDatabase } = require('./database');

// Each request has an isolated memory router. PostgreSQL commits its changes
// with a revision check before the HTTP success response is released.
function createRemoteState(store) {
  const requests = new AsyncLocalStorage();
  const current = () => {
    const request = requests.getStore();
    if (!request) throw new Error('Database accessed outside a request.');
    return request;
  };
  const router = (req, res, next) => current().router(req, res, next);
  Object.defineProperty(router, 'db', { get: () => current().router.db });
  function persist(_router, _dbFile, state) {
    const request = current();
    request.router.db.setState(structuredClone(state));
    request.dirty = true;
  }
  function unavailable(res) {
    return res.status(503).json({ error: 'Database is unavailable. Try again shortly.' });
  }
  async function load() {
    const snapshot = await store.load();
    if (!snapshot || snapshot.revision === undefined || validateDatabase(snapshot.state).length) throw new Error('Invalid stored database.');
    return snapshot;
  }
  async function health(_req, res) {
    try { await load(); res.json({ status: 'ok' }); }
    catch { unavailable(res); }
  }
  async function middleware(req, res, next) {
    let snapshot;
    try { snapshot = await load(); }
    catch { return unavailable(res); }
    if (req.aborted || res.destroyed) return;
    const scopedRouter = jsonServer.router(structuredClone(snapshot.state));
    const request = { router: scopedRouter, dirty: false };
    const write = scopedRouter.db.write.bind(scopedRouter.db);
    scopedRouter.db.write = () => { request.dirty = true; return write(); };
    const end = res.end;
    let ending = false;
    res.end = function commitBeforeEnd(chunk, encoding, callback) {
      if (ending) return res;
      ending = true;
      res.end = end;
      if (!request.dirty || res.statusCode < 200 || res.statusCode >= 400) return end.call(res, chunk, encoding, callback);
      if (req.aborted || res.destroyed) return res;
      function rejectWrite(status, message) {
        if (res.destroyed) return;
        // These headers were prepared for the uncommitted success response.
        for (const header of ['ETag', 'Content-Length', 'Content-Encoding', 'Location', 'X-Total-Count', 'Link', 'Last-Modified']) res.removeHeader(header);
        res.status(status).json({ error: message });
      }
      // A failed network call may have committed. Only a definite revision
      // conflict returns 409; no mutation is automatically replayed.
      Promise.resolve().then(() => store.commit(snapshot.revision, scopedRouter.db.getState()))
        .then((committed) => {
          if (!committed) return rejectWrite(409, 'Database changed during this request. Reload and retry your change.');
          if (!res.destroyed) end.call(res, chunk, encoding, callback);
        })
        .catch(() => rejectWrite(503, 'Database write could not be confirmed. Reload the data before retrying.'));
      return res;
    };
    requests.run(request, next);
  }
  return { router, persist, middleware, health };
}

module.exports = { createRemoteState };
