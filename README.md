# Sunglasses JSON API

A standalone backend simulator for an existing React + TypeScript sunglasses shop. The workspace was empty, so this repository contains the API and integration examples.

JSON Server turns arrays into REST resources. This project pins **json-server 0.17.4**: collection reads return arrays, detail reads return objects, and IDs stay numeric. A small Node wrapper adds validation, product-name search, configurable CORS, health checks, safe database initialization and a browser-based Mock Studio. Storage can use a local JSON file or **Neon PostgreSQL**, including deployment on Vercel.

## Run locally

Use a maintained Node.js 22 release (minimum 22.15) or compatible newer LTS, with npm. From this directory:

```sh
npm ci
npm start
```

Open <http://localhost:3000/health> or <http://localhost:3000/products>.

Open **<http://localhost:3000/admin/>** for Mock Studio: create endpoints, edit the complete JSON response, choose HTTP method/path, status, headers and delay, save response variants and call the API from the browser. Valid changes auto-save after 800 ms; Ctrl+S also saves. History retains ten previous configurations, and request logs show recent calls.

The existing record and schema dashboard is at **<http://localhost:3000/admin/data.html>**. Use it to edit catalog data, add typed fields, set defaults and rename custom fields. It always manages real records through a separate admin route, even when a public endpoint returns a mock response. Both interfaces are served by this API and need no additional frontend installation. Follow the [Vietnamese admin guide](docs/admin.md) for both workflows.

Both dashboards use a dark theme. In Mock Studio, use the **Rules** tab on a non-default response to choose which requests receive it. Build nested AND/OR groups from body fields, query strings, URL parameters, headers, JSONPath or XML/XPath. The first matching enabled rule in response order selects the response; otherwise the default response is returned. The playground accepts request headers and JSON, XML or text bodies for checking rules.

Development mode restarts when server code changes:

```sh
npm run dev
```

Configuration is optional locally. In PowerShell, copy the example before editing it:

```powershell
Copy-Item .env.example .env
```

On macOS/Linux use `cp .env.example .env`. `npm start` and `npm run dev` load `.env` when present; host environment variables take precedence.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Listen interface |
| `DATABASE_URL` | Unset | Neon PostgreSQL connection string; setting it selects database storage |
| `DATABASE_NAMESPACE` | `sunglasses`; `sunglasses-preview` for Vercel Preview | Separate saved states in the database; use a distinct Neon branch for each environment |
| `DB_FILE` | `data/db.json` | Local file database when `DATABASE_URL` is absent; relative paths resolve from this repository |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated exact frontend origins |
| `NODE_ENV` | Unset; example uses `development` | Use `production` when deployed |

Origins have no path or trailing slash. Add the eventual frontend's HTTPS origin to `CORS_ORIGINS`. A single `*` allows every origin; credentials are not used.

## Included data

- 24 complete products, preserving the first ten IDs, prices and flags from the request.
- Three categories, three homepage banners, twelve fictional reviews and an initially empty orders collection.
- Two or three colors per product, three sizes, complete color-size stock combinations and sold-out examples.
- Vietnamese descriptions with two detailed sections for each product.
- 159 original, labeled SVG placeholders served by the API, with front, angled and detail views. No external image host is required.

These are sample products and illustrations, with no claims of certifications or measured lens performance. Reviews use fictional names.

## API

| Resource | Collection | Detail |
| --- | --- | --- |
| Products | `/products` | `/products/:id` |
| Categories | `/categories` | `/categories/:id` |
| Banners | `/banners` | `/banners/:id` |
| Reviews | `/reviews` | `/reviews/:id` |
| Orders | `/orders` | `/orders/:id` |

All five collections support GET, POST, PUT, PATCH and DELETE using standard collection/item routes. `GET /health` returns `{"status":"ok"}`. The API is mounted at the root, without an `/api` prefix.

The thirty built-in endpoints start in **Live** mode and retain normal JSON Server CRUD behavior. Switching one to **Mock response** serves its selected response instead: the body can contain JSON or a response template, and POST/PUT/PATCH/DELETE mock responses do not change resource records. Switch back to Live, disable the mock configuration, or reset the built-in endpoint to restore normal behavior. Custom mock endpoints support GET, POST, PUT, PATCH, DELETE and HEAD, dynamic path parameters, and `body`, `params` and `query` placeholders. Mock responses have a configurable 0–10000 ms delay and up to twenty response variants; rules select a matching variant or return the chosen default.

Examples (`curl.exe` on Windows PowerShell if `curl` is an alias):

```sh
curl "http://localhost:3000/products/1"
curl "http://localhost:3000/products?q=Black"
curl "http://localhost:3000/products?categoryId=1&isFeatured=true"
curl "http://localhost:3000/products?price_gte=400000&price_lte=500000"
curl -i "http://localhost:3000/products?_sort=price&_order=asc&_page=1&_limit=8"
curl "http://localhost:3000/banners?isActive=true&_sort=order&_order=asc"
curl "http://localhost:3000/reviews?productId=1"
```

