'use strict';

const { randomUUID } = require('node:crypto');
const { RESOURCES } = require('./config');
const { validateRules, selectResponse, catalog } = require('./mock-rules');
const responseTemplate = require('../public/admin/response-template');
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'];
const RESERVED = new Set(['admin', 'admin-api', 'health', 'images', 'db', 'adminschema', 'mockstudio']);
const BLOCKED_HEADERS = /^(?:access-control-|connection$|content-length$|transfer-encoding$|set-cookie$|content-type$|content-encoding$|location$|host$|keep-alive$|trailer$|upgrade$|proxy-)/i;
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => typeof value === 'string' && value.trim().length > 0;
const own = (value, key) => Object.hasOwn(value, key);

function shape(route) { return route.split('/').map((part) => part.startsWith(':') ? ':' : part).join('/'); }
function validPath(route) {
  if (typeof route !== 'string' || route.length > 200 || !/^\/(?:[a-zA-Z0-9_-]+|:[a-zA-Z][a-zA-Z0-9]*)(?:\/(?:[a-zA-Z0-9_-]+|:[a-zA-Z][a-zA-Z0-9]*))*$/.test(route)) return false;
  if (RESERVED.has(route.split('/')[1].toLowerCase())) return false;
  const params = route.split('/').filter((part) => part.startsWith(':'));
  return params.length === new Set(params).size && params.every((part) => ![':constructor', ':prototype', ':__proto__'].includes(part));
}
function validateEndpoint(endpoint) {
  const errors = [];
  if (!object(endpoint)) return ['Endpoint phải là object.'];
  if (!text(endpoint.id)) errors.push('Endpoint cần ID.');
  if (!text(endpoint.name) || endpoint.name.length > 120) errors.push('Tên endpoint phải có 1–120 ký tự.');
  if (!METHODS.includes(endpoint.method)) errors.push('HTTP method không hợp lệ.');
  if (!validPath(endpoint.path)) errors.push('Path không hợp lệ hoặc trùng đường dẫn hệ thống. Ví dụ: /users/:id.');
  if (!['live', 'mock'].includes(endpoint.mode)) errors.push('mode phải là live hoặc mock.');
  if (!endpoint.native && endpoint.mode === 'live') errors.push('Endpoint tùy chỉnh chỉ hỗ trợ chế độ mock.');
  if (typeof endpoint.enabled !== 'boolean') errors.push('enabled phải là boolean.');
  if (!Number.isInteger(endpoint.delayMs) || endpoint.delayMs < 0 || endpoint.delayMs > 10000) errors.push('Delay phải là số nguyên từ 0 đến 10000 ms.');
  if (!Number.isSafeInteger(endpoint.revision) || endpoint.revision < 0) errors.push('revision không hợp lệ.');
  if (!Array.isArray(endpoint.responses) || !endpoint.responses.length || endpoint.responses.length > 20) return [...errors, 'Mỗi endpoint cần 1–20 response.'];
  const ids = new Set();
  for (const response of endpoint.responses) {
    if (!object(response)) { errors.push('Response phải là object.'); continue; }
    if (!text(response.id) || ids.has(response.id)) errors.push('ID response phải là chuỗi duy nhất.');
    ids.add(response.id);
    if (!text(response.name) || response.name.length > 100) errors.push('Tên response phải có 1–100 ký tự.');
    if (!Number.isInteger(response.status) || response.status < 200 || response.status > 599) errors.push('Status cần nằm trong 200–599.');
    if (!own(response, 'body')) errors.push('Response cần body JSON.');
    try {
      if (own(response, 'bodyTemplate')) responseTemplate.validate(response.bodyTemplate);
      else if (own(response, 'body')) responseTemplate.validateJson(response.body);
    } catch (error) { errors.push('Response template: ' + error.message); }
    if (!object(response.headers)) { errors.push('Headers phải là object.'); continue; }
    if (Object.keys(response.headers).length > 20) errors.push('Tối đa 20 header tùy chỉnh.');
    for (const [key, value] of Object.entries(response.headers)) {
      if (!/^[!#$%&'*+\-.^_\x60|~0-9A-Za-z]+$/.test(key) || BLOCKED_HEADERS.test(key)) errors.push('Không thể cấu hình header ' + key + '.');
      if (typeof value !== 'string' || /[^\t\x20-\x7e\x80-\xff]/.test(value)) errors.push('Header ' + key + ' cần chuỗi hợp lệ, không có ký tự xuống dòng.');
    }
  }
  if (!ids.has(endpoint.defaultResponseId)) errors.push('Cần chọn một response mặc định đang tồn tại.');
  errors.push(...validateRules(endpoint.responses));
  return errors;
}
function response(body, status = 200) { return { id: 'default', name: 'Default response', status, headers: {}, body: structuredClone(body) }; }
function nativeEndpoints(db) {
  return RESOURCES.flatMap((resource) => {
    const first = db[resource][0] || {};
    return [
      ['GET', '/' + resource, 'Danh sách', db[resource], 'list'],
      ['GET', '/' + resource + '/:id', 'Chi tiết', first, 'detail'],
      ['POST', '/' + resource, 'Tạo mới', first, 'create'],
      ['PUT', '/' + resource + '/:id', 'Thay thế', first, 'replace'],
      ['PATCH', '/' + resource + '/:id', 'Cập nhật', first, 'update'],
      ['DELETE', '/' + resource + '/:id', 'Xóa', {}, 'delete']
    ].map(([method, route, name, body, key]) => ({
      id: 'native-' + resource + '-' + key, native: true, name: name + ' ' + resource,
      method, path: route, mode: 'live', enabled: true, delayMs: 0,
      responses: [response(body, method === 'POST' ? 201 : 200)], defaultResponseId: 'default',
      revision: 0, updatedAt: null, history: []
    }));
  });
}
function allEndpoints(db) {
  const endpoints = new Map(nativeEndpoints(db).map((endpoint) => [endpoint.id, endpoint]));
  for (const endpoint of db.mockStudio?.endpoints || []) endpoints.set(endpoint.id, endpoint);
  return [...endpoints.values()];
}
function snapshot(endpoint) {
  const { history: _history, ...configuration } = endpoint;
  return structuredClone(configuration);
}
function validateStudio(db) {
  if (db.mockStudio === undefined) return [];
  const studio = db.mockStudio;
  if (!object(studio) || studio.version !== 1 || !Array.isArray(studio.endpoints) || studio.endpoints.length > 200) return ['mockStudio không hợp lệ.'];
  const errors = [], ids = new Set(), routes = new Set();
  const originals = new Map(nativeEndpoints(db).map((endpoint) => [endpoint.id, endpoint]));
  for (const endpoint of studio.endpoints) {
    errors.push(...validateEndpoint(endpoint));
    if (!object(endpoint)) continue;
    if (ids.has(endpoint.id)) errors.push('Trùng endpoint ID.');
    ids.add(endpoint.id);
    const original = originals.get(endpoint.id);
    if (original && (!endpoint.native || endpoint.method !== original.method || endpoint.path !== original.path)) errors.push('Không thể đổi method/path của endpoint JSON Server gốc.');
    if (!original && endpoint.native) errors.push('native chỉ dành cho endpoint JSON Server gốc.');
    if (!Array.isArray(endpoint.history) || endpoint.history.length > 10) errors.push('History không hợp lệ.');
    else for (const entry of endpoint.history) {
      if (!object(entry) || !text(entry.id) || !text(entry.savedAt) || !object(entry.endpoint) || validateEndpoint(entry.endpoint).length) errors.push('History chứa snapshot không hợp lệ.');
    }
  }
  if (errors.length) return errors;
  for (const endpoint of allEndpoints(db)) {
    const key = endpoint.method + ' ' + shape(endpoint.path);
    if (routes.has(key)) errors.push('Trùng method/path: ' + endpoint.method + ' ' + endpoint.path);
    routes.add(key);
  }
  return errors;
}
function normalize(body, current) {
  return {
    id: current?.id || randomUUID(), native: current?.native || false,
    name: body.name, method: body.method, path: body.path, mode: body.mode ?? 'mock',
    enabled: body.enabled ?? true, delayMs: body.delayMs ?? 0,
    responses: body.responses, defaultResponseId: body.defaultResponseId,
    revision: (current?.revision ?? 0) + 1, updatedAt: new Date().toISOString(),
    history: current ? [{ id: randomUUID(), savedAt: new Date().toISOString(), endpoint: snapshot(current) }, ...current.history].slice(0, 10) : []
  };
}
function matchPath(pattern, actual) {
  const parts = pattern.split('/'), requested = actual.replace(/\/$/, '').split('/');
  if (parts.length !== requested.length) return null;
  const params = Object.create(null);
  for (let index = 1; index < parts.length; index++) {
    if (parts[index].startsWith(':')) {
      try { params[parts[index].slice(1)] = decodeURIComponent(requested[index]); } catch { return null; }
    } else if (parts[index] !== requested[index]) return null;
  }
  return params;
}
function mountStudio(app, router, config, persist) {
  const logs = [];
  const list = () => allEndpoints(router.db.getState());
  const find = (id) => list().find((endpoint) => endpoint.id === id);
  app.get('/admin-api/mock/rules/catalog', (_req, res) => res.json(catalog()));
  app.post('/admin-api/mock/rules/validate', (req, res) => {
    if (!req.is('application/json') || !object(req.body) || (!object(req.body.endpoint) && !Array.isArray(req.body.rules))) return res.status(400).json({ error: 'Send a JSON object containing endpoint or rules.' });
    const details = object(req.body.endpoint) ? validateEndpoint({ ...req.body.endpoint, id: req.body.endpoint.id ?? 'preview', revision: req.body.endpoint.revision ?? 0 }) : validateRules([{ rules: req.body.rules }]);
    if (details.length) return res.status(400).json({ error: 'Rule configuration is invalid.', details });
    res.json({ valid: true });
  });
  app.get('/admin-api/mock/endpoints', (_req, res) => res.json({
    endpoints: list().map(({ responses, history, ...endpoint }) => ({ ...endpoint, responseCount: responses.length, historyCount: history.length }))
  }));
  app.get('/admin-api/mock/endpoints/:id', (req, res) => {
    const endpoint = find(req.params.id);
    if (!endpoint) return res.status(404).json({ error: 'Không tìm thấy endpoint.' });
    res.json(endpoint);
  });
  const save = (req, res, next, current) => {
    if (!req.is('application/json') || !object(req.body)) return res.status(400).json({ error: 'Cần gửi JSON object.' });
    if (current && req.body.revision !== current.revision) return res.status(409).json({ error: 'Endpoint đã thay đổi. Tải lại trước khi lưu.' });
    const endpoint = normalize(req.body, current), errors = validateEndpoint(endpoint);
    if (current?.native && (endpoint.path !== current.path || endpoint.method !== current.method)) errors.push('Method/path của endpoint gốc được giữ để website tiếp tục hoạt động.');
    if (errors.length) return res.status(400).json({ error: 'Cấu hình endpoint không hợp lệ.', details: errors });
    if (list().some((entry) => entry.id !== endpoint.id && entry.method === endpoint.method && shape(entry.path) === shape(endpoint.path))) return res.status(409).json({ error: 'Method và đường dẫn này đã tồn tại.' });
    const state = structuredClone(router.db.getState());
    state.mockStudio ??= { version: 1, endpoints: [] };
    state.mockStudio.endpoints = state.mockStudio.endpoints.filter((entry) => entry.id !== endpoint.id);
    state.mockStudio.endpoints.push(endpoint);
    const invalid = validateStudio(state);
    if (invalid.length) return res.status(400).json({ error: 'Cấu hình studio không hợp lệ.', details: invalid });
    try { persist(router, config.dbFile, state); res.status(current ? 200 : 201).json(endpoint); } catch (error) { next(error); }
  };
  app.post('/admin-api/mock/endpoints', (req, res, next) => save(req, res, next));
  app.put('/admin-api/mock/endpoints/:id', (req, res, next) => {
    const current = find(req.params.id);
    if (!current) return res.status(404).json({ error: 'Không tìm thấy endpoint.' });
    save(req, res, next, current);
  });
  app.delete('/admin-api/mock/endpoints/:id', (req, res, next) => {
    if (!find(req.params.id)) return res.status(404).json({ error: 'Không tìm thấy endpoint.' });
    const state = structuredClone(router.db.getState());
    state.mockStudio ??= { version: 1, endpoints: [] };
    state.mockStudio.endpoints = state.mockStudio.endpoints.filter((endpoint) => endpoint.id !== req.params.id);
    try { persist(router, config.dbFile, state); res.json({ status: 'ok' }); } catch (error) { next(error); }
  });
  app.get('/admin-api/mock/logs/:id', (req, res) => res.json({ logs: logs.filter((entry) => entry.endpointId === req.params.id).slice(-50).reverse() }));
  app.use((req, res, next) => {
    if (req.adminData || RESERVED.has(req.path.split('/')[1].toLowerCase())) return next();
    const candidates = list().filter((endpoint) => endpoint.enabled && (endpoint.method === req.method || (req.method === 'HEAD' && endpoint.method === 'GET')))
      .map((endpoint) => ({ endpoint, params: matchPath(endpoint.path, req.path) })).filter((entry) => entry.params)
      .sort((a, b) => {
        const aa = a.endpoint.path.split('/'), bb = b.endpoint.path.split('/');
        for (let i = 1; i < aa.length; i++) if (aa[i].startsWith(':') !== bb[i].startsWith(':')) return aa[i].startsWith(':') ? 1 : -1;
        if (req.method === 'HEAD' && a.endpoint.method !== b.endpoint.method) return a.endpoint.method === 'HEAD' ? -1 : 1;
        return 0;
      });
    const selected = candidates[0];
    if (!selected) return next();
    const { endpoint, params } = selected, started = Date.now();
    const matching = endpoint.mode === 'mock' ? selectResponse(endpoint, req, params) : null;
    res.once('finish', () => {
      logs.push({ id: randomUUID(), endpointId: endpoint.id, method: req.method, path: req.path, status: res.statusCode, durationMs: Date.now() - started, createdAt: new Date().toISOString(), mode: endpoint.mode, responseId: matching?.response.id ?? null, ruleId: matching?.ruleId ?? null });
      if (logs.length > 200) logs.splice(0, logs.length - 200);
    });
    if (endpoint.mode === 'live') return next();
    const selectedResponse = matching.response;
    const send = () => {
      if (res.destroyed) return;
      try {
        for (const [key, value] of Object.entries(selectedResponse.headers)) res.set(key, value);
        res.set('Content-Type', 'application/json; charset=utf-8'); res.status(selectedResponse.status);
        if (req.method === 'HEAD' || [204, 205, 304].includes(selectedResponse.status)) return res.end();
        const context = { body: req.body, params, query: req.query };
        res.json(own(selectedResponse, 'bodyTemplate') ? responseTemplate.render(selectedResponse.bodyTemplate, context) : responseTemplate.renderJson(selectedResponse.body, context));
      } catch (error) { next(error); }
    };
    if (!endpoint.delayMs) return send();
    const timer = setTimeout(send, endpoint.delayMs); res.once('close', () => clearTimeout(timer));
  });
}
module.exports = { mountStudio, validateStudio, allEndpoints, matchPath, validPath };
