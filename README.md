# ghar-net — “WiFi Yahan Nahi Aata”

A home Wi-Fi placement helper: choose a sample home, see an estimated signal field over its 3D rooms, mark the places where you work or relax, drag your router, and ask the app to find a better position.

> **Simulation, not a measuring instrument.** The signal model is an explainable indoor log-distance estimate with approximate wall/floor losses. It does not model antenna patterns, reflections, diffraction, neighboring networks, construction-specific materials, or real device measurements. A browser cannot read your Wi-Fi RSSI. Treat the colour map and dBm values as planning guidance, and validate important rooms with a real device.

## Stack and what each part does

| Requested technology | Real responsibility in this project |
| --- | --- |
| Angular | Standalone app, responsive experience, home and band selection, activity markers, room verdicts, live UI state, API calls. |
| Three.js | Interactive 3D floor/furniture/wall scene, orbit camera, draggable router, floor switching, colour-stepped signal tiles. |
| Nest.js | `/api/simulate`, `/api/recommend`, project save/read, health, Power Automate alert webhook, Prometheus metrics. |
| Redis | 24-hour cache for repeat simulations/recommendations and short-lived saved scenarios. In-memory fallback keeps local development working. |
| AWS | Terraform provisions private S3 + CloudFront for Angular, ALB + ECS Fargate for the Nest API, ECR, managed Redis, Secrets Manager, CloudWatch logs, and an Amazon Managed Prometheus workspace. |
| Terraform | Reproducible AWS VPC/network, container, Redis, CDN/static hosting, secrets, logs and monitoring infrastructure. |
| Power Automate | Receives low-coverage events from Nest and can send a Microsoft Teams nudge to check router placement before buying an extender. |
| Prometheus | Nest exposes request, simulation, recommendation-latency and runtime metrics; local Prometheus scrapes the API and evaluates availability/latency/cache alerts. AWS provisions an AMP workspace for a production remote-write integration. |

## Features

- 1 BHK, 2 BHK and two-floor sample homes.
- Orbit, pan and zoom a furnished 3D house. Switch floors in the duplex.
- Move the router directly in the 3D view; signal cells, room verdicts and activity-spot estimates react to its position and selected 2.4/5/6 GHz band.
- Add/remove work, study, TV or custom spots.
- **Find best spot** searches valid floor-plan positions, favouring marked activities and usable room coverage. The Nest API returns a recommendation and before/after estimate; the UI has a local fallback when the API is unavailable.
- Save a recommended scenario for 24 hours via Redis (in-memory in local fallback mode).
- Low coverage can be sent to a Power Automate HTTP trigger; the included flow blueprint describes a Teams notification.
- Prometheus-compatible `/api/metrics`, health endpoint and example alerts.

### Model notes

We use a deliberately small, explainable model: received signal starts at a configurable-band reference level, decreases with `20 log10(distance)` and frequency loss, and accumulates simple interior-wall / floor penalties. Room centres and marked activities get a dBm estimate. The recommended position is a grid search across valid floor-plan areas, scored more strongly toward marked activities. Colour bands are discrete (green/lime/amber/coral) to keep the visualization legible. These are rough defaults, not calibrated propagation constants or RF engineering predictions. Walls are represented as floor-plan room boundaries; the model is not a full ray tracer or electromagnetic solver.

## Run locally

Requirements: Node.js 22+, npm. Redis and Docker Compose are optional.

```bash
npm install
npm run dev
```

Open `http://localhost:4200`. Angular proxies `/api` to Nest at port `3000`, so browser code uses relative paths. If Redis isn't running or `REDIS_URL` is unset, the Nest service uses an in-memory TTL cache.

Run API tests and production builds:

```bash
npm test
npm run build
```

Optional local Redis + Prometheus:

```bash
docker compose up --build
```

- Nest API: `http://localhost:3000/api/health`
- Prometheus: `http://localhost:9090`
- Metrics: `http://localhost:3000/api/metrics`

Optional environment variables (set in the API process):

```text
PORT=3000
REDIS_URL=redis://localhost:6379
COVERAGE_ALERT_THRESHOLD=60
POWER_AUTOMATE_WEBHOOK_URL=<private Power Automate HTTP-trigger URL>
```

Never commit the real Power Automate webhook URL. It is a bearer secret.

## API

- `GET /api/health` — service status and cache mode.
- `POST /api/simulate` — body `{layoutId, rooms, router, activities, band}`; returns room/activity signal estimates and estimated coverage.
- `POST /api/recommend` — same body; returns a recommended `x`, `z`, `floor`, before/after coverage and estimated change.
- `POST /api/projects` — stores a scenario; returns an ID.
- `GET /api/projects/:id` — retrieves the short-lived scenario.
- `POST /api/alerts/coverage` — sends a low-coverage payload to Power Automate if configured.
- `GET /api/metrics` — Prometheus exposition format.

## Production deployment (AWS)

Terraform is in `infra/terraform`. It creates real billable AWS resources. Review the plan, region, CIDRs, desired capacity, Redis topology and cost before applying. Terraform state contains sensitive infrastructure values; use a private, encrypted remote backend and tightly scoped access in real deployments.

1. Build/push API image to ECR. Create the ECR repository first with a minimal bootstrap apply or create it in the AWS console, then use the Terraform output URI.
2. Set `api_image` in a private `terraform.tfvars` (copy the example; do not commit populated vars).
3. Optionally configure the Power Automate trigger and inject its URL using a protected CI variable. `power_automate_webhook_url` is marked sensitive; the module stores it in Secrets Manager for ECS injection.
4. Run `terraform init`, `terraform plan`, then `terraform apply` after reviewing cost/security. The plan provisions ECS/ALB/ECR, so a bootstrap repository/image push and a second apply may be needed.
5. Build the Angular app with `npm run build --workspace apps/web`, sync `apps/web/dist/wifi-home/browser/` to the `web_bucket` output and invalidate CloudFront. CloudFront routes `/api/*` to the Nest ALB.
6. Export the `prometheus_remote_write_url` and configure a Prometheus/ADOT deployment with AWS SigV4 remote write and `aps:RemoteWrite` IAM permission to the output AMP workspace. The included local Prometheus setup scrapes `/api/metrics`; AMP is provisioned as the managed destination, not a self-configuring scrape agent.

Terraform is a starter production topology, not a security audit. Use HTTPS to the origin, WAF, alarms, autoscaling, backup/retention policy, CI image publishing, secret rotation, restricted ingress and private ECS egress endpoints before real customer traffic.

## Existing project research

A detailed, implementation-oriented comparison and source links are in [`docs/EXISTING_PROJECTS.md`](docs/EXISTING_PROJECTS.md). These are research references, not dependencies or copied code. Our app uses only the requested application stack.