`q` performs literal, case-insensitive product-name matching. `q=Black` returns exactly Classic Black and Everyday Black in the seed. Filters, sorting and pagination compose with search. Pagination keeps the direct array body; read `X-Total-Count` and `Link` headers for totals/navigation.

Read the [complete endpoint and CRUD reference](docs/api.md), including runnable JSON write examples and order validation.

### Response templates

Paste this directly into the Mock Studio **Body** editor for a mock POST endpoint:

```text
{
  "id": 104,
  "productId": {{body.productId}},
  "userName": "{{body.userName}}",
  "rating": {{body.rating}},
  "title": "{{body.title}}",
  "comment": "{{body.comment}}",
  "color": "{{body.color}}",
  "size": "{{body.size}}",
  "images": [],
  "createdAt": "{{body.createdAt}}"
}
```

This is template source, not static JSON before substitution. Unquoted placeholders retain the supplied JSON type; quoted placeholders produce safely escaped strings. For example, a request containing `{"productId":8,"rating":4.5,"userName":"Mai"}` returns numeric `productId`/`rating` and a string `userName`. Nested paths such as `{{body.user.name}}` and `{{body.items[0].id}}`, complete-body `{{body}}`, `{{params.id}}` and `{{query.name}}` are supported. Missing unquoted values become `null`; missing quoted values become empty strings. Values inserted from a request are not evaluated again.

