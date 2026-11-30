'use strict';

const { RESOURCES } = require('./config');
const TYPES = ['string', 'number', 'integer', 'boolean', 'array', 'object', 'datetime'];
const has = (value, key) => Object.hasOwn(value, key);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const validName = (value) => typeof value === 'string' && /^[a-z][a-zA-Z0-9]{0,63}$/.test(value) && !['constructor', 'prototype', '__proto__'].includes(value);
const CORE = {
  products: { id: 'integer', name: 'string', price: 'integer', image: 'string', categoryId: 'integer', isFeatured: 'boolean', isBestSeller: 'boolean', isNew: 'boolean', shortDescription: 'string', colors: 'array', sizes: 'array', variants: 'array', descriptionSections: 'array' },
  categories: { id: 'integer', name: 'string', slug: 'string', description: 'string', image: 'string' },
  banners: { id: 'integer', title: 'string', subtitle: 'string', image: 'string', mobileImage: 'string', link: 'string', order: 'integer', isActive: 'boolean' },
  reviews: { id: 'integer', productId: 'integer', author: 'string', rating: 'integer', comment: 'string', createdAt: 'datetime' },
  orders: { id: 'integer', items: 'array', total: 'integer', status: 'string', createdAt: 'datetime' }
};

function matchesType(value, type) {
  if (type === 'integer') return Number.isSafeInteger(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (type === 'array') return Array.isArray(value);
  if (type === 'object') return isObject(value);
  if (type === 'datetime') return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
  return typeof value === type;
}

function inferType(value) {
  if (Array.isArray(value)) return 'array';
  if (isObject(value)) return 'object';
  if (Number.isSafeInteger(value)) return 'integer';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  return 'string';
}

function coreFields(resource) {
  return Object.entries(CORE[resource]).map(([name, type]) => ({
    name, type, required: !(resource === 'banners' && name === 'mobileImage'), locked: true
  }));
}

function getSchema(resource, db) {
  const stored = db.adminSchema?.resources?.[resource];
  let fields;
  if (stored) fields = stored.fields;
  else {
    const samples = new Map();
    for (const record of db[resource]) for (const [name, value] of Object.entries(record)) {
      if (!has(CORE[resource], name) && !samples.has(name)) samples.set(name, value);
    }
    fields = [...samples].map(([name, value]) => ({ name, type: inferType(value), required: false }));
  }
  return {
    resource, revision: stored?.revision ?? 0,
    fields: [...coreFields(resource), ...fields.map((field) => ({ ...structuredClone(field), locked: false }))]
  };
}

function normalizeFields(resource, fields) {
  const errors = [];
  if (!Array.isArray(fields) || fields.length > 100) return { errors: ['fields phải là mảng có tối đa 100 trường.'] };
  const seen = new Set();
  const previous = new Set();
  const custom = [];
  for (const field of fields) {
    if (!isObject(field)) { errors.push('Mỗi trường phải là một object.'); continue; }
    if (!validName(field.name)) errors.push(`Tên trường không hợp lệ: ${String(field.name)}. Dùng camelCase, tối đa 64 ký tự.`);
    if (seen.has(field.name)) errors.push(`Trùng tên trường: ${field.name}.`);
    seen.add(field.name);
    if (!TYPES.includes(field.type)) errors.push(`${field.name}: kiểu dữ liệu không được hỗ trợ.`);
    if (typeof field.required !== 'boolean') errors.push(`${field.name}: required phải là boolean.`);
    if (has(CORE[resource], field.name)) {
      const core = coreFields(resource).find((entry) => entry.name === field.name);
      if (field.type !== core.type || field.required !== core.required || field.previousName) errors.push(`${field.name}: trường hệ thống được bảo vệ để giữ tương thích frontend.`);
      if (has(field, 'default')) errors.push(`${field.name}: không thể thay đổi giá trị mặc định của trường hệ thống.`);
      continue;
    }
    const normalized = { name: field.name, type: field.type, required: field.required };
    if (has(field, 'default')) {
      if (!matchesType(field.default, field.type)) errors.push(`${field.name}: giá trị mặc định không đúng kiểu ${field.type}.`);
      normalized.default = structuredClone(field.default);
    }
    if (field.previousName !== undefined && field.previousName !== field.name) {
      if (!validName(field.previousName) || has(CORE[resource], field.previousName)) errors.push(`${field.name}: không thể đổi tên trường nguồn này.`);
      if (previous.has(field.previousName)) errors.push(`Trường ${field.previousName} được đổi tên nhiều lần.`);
      previous.add(field.previousName);
      normalized.previousName = field.previousName;
    }
    custom.push(normalized);
  }
  for (const name of Object.keys(CORE[resource])) if (!seen.has(name)) errors.push(`Không thể xóa trường hệ thống ${name}.`);
  return { errors, fields: custom };
}

function applyDefaults(resource, record, db) {
  const result = structuredClone(record);
  for (const field of db.adminSchema?.resources?.[resource]?.fields || []) {
    if (!has(result, field.name) && has(field, 'default')) result[field.name] = structuredClone(field.default);
  }
  return result;
}

function validateCustomFields(resource, record, db) {
  const stored = db.adminSchema?.resources?.[resource];
  if (!stored) return [];
  const errors = [];
  const allowed = new Set([...Object.keys(CORE[resource]), ...stored.fields.map((field) => field.name)]);
  for (const key of Object.keys(record)) if (!allowed.has(key)) errors.push(`${key}: trường chưa được khai báo trong cấu trúc ${resource}.`);
  for (const field of stored.fields) {
    if (!has(record, field.name)) {
      if (field.required) errors.push(`${field.name}: trường bắt buộc.`);
    } else if (!matchesType(record[field.name], field.type)) errors.push(`${field.name}: giá trị phải có kiểu ${field.type}.`);
  }
  return errors;
}

function validateSchemaState(db) {
  if (db.adminSchema === undefined) return [];
  const state = db.adminSchema;
  if (!isObject(state) || state.version !== 1 || !isObject(state.resources)) return ['adminSchema không hợp lệ: cần version=1 và resources object.'];
  const errors = [];
  for (const [resource, stored] of Object.entries(state.resources)) {
    if (!RESOURCES.includes(resource)) { errors.push(`adminSchema: tài nguyên không hợp lệ ${resource}.`); continue; }
    if (!isObject(stored) || !Number.isSafeInteger(stored.revision) || stored.revision < 1 || !Array.isArray(stored.fields)) {
      errors.push(`adminSchema.${resource}: revision hoặc fields không hợp lệ.`); continue;
    }
    if (stored.fields.some((field) => !isObject(field) || has(CORE[resource], field.name) || has(field, 'previousName'))) {
      errors.push(`adminSchema.${resource}: chỉ được lưu các trường tùy chỉnh.`); continue;
    }
    errors.push(...normalizeFields(resource, [...coreFields(resource), ...stored.fields]).errors);
  }
  return errors;
}

module.exports = { CORE, TYPES, getSchema, normalizeFields, applyDefaults, validateCustomFields, validateSchemaState };
