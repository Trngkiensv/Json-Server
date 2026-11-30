# Northflank deployment and persistence

This is a standalone repository: Dockerfile path `/Dockerfile`, build context `/` (the repository root; locally `.`). No frontend build step is required. The following steps prepare a public university demo, with one JSON-file writer.

## 1. Push to GitHub

Run checks locally:

```sh
npm ci
npm run validate:seed
npm test
```

Create an empty GitHub repository. From this API directory, run the following, replacing `YOUR_GITHUB_REMOTE_URL` with the URL GitHub gives you:

```sh
git init
git add .
git commit -m "Add sunglasses JSON Server API"
git branch -M main
git remote add origin YOUR_GITHUB_REMOTE_URL
git push -u origin main
```

`.gitignore` excludes `.env`, node_modules and runtime data. Commit package-lock.json, seed data, source and public assets. This setup has not pushed anything to your GitHub account automatically.

## 2. Create the Northflank project and service

Create a Northflank project in an available region, link your GitHub account, and create a **combined** build-and-deploy service. Select the API repository and `main` branch. Combined services can build and deploy from the selected Git branch. [Official walkthrough](https://northflank.com/docs/v1/application/getting-started/build-and-deploy-your-code).

Choose **Dockerfile** as the build method. Use the repository root as context and `/Dockerfile` as the Dockerfile location. In interfaces showing relative paths, these are `.` and `Dockerfile`. Keep the image's startup command; it already runs `node src/server.js`. [Docker build settings](https://northflank.com/docs/v1/application/build/build-with-a-dockerfile).

## 3. Configure runtime variables

```dotenv
NODE_ENV=production
PORT=3000
HOST=0.0.0.0
DB_FILE=/data/db.json
CORS_ORIGINS=http://localhost:5173
```

Add the actual frontend HTTPS origin to `CORS_ORIGINS` when available, separated by a comma. Origins contain no path or trailing slash. Keep these as runtime variables, not Docker build arguments. The API must listen on `0.0.0.0` so the platform can reach it.

## 4. Attach a persistent volume

In the service's Volumes page (or advanced service creation options), add a volume, choose the smallest suitable size allowed by your account/region, select **Single Read/Write**, and set its **container mount path** to `/data`. Leave the optional volume subdirectory path empty to mount the volume root.

Northflank documents that this mode restricts the service to one instance and terminates the old container before starting its replacement. This fits the single JSON writer and means restarts may briefly interrupt requests. The image declares `USER node:node`; check volume permissions if startup reports EACCES. [Volume modes, mounting and permissions](https://northflank.com/docs/v1/application/databases-and-persistence/add-a-volume).

Keep exactly **one replica** and one Node process. Do not use a shared multi-writer volume or horizontal scaling with JSON Server. `DB_FILE=/data/db.json` must match the mounted directory. The first startup seeds only an absent file; subsequent starts use the existing database. Never replace the runtime file as part of a deploy.

An ordinary container filesystem is ephemeral. Without an available attached persistent volume, new CRUD changes can disappear on replacement/redeployment; the environment setting alone cannot fix that. If your account/plan does not offer this volume, this deployment does not meet the persistence requirement. Choose an eligible plan or accept a disposable demo until storage is available.

## 5. Expose the HTTP port and obtain HTTPS

In **Configure → Networking**, add/check port `3000`, protocol **HTTP**, accessibility **Public**. Save it. Copy the generated public endpoint shown for that port and use its HTTPS URL. Northflank supplies the public domain and TLS; the Node container continues serving HTTP internally. [Port and HTTPS documentation](https://northflank.com/docs/v1/application/network/configure-ports).

There is no hardcoded deployment domain in this project. A dashboard URL is not your API base URL.

## 6. Configure `/health` probes

Add an HTTP **readiness** probe on port `3000`, path `/health`. Suggested values: initial delay 5 seconds, interval 10 seconds, timeout 3 seconds, failure threshold 3, success threshold 1. Add a liveness probe using the same endpoint if desired. These platform checks are configured separately from the included Docker HEALTHCHECK. [Health probe documentation](https://northflank.com/docs/v1/application/observe/configure-health-checks).

The response must be HTTP 200 with `{"status":"ok"}`. The endpoint confirms that the process completed startup; it does not continuously test disk capacity or permissions.

## 7. Deploy and inspect logs

Deploy the selected commit and confirm successful build/startup in the service logs. Expect a listener on port `3000` and runtime database `/data/db.json`. The initialization message should appear only when that file was absent. An existing corrupt/invalid database causes startup to fail without overwriting it.

If startup fails, inspect the specific error: wrong build context, unavailable port, invalid configuration, missing assets, or volume permissions. Back up invalid stored data before repairing it. Do not run the development reset in production.

## 8. Test the public URL

In PowerShell, set the real public API URL and test reads and writes:

```powershell
$apiBase = 'https://YOUR_NORTHFLANK_DOMAIN'
curl.exe -i "$apiBase/health"
curl.exe -i "$apiBase/products?_page=1&_limit=8"
curl.exe -i -H 'Origin: http://localhost:5173' "$apiBase/products?_page=1&_limit=8"
node scripts/smoke.js $apiBase
```

Replace the placeholder first. The smoke command verifies GET, POST, read-back, DELETE, and the final 404 using its own temporary category. The paginated response should expose X-Total-Count and Link. On macOS/Linux use `curl` and pass your URL directly to `node scripts/smoke.js`.

## 9. Verify restart and redeploy persistence

Create a record and retain it for this check:

```powershell
node scripts/smoke.js $apiBase --keep
```

Copy the category URL printed by the script. Restart the service, then GET that exact URL. Redeploy the service and GET it again. Both reads should return the created category. Finish by deleting only that temporary category and confirming 404:

```powershell
$recordUrl = 'PASTE_THE_CATEGORY_URL_PRINTED_BY_THE_SCRIPT'
curl.exe -i $recordUrl
curl.exe -i -X DELETE $recordUrl
curl.exe -i $recordUrl
```

Seeing the original seed alone does not prove persistence. If your created category disappears, inspect the attached volume and DB_FILE settings and verify you still use one replica. Retain the same volume across deploys and back it up separately; volume deletion is data deletion.

## 10. Connect React

In the existing frontend's `.env.local`, set:

```dotenv
VITE_API_BASE_URL=https://YOUR_NORTHFLANK_DOMAIN
```

Replace with the actual API URL and rebuild/redeploy Vite. Add the actual frontend origin to the API's runtime `CORS_ORIGINS`. See [React integration and Beeceptor migration](react-integration.md). CORS is not authorization; this remains an anonymous writable demo.

The included dashboard is served at `/admin/` on the same API host. Its custom field definitions are stored with the runtime database, so the same `/data` volume persists both records and schema. See the [admin guide](admin.md). The dashboard has no login and is also publicly writable when the API is public.

## Sandbox limits and costs

Checked against official pages on **2026-11-30**: the pricing page describes a Sandbox allowance across two services, two jobs and one database, with up to $20/month of Northflank Cloud resources. Compute, persistent disks and network egress have separate usage rates. Do not assume every resource or volume is included. Check your dashboard's eligibility and estimate before provisioning. [Current pricing](https://northflank.com/pricing).

The pricing page and billing guide currently differ about whether a payment method is required; follow the signup/account requirements you actually see. The billing guide says quotas depend on your plan and describes the free tier as suitable for exploration. This guide does not guarantee free persistent storage for your account. [Official billing guide](https://northflank.com/docs/v1/application/billing/pricing-on-northflank).

Use the smallest suitable single service/volume, avoid unrelated addons, and review the billing estimate. If volume creation is unavailable, stop before claiming durable persistence. An upgrade may incur charges; account costs cannot be verified from this local workspace.

## Docker checks locally

With a running Docker engine:

```sh
docker build -t sunglasses-api .
docker run -d --name sunglasses-api -p 3000:3000 --mount type=volume,source=sunglasses-data,target=/data -e CORS_ORIGINS=http://localhost:5173 sunglasses-api
docker inspect --format '{{.State.Health.Status}}' sunglasses-api
node scripts/smoke.js http://localhost:3000 --keep
docker restart sunglasses-api
```

Read and delete the printed category URL after restart. To check replacement with the same volume, stop and remove this named test container, then rerun it with the same mount:

```sh
docker stop sunglasses-api
docker rm sunglasses-api
docker run -d --name sunglasses-api -p 3000:3000 --mount type=volume,source=sunglasses-data,target=/data -e CORS_ORIGINS=http://localhost:5173 sunglasses-api
```

Do not remove `sunglasses-data` while checking durability. Read [actual workspace verification](verification.md) for the distinction between implemented configuration and executed Docker/cloud checks.