The editor detects templates automatically. Format, auto-save, Ctrl+S, conditional responses and History preserve template behavior across file-backed or Neon-backed restarts. Existing JSON responses continue working, including placeholders inside strings. For the admin API, keep the ordinary JSON `body` field or use optional `bodyTemplate: "<source text>"` with `body: null`; remove `bodyTemplate` to return to a static body. The [admin guide](docs/admin.md#response-template-lấy-dữ-liệu-từ-request) includes a complete response configuration example.

Templates support values only, not dynamic object keys or executable expressions. JavaScript/function calls and prototype paths are rejected. Limits are 256 KiB per template, 2000 placeholders, JSON depth 100 and placeholder paths of 500 characters. Invalid configuration is rejected without replacing the saved version. Literal fields such as `id: 104` remain fixed, and timestamps must be supplied by the request if desired.

## Storage

`seed/db.seed.json` is the checked-in original. With `DATABASE_URL` configured, the API stores the complete catalog, custom schema, mock endpoints, response variants, rules and history in Neon. Each namespace is a JSONB document in `public.app_state`; revision checks protect concurrent writes from separate Vercel instances. Missing namespaces are initialized from the seed once. Existing database contents are validated and preserved; deploying a changed seed does not replace them. Request logs remain bounded, in-memory data for each running instance.

The optional `npm run db:init` command checks the Neon connection and initializes a missing namespace. To migrate the current local data **before** the namespace has been initialized, run:

```sh
npm run db:import -- data/db.json
```

The import validates the JSON and refuses to overwrite an existing namespace. Run it before `db:init` or the first API request if you want to retain local edits. See the [Vietnamese Vercel + Neon guide](docs/vercel-neon.md) for environment setup and migration steps. Connection strings belong only in server environment variables.

Without `DATABASE_URL`, local development uses the ignored `data/db.json` file. Startup creates the runtime directory, copies the seed **only if the file is absent**, then validates existing data. Invalid existing JSON fails startup without replacing the file. Each successful resource write is saved by JSON Server to disk. Custom schema definitions (`adminSchema`) and endpoint configurations/history (`mockStudio`) share this runtime file; their saves replace the file atomically. These internal keys are not exposed as raw REST resources.

Stop the server before explicitly resetting local development data:

```sh
npm run db:reset -- --confirm
```

Reset makes a backup before replacing local data. It requires confirmation, allows only `NODE_ENV=development` or unset, and refuses paths outside this repository's `data/` directory. It cannot reset a production `/data` mount. Restart the development server after reset or manual database edits.

File-based container deployment requires a volume mounted at `/data` and `DB_FILE=/data/db.json`. Normal container filesystems are ephemeral; setting the variable alone does not provide persistence. In file mode, run one replica and one writer process. Back up the volume before manual repairs; changing the seed in Git does not migrate an existing database. Vercel requires `DATABASE_URL` and refuses file mode.

## React and Beeceptor migration

Set this in your existing Vite project's `.env.local`, then restart Vite:

```dotenv
VITE_API_BASE_URL=http://localhost:3000
```

For deployment use `VITE_API_BASE_URL=https://YOUR_API_DOMAIN`, replacing the placeholder with your Vercel or other API HTTPS URL. [The React guide](docs/react-integration.md) shows how to preserve `useAPI<T>(url)`, resolve API image paths, load products/details/banners, create orders and perform CRUD. It also explains replacing Beeceptor URLs without changing your router or cart architecture. A copyable environment example is in [examples/frontend.env.example](examples/frontend.env.example). Never give the React frontend `DATABASE_URL`.

## Verification

```sh
npm run validate:seed
npm test
```

Tests launch real HTTP servers with isolated temporary database copies. They cover the dataset and first ten attributes, direct response shapes, name search, filters, sorting, pagination/CORS headers, every image URL, all-resource CRUD, validation, missing resources, reset restrictions and persistence across fresh processes. Admin coverage includes schema migrations and Mock Studio endpoints, response variants, route matching, delay, history and private metadata. Tests never use the production `DB_FILE`.

Neon mode is tested with real PostgreSQL SQL in an isolated PGlite database: concurrent revision checks, cold instances, schema/rule persistence, import safety, gzip responses and database failures. Tests never use the application's `DATABASE_URL`. The optional live test requires a separate `NEON_TEST_DATABASE_URL`. Use `npm run test:browser:neon -- PATH_TO_BROWSER` for the full browser workflow against the isolated PostgreSQL adapter.

To check both browser interfaces with an installed Edge or Chrome executable:

```powershell
npm run test:browser -- 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
```

To smoke-test a running local or deployed API, explicitly supply its URL:

```sh
node scripts/smoke.js http://localhost:3000
```

This reads health/products, creates a temporary category, reads it and deletes it. See [verification results](docs/verification.md) for checks actually executed in this workspace.

## Vercel and Neon

The root `app.js` exports Express without opening a port. `vercel.json` selects the Express framework and includes the seed in the function bundle; Vercel serves `public/` assets from its CDN. Connect the GitHub repository, select Node.js 22.x, set `DATABASE_URL`, `DATABASE_NAMESPACE` and `CORS_ORIGINS`, and deploy. Use a separate Neon branch for Preview deployments. [Official Express support](https://vercel.com/docs/frameworks/backend/express).

Open `https://YOUR_PROJECT.vercel.app/admin/` for Mock Studio, `/admin/data.html` for real data, and `/products` for the API. Data and rule changes persist in Neon across redeployments. No persistent disk or `DB_FILE` configuration is needed on Vercel. The [Vietnamese deployment guide](docs/vercel-neon.md) includes the exact settings, safe local-data import and verification steps.

## Docker and Northflank

```sh
docker build -t sunglasses-api .
docker run --rm --name sunglasses-api -p 3000:3000 --mount type=volume,source=sunglasses-data,target=/data -e CORS_ORIGINS=http://localhost:5173 sunglasses-api
```

The Node 22 image uses `npm ci`, runs as `node:node`, binds port 3000, handles SIGTERM and includes an HTTP health check. The named volume survives container removal; do not delete it when testing persistence.

Follow the [Northflank guide](docs/northflank.md) for GitHub, build settings, port exposure, volume setup, health probes, public CRUD checks, and restart/redeploy verification. Storage availability and costs depend on the account and plan; the guide links current official sources.

## Demo limitations and troubleshooting

This API and its browser admin are publicly writable, with no login or roles. Anyone who can reach them can modify demo data, custom field definitions and mock endpoints. CORS restricts browsers; it is not authentication and does not prevent command-line clients from writing. Do not store personal information, payment details or secrets here, or embed privileged tokens in Vite code.

Orders store demo snapshots and validate totals and variants. They perform no payment, stock decrement, reservation or inventory transaction. Both storage modes are intended for a small demo, with no production commerce guarantees. The local file store has no multi-process coordination; Neon protects concurrent state updates but still stores one complete JSON document per namespace. JSON Server may cascade product deletion to related reviews; order item snapshots remain historical.

| Symptom | Check |
| --- | --- |
| Browser CORS failure | Add the exact Vite/deployed frontend origin; restart the API |
| Detail returns 404 | Use `/products/1`, not a Beeceptor-specific path or array index |
| Write returns 400 | Inspect JSON `details`; send a complete record for PUT |
| Write returns 415 | Add `Content-Type: application/json` |
| API returns the same body for every request | Check whether the endpoint is using a static Mock response; switch to Live for JSON Server filtering and CRUD |
| Images are missing in React | Resolve `/images/...` against the API origin as shown in the React guide |
| Deployment won't start or API returns 503 | On Vercel, check `DATABASE_URL`, Neon access and other server environment variables; for Docker check logs and volume permissions |
| Data disappears on redeploy | On Vercel, verify that the same Neon branch and namespace are configured; in file mode verify the persistent volume and one replica |
| Existing database is invalid | Back it up and repair it; startup deliberately preserves it |
| Port is already in use | Stop the existing process or change `PORT` |

Upstream behavior: [JSON Server 0.17.4 documentation](https://github.com/typicode/json-server/blob/v0.17.4/README.md). Keep the pinned version; v1 uses different ID and pagination behavior.
