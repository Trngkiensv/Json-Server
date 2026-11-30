'use strict';

const { validateCustomFields } = require('./schema');

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isId = (value) => Number.isSafeInteger(value) && value > 0;
const isText = (value) => typeof value === 'string' && value.trim().length > 0;
const isMoney = (value) => Number.isSafeInteger(value) && value >= 0;
const isDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));

function isImage(value) {
  if (!isText(value)) return false;
  if (/^\/images\/[a-zA-Z0-9/_-]+\.(svg|png|jpe?g|webp|avif)$/.test(value)) return true;
  try { return ['https:', 'http:'].includes(new URL(value).protocol); } catch { return false; }
}

function validateResource(resource, item, db, { historical = false } = {}) {
  if (!isObject(item)) return ['Body must be a JSON object.'];
  const errors = [];
  const check = (condition, message) => { if (!condition) errors.push(message); };
  const text = (key) => check(isText(item[key]), `${key} must be a nonempty string.`);
  const image = (key) => check(isImage(item[key]), `${key} must be an HTTP(S) URL or /images/ asset path.`);
  const exists = (collection, id) => db[collection].some((record) => record.id === id);
  if (item.id !== undefined) check(isId(item.id), 'id must be a positive safe integer.');
  check(Object.keys(item).every((key) => /^[a-z][a-zA-Z0-9]*$/.test(key)), 'Field names must use camelCase.');

  if (resource === 'products') {
    text('name');
    text('shortDescription');
    image('image');
    check(isMoney(item.price), 'price must be a nonnegative integer in VND.');
    check(isId(item.categoryId) && exists('categories', item.categoryId), 'categoryId must reference an existing category.');
    for (const field of ['isFeatured', 'isBestSeller', 'isNew']) {
      check(typeof item[field] === 'boolean', `${field} must be a boolean.`);
    }
    const colors = Array.isArray(item.colors) ? item.colors : [];
    check(colors.length >= 2 && colors.length <= 3, 'colors must contain 2–3 options.');
    const colorIds = new Set();
    for (const color of colors) {
      if (!isObject(color)) { errors.push('Each color must be an object.'); continue; }
      check(isText(color.id) && !colorIds.has(color.id), 'Color ids must be nonempty unique strings within the product.');
      colorIds.add(color.id);
      check(isText(color.name), 'Each color needs a display name.');
      check(typeof color.hex === 'string' && /^#[0-9a-f]{6}$/i.test(color.hex), 'Color hex must use #RRGGBB.');
      check(Array.isArray(color.images) && color.images.length >= 2 && color.images.every(isImage), 'Each color needs at least two valid image URLs.');
    }
    const sizes = Array.isArray(item.sizes) ? item.sizes : [];
    check(sizes.length >= 2 && sizes.every(isText) && new Set(sizes).size === sizes.length, 'sizes must contain at least two unique nonempty strings.');
    const combinations = new Set();
    const variants = Array.isArray(item.variants) ? item.variants : [];
    check(variants.length > 0, 'variants must be a nonempty array.');
    for (const variant of variants) {
      if (!isObject(variant)) { errors.push('Each variant must be an object.'); continue; }
      check(colorIds.has(variant.colorId), 'variant.colorId must reference a product color.');
      check(sizes.includes(variant.size), 'variant.size must reference a product size.');
      check(isMoney(variant.stock), 'variant.stock must be a nonnegative integer.');
      const key = JSON.stringify([variant.colorId, variant.size]);
      check(!combinations.has(key), 'Duplicate color-size variant.');
      combinations.add(key);
    }
    check(combinations.size === colors.length * sizes.length, 'Every color-size combination must have a variant.');
    check(variants.some((variant) => variant?.stock > 0), 'At least one variant must be purchasable.');
    const sections = Array.isArray(item.descriptionSections) ? item.descriptionSections : [];
    check(sections.length >= 2, 'descriptionSections must contain at least two sections.');
    for (const section of sections) {
      if (!isObject(section)) { errors.push('Each description section must be an object.'); continue; }
      check(isText(section.title), 'Each description section needs a title.');
      check(Array.isArray(section.paragraphs) && section.paragraphs.length >= 1 && section.paragraphs.length <= 2 && section.paragraphs.every(isText), 'Section paragraphs must contain 1–2 nonempty strings.');
      if (section.image !== undefined) check(isImage(section.image), 'Section image must be a valid image URL.');
      check(isText(section.imageAlt), 'Each section needs imageAlt text.');
    }
  } else if (resource === 'categories') {
    for (const key of ['name', 'slug', 'description']) text(key);
    image('image');
    check(typeof item.slug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.slug), 'slug must use lowercase words separated by hyphens.');
  } else if (resource === 'banners') {
    for (const key of ['title', 'subtitle', 'link']) text(key);
    image('image');
    if (item.mobileImage !== undefined) image('mobileImage');
    check(typeof item.link === 'string' && /^\/products(?:[/?]|$)/.test(item.link) && !item.link.includes('\\'), 'link must point to a frontend /products route.');
    check(isMoney(item.order), 'order must be a nonnegative integer.');
    check(typeof item.isActive === 'boolean', 'isActive must be a boolean.');
  } else if (resource === 'reviews') {
    for (const key of ['author', 'comment']) text(key);
    check(isId(item.productId) && (historical || exists('products', item.productId)), 'productId must reference an existing product.');
    check(Number.isInteger(item.rating) && item.rating >= 1 && item.rating <= 5, 'rating must be an integer between 1 and 5.');
    check(isDate(item.createdAt), 'createdAt must be an ISO date-time string.');
  } else if (resource === 'orders') {
    const customOrderFields = db.adminSchema?.resources?.orders?.fields.map((field) => field.name) || [];
    check(Object.keys(item).every((key) => ['id', 'items', 'total', 'status', 'createdAt', ...customOrderFields].includes(key)), 'Orders accept only documented fields or declared custom fields. Do not send personal or payment data.');
    check(['pending', 'confirmed', 'shipped', 'completed', 'cancelled'].includes(item.status), 'status must be pending, confirmed, shipped, completed or cancelled.');
    check(isDate(item.createdAt), 'createdAt must be an ISO date-time string.');
    const items = Array.isArray(item.items) ? item.items : [];
    check(items.length > 0, 'items must be a nonempty array.');
    let total = 0;
    for (const line of items) {
      if (!isObject(line)) { errors.push('Each order item must be an object.'); continue; }
      check(Object.keys(line).every((key) => ['productId', 'productName', 'colorId', 'size', 'quantity', 'unitPrice'].includes(key)), 'Order items accept only productId, productName, colorId, size, quantity and unitPrice.');
      check(isId(line.productId), 'Order productId must be a positive integer.');
      check(isText(line.productName), 'Order productName must be a nonempty string.');
      check(isText(line.colorId) && isText(line.size), 'Order items need colorId and size.');
      check(isId(line.quantity), 'quantity must be a positive integer.');
      check(isMoney(line.unitPrice), 'unitPrice must be a nonnegative integer in VND.');
      if (!historical) {
        const product = db.products.find((entry) => entry.id === line.productId);
        check(Boolean(product), 'Order productId must reference an existing product.');
        if (product) {
          const variant = product.variants.find((entry) => entry.colorId === line.colorId && entry.size === line.size);
          check(Boolean(variant), 'Order colorId and size must reference a product variant.');
          check(Boolean(variant) && variant.stock >= line.quantity, 'Requested order quantity exceeds demo stock.');
        }
      }
      total += line.quantity * line.unitPrice;
    }
    check(isMoney(item.total) && item.total === total, 'total must equal the sum of quantity × unitPrice.');
  }
  return [...errors, ...validateCustomFields(resource, item, db)];
}

module.exports = { validateResource, isObject, isId, isImage };
