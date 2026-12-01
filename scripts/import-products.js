'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { getConfig, ROOT } = require('../src/config');
const { createNeonStore } = require('../src/neon-store');
const { importProducts } = require('../src/product-import');

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const expectedArgument = args.find((value) => value.startsWith('--expected-revision='));
  const positional = args.filter((value) => !value.startsWith('--'));
  if (positional.length !== 1 || args.some((value) => value.startsWith('--') && value !== '--apply' && value !== expectedArgument)) {
    throw new Error('Usage: node --env-file-if-exists=.env scripts/import-products.js path/to/products.json [--apply] [--expected-revision=REVISION]');
  }
  const config = getConfig();
  if (!config.databaseUrl) throw new Error('Đặt DATABASE_URL trong .env để nhập sản phẩm vào Neon.');
  let products;
  try { products = JSON.parse(fs.readFileSync(path.resolve(ROOT, positional[0]), 'utf8').replace(/^\uFEFF/, '')); }
  catch { throw new Error('Không đọc được file sản phẩm. Kiểm tra đường dẫn và cú pháp JSON.'); }
  const result = await importProducts(createNeonStore(config), products, {
    apply, expectedRevision: expectedArgument?.slice('--expected-revision='.length), backupDirectory: path.join(ROOT, 'data', 'backups')
  });
  console.log(JSON.stringify({ namespace: config.databaseNamespace, ...result }, null, 2));
  if (!apply) console.log('Đã kiểm tra; chưa nhập sản phẩm. Thêm --apply và --expected-revision=' + result.revision + ' để áp dụng đúng bản đã kiểm tra.');
  else if (!result.applied) console.log('Dữ liệu đã trùng với file; không cần ghi lại.');
}

main().catch((error) => {
  console.error(error.code?.startsWith('NEON_') || error.code?.startsWith('PRODUCT_IMPORT_') || !error.code ? error.message : 'Không thể nhập sản phẩm. Kiểm tra file và kết nối Neon.');
  if (error.backupFile) console.error('Bản sao lưu: ' + error.backupFile);
  process.exitCode = 1;
});
