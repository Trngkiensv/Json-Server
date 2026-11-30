# Endpoint reference

Local base URL: `http://localhost:3000`. Use your actual public HTTPS URL after deployment. There is no `/api` prefix. All prices are integer VND.

The browser dashboard is available at `/admin/`. See the [admin guide](admin.md) for managing records and typed custom fields. Core frontend fields remain protected. After saving a resource schema, writes to that resource must use only its declared fields; missing custom fields with defaults are filled automatically.

## Routes and status codes

For each resource `products`, `categories`, `banners`, `reviews`, `orders`:

| Method | Route | Result |
| --- | --- | --- |
| GET | `/resource` | 200, direct array |
| GET | `/resource/:id` | 200, one object |
| POST | `/resource` | 201, created object and Location header |
| PUT | `/resource/:id` | 200, complete replacement |
| PATCH | `/resource/:id` | 200, partially updated object |
| DELETE | `/resource/:id` | 200, `{}`; subsequent GET returns 404 |

`GET /health` returns 200 and `{"status":"ok"}`. `/images/:filename` serves the checked-in placeholders. Nested resource routes are not part of this API.

| Error | Meaning |
| --- | --- |
| 400 | Malformed JSON or invalid data; inspect `error` and `details` |
| 403 | The supplied browser Origin is not configured |
| 404 | Resource, item or path does not exist |
| 405 | Method is not supported for this collection/item route |
| 409 | Duplicate ID or deletion of a category still used by products |
| 413 | Body exceeds the parser's size limit |
| 415 | JSON write lacks `Content-Type: application/json` |

All IDs are positive safe integer numbers. Omit `id` on POST to receive a numeric ID. Provided duplicate IDs return 409. IDs cannot change through PUT/PATCH. A PATCH is validated after merging it into the existing object; a PUT needs every required field.

## Product search and queries

```text
GET /products
GET /products/1
GET /products/2
GET /products?q=Black
GET /products?q=black
GET /products?q=Round
GET /products?q=Gold
GET /products?categoryId=1
GET /products?isFeatured=true
GET /products?isBestSeller=true
GET /products?isNew=true
GET /products?price_gte=400000&price_lte=500000
GET /products?_sort=price&_order=asc
GET /products?_sort=price&_order=desc
GET /products?_sort=name&_order=asc
GET /products?_sort=name&_order=desc
GET /products?_page=1&_limit=8
GET /products?q=Round&isNew=true&_sort=price&_order=asc&_page=1&_limit=4
```

The wrapper maps product `q` to an escaped `name_like` filter before handing the request to JSON Server. This restricts search to literal substrings of the name, ignoring case. Other resources retain JSON Server's native full-text `q`. Use URL encoding or Axios `params` for spaces and special characters.

`_page` starts at 1. With `_limit=8`, a 24-product dataset has three pages. The response is still a product array. `X-Total-Count` is the matching count before slicing; calculate `Math.ceil(total / limit)`. `Link` contains navigation links. Both headers are exposed through CORS. GET without pagination returns all matching records. JSON Server 0.17.4 also supports repeated field filters, `_gte`, `_lte`, `_ne`, `_like`, and multiple sort fields.

```text
GET /banners?isActive=true&_sort=order&_order=asc
GET /banners/1
GET /categories
GET /categories/1
GET /reviews?productId=1
GET /orders
```

## Resource schemas

| Resource | Required fields in writes (ID optional on POST) |
| --- | --- |
| Product | `name`, `price`, `image`, `categoryId`, `isFeatured`, `isBestSeller`, `isNew`, `shortDescription`, `colors`, `sizes`, `variants`, `descriptionSections` |
| Category | `name`, `slug`, `description`, `image` |
| Banner | `title`, `subtitle`, `image`, `link`, `order`, `isActive`; `mobileImage` is optional |
| Review | `productId`, `author`, `rating`, `comment`, `createdAt` |
| Order | `items`, `total`, `status`, `createdAt` |

Product colors contain unique string `id`, display `name`, `hex` in `#RRGGBB` form and at least two image URLs. Products have two or three colors and multiple unique size strings. Every color-size pair must have exactly one `{colorId, size, stock}` variant with nonnegative integer stock; at least one must be purchasable. Each description section needs `title`, `paragraphs` (one or two strings), `imageAlt` and optionally `image`.

