# Workspace verification

Executed on 2026-11-30 using Windows PowerShell, Node.js 22.15.0 and npm 10.9.2.

| Check | Actual result |
| --- | --- |
| Dependency installation | Passed; 128 packages installed from package-lock.json; Neon HTTP driver, Express, JSON/XML/XPath, RE2 and PostgreSQL test dependencies pinned |
| Reproducible installation | `npm ci --offline --no-audit --no-fund` passed using the installed package cache |
| Pinned version | `npm ls json-server --depth=0` confirmed 0.17.4 |
| Seed validation | Passed: 24 products, 3 categories, 3 banners, 12 reviews, 0 orders and 159 local image URLs |
| Automated HTTP tests | `npm test`: 83 passed, 0 failed, 1 skipped; includes 15 PostgreSQL/Neon-adapter tests and 4 deployment/configuration tests. The optional live Neon test was skipped because NEON_TEST_DATABASE_URL was absent |
| Browser admin | Passed in headless Microsoft Edge in both file mode and isolated PostgreSQL/PGlite mode: dark dashboards, data/schema editing, Mock Studio CRUD/autosave, status/delay/headers, response variants, history/logs, native mock/reset and conditional AND/OR rules |
| Vercel configuration and bundle tracing | Official Vercel JSON schema passed; @vercel/nft traced 332 files with 0 warnings, included seed and SQL, and excluded .env/local data. Required public assets exist |
| Live Neon connection | Not executed: DATABASE_URL was not configured in the local environment or .env |
| Vercel platform build/deployment | Not executed: no Vercel project/account configuration supplied; local tracing does not establish platform CDN routing or a successful deployment |
| Responsive layout | Desktop 1440×1000 and mobile 390×844 checked; no horizontal page overflow or browser JavaScript exceptions |
| Existing runtime on restart | SHA-256 unchanged after replacing the old API process with the Mock Studio-enabled server |
| Actual startup script | `npm start` initialized data/db.json and listened on 0.0.0.0:3000 |
| Local smoke script | GET health/products, POST category, GET created category, DELETE category and subsequent 404 passed |
| Runtime after smoke | 24 products, 3 categories, 3 banners, 12 reviews and 0 orders |
| Docker build | Attempted; Docker CLI is installed but the Docker Desktop Linux engine pipe was unavailable, so the image could not be built here |
| Docker health/volume/SIGTERM execution | Not verified because the Docker engine is unavailable |
| Northflank public deployment | Not executed; no connected service/public deployment URL was supplied |
| Northflank volume restart/redeploy | Not executed on the platform; local fresh-process persistence passed |
| Existing React integration | No frontend files were present; integration examples and configuration were provided |

The automated suite uses temporary databases, never a production DB_FILE or application DATABASE_URL. File-mode child processes explicitly disable remote configuration. The live Neon integration test requires a separate NEON_TEST_DATABASE_URL, uses a unique disposable namespace and cleans it up. Tests check the original ten product attributes; numeric IDs and direct response shapes; literal case-insensitive name search; category/flags/price filtering; both sort directions; pagination headers; HTTPS proxy links; CORS; all referenced local images; full CRUD for every resource; invalid inputs; missing IDs; order validation; no stock transaction; corrupt database preservation; startup without overwriting data; and development reset restrictions/backups. The smoke script is also exercised by the suite.

Admin tests also check typed/defaulted custom fields, preservation of false/zero defaults, required fields, locked core definitions, rename/delete migrations, stale revisions, startup with stored schema, same-origin browser writes and unchanged disk/memory on a simulated failed file replacement. Schema metadata shares the durable application state and cannot be edited through a raw `/adminSchema` resource route.

Mock Studio tests also cover arbitrary JSON values, dynamic parameters/query substitution, static route precedence, reserved routes, duplicate shapes, response variants, status/delay/headers, HEAD/204/205/304, stale revisions, bounded history, persistent configuration, private metadata, bounded logs, and unchanged disk/memory after a failed atomic file replacement. The data dashboard CRUD alias retains real record validation/defaults even when public routes are mocked.

Response-rule tests cover all request sources, nested AND/OR groups, comparators, false/zero/empty/missing values, fallback and deterministic selection, disabled rules, JSONPath/XML/XPath, bounded RE2 matching, rejected XML entities, persisted histories, atomic invalid configurations, preview validation without writes, custom-header preflights and matched response/rule IDs in logs.

PostgreSQL adapter tests execute the real parameterized SQL on PGlite: seed once, safe insert-only import, namespaces, bigint revision CAS, invalid state preservation, cold application instances, concurrent POST conflicts and explicit retries, persistent schema/mocks/rules/history, large gzip responses, safe load/write failures, no success before durable commit, and no JSON file creation. PGlite verifies PostgreSQL behavior but does not verify Neon's hosted HTTP/network connection.

The optional browser runner (`npm run test:browser -- PATH_TO_BROWSER`) starts its own temporary database/profile. `npm run test:browser:neon -- PATH_TO_BROWSER` runs the same interactions against a child-process PostgreSQL/PGlite fixture through the Neon adapter. Both commands passed. Screenshots are saved to ignored local files `data/admin-desktop.png`, `data/admin-mobile.png`, `data/studio-desktop.png`, `data/studio-mobile.png`, `data/rules-desktop.png` and `data/rules-mobile.png`; the user's catalog is not mutated by browser tests. Rules browser checks create nested groups, send matching/unmatched requests, toggle rules, reject invalid drafts and verify refresh persistence.

Windows child-process termination does not establish Linux signal-handling behavior. The server includes graceful SIGTERM/SIGINT handling, but container signal handling remains an unverified Docker check.

The Vercel Express entry, deployment configuration, SQL migration, safe import/init scripts and official-source links are included. Follow [Vercel + Neon](vercel-neon.md) to configure the actual database and publish the project. The Dockerfile and [Northflank guide](northflank.md) remain available for file-based deployments.
