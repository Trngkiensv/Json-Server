'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { RESOURCES, SEED_FILE } = require('./config');
const { getSchema, normalizeFields, applyDefaults } = require('./schema');
const { isObject } = require('./validation');
const { validateDatabase } = require('./database');

const LABELS = { products: 'Sản phẩm', categories: 'Danh mục', banners: 'Banner', reviews: 'Đánh giá', orders: 'Đơn hàng' };
const own = (object, key) => Object.hasOwn(object, key);

function saveMigration(router, dbFile, nextState) {
  const directory = path.dirname(dbFile);
  const temporary = path.join(directory, `.admin-${randomUUID()}.tmp`);
  try {
    // Write and flush the full new state before replacing the runtime file.
    const descriptor = fs.openSync(temporary, 'wx', 0o600);
    try { fs.writeFileSync(descriptor, `${JSON.stringify(nextState, null, 2)}\n`); fs.fsyncSync(descriptor); }
    finally { fs.closeSync(descriptor); }
    fs.renameSync(temporary, dbFile);
    router.db.setState(nextState);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

function migrateSchema(resource, body, db) {
  const current = getSchema(resource, db);
  if (!isObject(body) || !Number.isSafeInteger(body.revision) || body.revision < 0) {
    return { status: 400, error: 'Cần gửi fields và revision hiện tại.' };
  }
  if (body.revision !== current.revision) return { status: 409, error: 'Cấu trúc đã được thay đổi. Tải lại trước khi lưu.' };
  const normalized = normalizeFields(resource, body.fields);
  if (normalized.errors.length) return { status: 400, error: 'Cấu trúc không hợp lệ.', details: normalized.errors };
  const fields = normalized.fields;
  const previousCustom = current.fields.filter((field) => !field.locked);
  const previousNames = new Set(previousCustom.map((field) => field.name));
  const nextNames = new Set(fields.map((field) => field.name));
  const errors = [];
  for (const field of fields.filter((field) => field.previousName)) {
    if (!previousNames.has(field.previousName)) errors.push(`Không tìm thấy trường nguồn ${field.previousName}.`);
    if (nextNames.has(field.previousName)) errors.push(`${field.previousName} vẫn tồn tại; không thể đồng thời đổi tên và giữ trường cũ.`);
    if (previousNames.has(field.name) || db[resource].some((record) => own(record, field.name))) errors.push(`Trường đích ${field.name} đã tồn tại. Chọn tên khác để tránh ghi đè.`);
  }
  if (errors.length) return { status: 400, error: 'Không thể đổi tên trường.', details: errors };
  const next = structuredClone(db);
  next.adminSchema ??= { version: 1, resources: {} };
  next.adminSchema.resources[resource] = {
    revision: current.revision + 1,
    fields: fields.map(({ previousName: _previous, ...field }) => field)
  };
  next[resource] = db[resource].map((record) => {
    const migrated = structuredClone(record);
    // Read rename values from the original record before removing old keys.
    for (const field of fields) if (field.previousName && own(record, field.previousName)) migrated[field.name] = structuredClone(record[field.previousName]);
    for (const old of previousNames) if (!nextNames.has(old)) delete migrated[old];
    return applyDefaults(resource, migrated, next);
  });
  const validation = validateDatabase(next);
  if (validation.length) return { status: 400, error: 'Dữ liệu hiện tại chưa phù hợp với cấu trúc mới. Chưa lưu thay đổi.', details: validation.slice(0, 30) };
  return { state: next };
}

function template(resource, db) {
  const seed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
  let record = structuredClone(db[resource][0] || seed[resource][0]);
  if (resource === 'orders') {
    const product = db.products.find((entry) => entry.variants.some((variant) => variant.stock > 0));
    if (!product) throw new Error('Cần có ít nhất một sản phẩm còn hàng để tạo đơn demo.');
    const variant = product.variants.find((entry) => entry.stock > 0);
    record = { items: [{ productId: product.id, productName: product.name, colorId: variant.colorId, size: variant.size, quantity: 1, unitPrice: product.price }], total: product.price, status: 'pending', createdAt: new Date().toISOString() };
  }
  delete record.id;
  if (resource === 'products') {
    if (!db.categories.length) throw new Error('Tạo danh mục trước khi tạo sản phẩm.');
    record.categoryId = db.categories[0].id;
    record.name = 'Sản phẩm mới';
  }
  if (resource === 'categories') { record.name = 'Danh mục mới'; record.slug = 'danh-muc-moi'; }
  if (resource === 'banners') record.title = 'Banner mới';
  if (resource === 'reviews') {
    if (!db.products.length) throw new Error('Tạo sản phẩm trước khi thêm đánh giá.');
    record.productId = db.products[0].id;
    record.author = 'Người dùng demo'; record.comment = 'Nội dung đánh giá mẫu.'; record.createdAt = new Date().toISOString();
  }
  const schema = getSchema(resource, db);
  if (db.adminSchema?.resources?.[resource]) {
    const allowed = new Set(schema.fields.map((field) => field.name));
    for (const key of Object.keys(record)) if (!allowed.has(key)) delete record[key];
    for (const field of schema.fields.filter((field) => !field.locked)) {
      if (!own(record, field.name) && field.required && !own(field, 'default')) {
        record[field.name] = ({ string: '', number: 0, integer: 0, boolean: false, array: [], object: {}, datetime: new Date().toISOString() })[field.type];
      }
    }
  }
  return applyDefaults(resource, record, db);
}

function mountAdmin(app, router, config, persist = saveMigration) {
  app.get('/admin-api/resources', (_req, res) => res.json({ version: 1, resources: RESOURCES.map((name) => ({ name, label: LABELS[name], count: router.db.get(name).size().value() })) }));
  app.use('/admin-api/:kind/:resource', (req, res, next) => {
    if (!RESOURCES.includes(req.params.resource)) return res.status(404).json({ error: 'Không tìm thấy tài nguyên.' });
    next();
  });
  app.get('/admin-api/schema/:resource', (req, res) => res.json(getSchema(req.params.resource, router.db.getState())));
  app.get('/admin-api/template/:resource', (req, res) => {
    try { res.json(template(req.params.resource, router.db.getState())); }
    catch (error) { res.status(409).json({ error: error.message }); }
  });
  app.put('/admin-api/schema/:resource', (req, res, next) => {
    if (!req.is('application/json')) return res.status(415).json({ error: 'Use Content-Type: application/json.' });
    try {
      const migrated = migrateSchema(req.params.resource, req.body, router.db.getState());
      if (!migrated.state) return res.status(migrated.status).json({ error: migrated.error, ...(migrated.details ? { details: migrated.details } : {}) });
      persist(router, config.dbFile, migrated.state);
      res.json(getSchema(req.params.resource, migrated.state));
    } catch (error) { next(error); }
  });
  app.use('/admin-api', (_req, res) => res.status(404).json({ error: 'Không tìm thấy chức năng quản trị.' }));
}

module.exports = { mountAdmin, migrateSchema, saveMigration, template };
