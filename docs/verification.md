# Workspace verification

Executed on 2026-11-30 using Windows PowerShell, Node.js 22.15.0 and npm 10.9.2.

| Check | Actual result |
| --- | --- |
| Dependency installation | Passed; 126 packages installed from package-lock.json; JSON/XML/XPath and RE2 rule dependencies pinned |
| Reproducible installation | `npm ci --offline --no-audit --no-fund` passed using the installed package cache |
| Pinned version | `npm ls json-server --depth=0` confirmed 0.17.4 |
| Seed validation | Passed: 24 products, 3 categories, 3 banners, 12 reviews, 0 orders and 159 local image URLs |
| Automated HTTP tests | `npm test`: 64 passed, 0 failed, 0 skipped, including 12 admin/schema tests, 13 Mock Studio tests and 19 response-rule tests |
| Browser admin | Passed in headless Microsoft Edge: dark dashboards, data/schema editing, Mock Studio CRUD/autosave, status/delay/headers, response variants, history/logs, native mock/reset and conditional AND/OR rules |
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

The automated suite uses temporary databases, never a production DB_FILE. It checks the original ten product attributes; numeric IDs and direct response shapes; literal case-insensitive name search; category/flags/price filtering; both sort directions; pagination headers; HTTPS proxy links; CORS; all referenced local images; full CRUD for every resource; invalid inputs; missing IDs; order validation; no stock transaction; corrupt database preservation; startup without overwriting data; and development reset restrictions/backups. The smoke script is also exercised by the suite.

Admin tests also check typed/defaulted custom fields, preservation of false/zero defaults, required fields, locked core definitions, rename/delete migrations, stale revisions, startup with stored schema, same-origin browser writes and unchanged disk/memory on a simulated failed file replacement. Schema metadata is kept in the same persistent runtime file and cannot be edited through a raw `/adminSchema` resource route.

Mock Studio tests also cover arbitrary JSON values, dynamic parameters/query substitution, static route precedence, reserved routes, duplicate shapes, response variants, status/delay/headers, HEAD/204/205/304, stale revisions, bounded history, persistent configuration, private metadata, bounded logs, and unchanged disk/memory after a failed atomic file replacement. The data dashboard CRUD alias retains real record validation/defaults even when public routes are mocked.

Response-rule tests cover all request sources, nested AND/OR groups, comparators, false/zero/empty/missing values, fallback and deterministic selection, disabled rules, JSONPath/XML/XPath, bounded RE2 matching, rejected XML entities, persisted histories, atomic invalid configurations, preview validation without writes, custom-header preflights and matched response/rule IDs in logs.

The optional browser runner (`npm run test:browser -- PATH_TO_BROWSER`) starts its own temporary database/profile. Screenshots are saved to ignored local files `data/admin-desktop.png`, `data/admin-mobile.png`, `data/studio-desktop.png`, `data/studio-mobile.png`, `data/rules-desktop.png` and `data/rules-mobile.png`; the user's catalog is not mutated by browser tests. Rules browser checks create nested groups, send matching/unmatched requests, toggle rules, reject invalid drafts and verify refresh persistence.

Windows child-process termination does not establish Linux signal-handling behavior. The server includes graceful SIGTERM/SIGINT handling, but container signal handling remains an unverified Docker check.

The Dockerfile, Northflank configuration guide, public smoke command, persistence procedure and official-source links are included. Follow [the deployment guide](northflank.md) with a running Docker engine and your real Northflank service to complete cloud verification.
