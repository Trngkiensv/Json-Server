'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ROOT, SEED_FILE } = require('../src/config');
const { validateDatabase } = require('../src/database');

const db = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
const errors = validateDatabase(db);
if (db.products.length !== 24) errors.push('The seed must contain exactly 24 products.');
const images = new Set();
for (const product of db.products) {
  images.add(product.image);
  product.colors.forEach((color) => color.images.forEach((src) => images.add(src)));
  product.descriptionSections.forEach((section) => { if (section.image) images.add(section.image); });
}
for (const resource of ['categories', 'banners']) {
  db[resource].forEach((item) => { images.add(item.image); if (item.mobileImage) images.add(item.mobileImage); });
}
for (const src of images) {
  if (src.startsWith('/images/') && !fs.existsSync(path.join(ROOT, 'public', src))) errors.push(`Missing local asset: ${src}`);
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`Seed valid: ${db.products.length} products, ${db.categories.length} categories, ${db.banners.length} banners, ${db.reviews.length} reviews, ${db.orders.length} orders; ${images.size} local image URLs checked.`);
}