Products must reference existing categories. Reviews must reference existing products when written, with integer ratings 1–5. `createdAt` is an ISO date-time string. Banner `order` is a nonnegative integer, `isActive` is boolean, and `link` points to a frontend `/products` route. Image strings accept HTTP(S) URLs or local `/images/...` paths; all seed images are local and tested. If you supply replacement external assets, verify those URLs yourself.

## Runnable CRUD examples

Start the API first. These commands use files so quoting works in PowerShell and other shells. Use `curl.exe` instead of `curl` on Windows if needed.

Prepare a complete product by cloning the seed, omitting its ID, and setting a unique demo name:

```sh
node -e "const fs=require('node:fs');const p=JSON.parse(fs.readFileSync('seed/db.seed.json','utf8')).products[0];delete p.id;p.name='Temporary demo sunglasses';fs.writeFileSync('data/product-create.json',JSON.stringify(p));"
curl -i -X POST "http://localhost:3000/products" -H "Content-Type: application/json" --data-binary "@data/product-create.json"
```

Use the returned ID for reads and deletion. The following updates operate on seeded product 1 in your local runtime database:

```sh
node -e "require('node:fs').writeFileSync('data/product-patch.json',JSON.stringify({price:455000}));"
curl -i -X PATCH "http://localhost:3000/products/1" -H "Content-Type: application/json" --data-binary "@data/product-patch.json"
node -e "const fs=require('node:fs');const p=JSON.parse(fs.readFileSync('seed/db.seed.json','utf8')).products[0];p.shortDescription='Gọng vuông gọn gàng trong bản thay thế demo.';fs.writeFileSync('data/product-put.json',JSON.stringify(p));"
curl -i -X PUT "http://localhost:3000/products/1" -H "Content-Type: application/json" --data-binary "@data/product-put.json"
```

Replace `RETURNED_ID` with the ID from your POST:

```sh
curl -i "http://localhost:3000/products/RETURNED_ID"
curl -i -X DELETE "http://localhost:3000/products/RETURNED_ID"
curl -i "http://localhost:3000/products/RETURNED_ID"
```

Expect the final GET to return 404. You can reset local demo changes using the explicit development reset command in the README.

## Demo checkout

Prepare and send a valid order using the first available seed variant:

```sh
node -e "const fs=require('node:fs');const p=JSON.parse(fs.readFileSync('seed/db.seed.json','utf8')).products[0];const v=p.variants.find(v=>v.stock>0);const order={items:[{productId:p.id,productName:p.name,colorId:v.colorId,size:v.size,quantity:1,unitPrice:p.price}],total:p.price,status:'pending',createdAt:new Date().toISOString()};fs.writeFileSync('data/order.json',JSON.stringify(order));"
curl -i -X POST "http://localhost:3000/orders" -H "Content-Type: application/json" --data-binary "@data/order.json"
curl "http://localhost:3000/orders"
```

Use current API data if you've modified stock or prices. An order item stores `productId`, `productName`, `colorId`, `size`, positive integer `quantity` and nonnegative integer `unitPrice`. Total must equal the sum of quantity × unit price. Status accepts `pending`, `confirmed`, `shipped`, `completed`, `cancelled`. Requested variants must exist and have enough demo stock when written. Orders do not decrement inventory and accept no customer/payment fields. Prices/names are caller-provided demo snapshots, not authoritative payment calculations.

Product deletion can remove dependent reviews through JSON Server's native cascading behavior. Existing order item snapshots survive product deletion and remain readable after restart. Updating such an order requires currently valid referenced variants.

## Public smoke test

```sh
node scripts/smoke.js http://localhost:3000
```

Supply your actual HTTPS URL for deployed testing. The script checks health, reads products, POSTs a temporary category, reads it, DELETEs it and verifies 404. With `--keep`, it leaves the created category and prints the read/delete URL for restart testing:

```sh
node scripts/smoke.js https://YOUR_NORTHFLANK_DOMAIN --keep
```

After restart/redeploy, GET the printed URL and then DELETE it. A Neon-backed deployment (same database branch and namespace), or a file deployment with a persistent volume, should preserve the new record. Do not interpret the original seed appearing as proof that new writes persist. See [Vercel + Neon deployment](vercel-neon.md).

With Neon, competing writes are checked against the database revision. A definite concurrent update returns 409; reload before retrying. A database connection/write failure returns 503, and an uncertain write is never automatically replayed. Successful responses are sent only after durable commit. API response shapes, filtering, pagination and validation are unchanged.

Query syntax reference: [JSON Server 0.17.4](https://github.com/typicode/json-server/blob/v0.17.4/README.md).
