# GharNet — “WiFi Yahan Nahi Aata”

**Find a better place for your router before buying another device.** GharNet is a full-stack Wi-Fi placement demonstrator: choose a sample home, view an estimated signal field on a furnished 3D model, mark the rooms and activities that matter, move the router, and ask the app to search for a better spot.

> **Important accuracy note:** this is an explanatory planning simulation, not a Wi-Fi measurement tool or an RF-grade propagation solver. A browser cannot read your actual Wi-Fi RSSI. The model uses approximate distance, wall and floor losses; real signal depends on construction, router/client hardware, antenna orientation, interference, doors, furniture and many other factors. Validate important rooms with an actual device.

## Contents

- [What is implemented](#what-is-implemented)
- [Technology stack and responsibilities](#technology-stack-and-responsibilities)
- [How the simulation works](#how-the-simulation-works)
- [Architecture and data flow](#architecture-and-data-flow)
- [Repository map](#repository-map)
- [Run locally](#run-locally)
- [Nest API](#nest-api)
- [Redis and project data](#redis-and-project-data)
- [Prometheus monitoring](#prometheus-monitoring)
- [Power Automate integration](#power-automate-integration)
- [AWS and Terraform](#aws-and-terraform)
- [Existing-project research](#existing-project-research)
- [Known limitations and work remaining](#known-limitations-and-work-remaining)
- [Verification](#verification)

## What is implemented

### Angular + Three.js experience

- Three sample layouts: **1 BHK**, **2 BHK**, and a **two-floor duplex**.
- A furnished, interactive 3D home rendered with Three.js. Orbit/pan/zoom the view and drag the router to another position.
- Replaced the box-only furniture with locally bundled, textured 1K glTF furniture models: sofa, armchair, coffee/dining tables, bed, desks and chairs. They use PBR textures and warm cutaway-home lighting; model loading falls back to shaped proxy furniture if an asset cannot load.
- Dark architectural studio theme with charcoal/plum-green surfaces, warm accent lighting, dark oak floors and legible signal colours.
- A stepped, colour-coded signal layer updates as router position, transmit-power setting, activity priority or band changes. Duplex mode has dynamic floor controls and estimated floor-to-floor loss.
- Select **2.4 GHz**, **5 GHz** or **6 GHz**; adjust router X/Z position and modeled transmit power (**12–24 dBm**) with controls synchronized to dragging the router in the 3D scene.
- Default activity markers for video calls, work, and streaming; add gaming, smart-home, or other activity spots by selecting a type and placing it on the floor. Adjust each spot’s priority (1–5), move the router, and remove spots. These settings are sent to the recommendation API.
- A room-by-room estimated RSSI/verdict panel, estimated coverage percentage and average signal at marked spots.
- **Find best spot** asks the Nest API to search for a better router position. The UI has a local search fallback if the API is unavailable.
- Responsive layouts for desktop and smaller screens.

### Nest.js services

- Simulation estimates for room centres and marked activity locations.
- Grid-search router placement recommendation, favouring user-marked activities and usable room coverage.
- Health check, short-lived scenario save/read endpoints, low-coverage alert endpoint and Prometheus-compatible metrics.

### Operations and deployment groundwork

- Redis TTL caching with an in-memory local-development fallback.
- Docker Compose for the API, Redis and local Prometheus.
- Terraform configuration for the AWS application topology described below.
- Prometheus scrape config and sample API availability/latency/cache alerts.
- A Power Automate webhook contract and setup blueprint for low-coverage Teams notifications.
- Existing-project comparison and implementation notes in this README and [`docs/EXISTING_PROJECTS.md`](docs/EXISTING_PROJECTS.md).

## Technology stack and responsibilities

| Technology | How it is used |
|---|---|
| **Angular** | Standalone web app, layout/band controls, activity spots, insight panels, API calls and responsive application shell. |
| **Three.js** | 3D house, PBR glTF furniture loaded with `GLTFLoader`, oak floor textures, warm lighting, orbit controls, draggable router, floor views, activity markers and the signal-colour surface. |
| **Nest.js** | Backend API, signal simulation, placement search, scenario storage endpoint, health/alert endpoints and metrics instrumentation. |
| **Redis** | 24-hour cache for repeat simulation/recommendation results and temporary saved scenarios. Local development can fall back to process memory. |
| **AWS** | Terraform describes S3 + CloudFront web hosting, ECS Fargate API, an ALB, ECR, ElastiCache Redis, Secrets Manager, CloudWatch logs and an Amazon Managed Prometheus workspace. |
| **Terraform** | Infrastructure as code for the network, service, storage, cache, secrets, monitoring and outputs. |
| **Power Automate** | Optional low-coverage webhook receiver; the included blueprint describes a Teams reminder flow. A real flow and private trigger URL still need configuration. |
| **Prometheus** | Scrapes Nest metrics locally and evaluates sample alerts. Terraform provisions an Amazon Managed Prometheus workspace as a production destination; a production collector/remote-write setup remains to be completed. |

Node.js, TypeScript, HTML/CSS and the packages required by Angular/Nest/Three.js are implementation tooling for the requested stack, not additional product frameworks.

## How the simulation works

The current model is deliberately simple and explainable. For a position, it starts with a reference signal, applies a distance loss based on `20 × log10(distance)`, then applies an approximate band offset, modeled transmit-power adjustment relative to 20 dBm, and simple losses for room boundaries and floor separation. The distance is three-dimensional in the sense that floor separation contributes to the distance estimate. Approximate wall penalties differ by room kind; a floor change has an additional loss. Activity priorities (1–5) weight the recommendation objective. The backend and browser use the same general assumptions so the visualization and API results remain aligned.

The visual colours are discrete bands, not a continuous RF field. Room verdict thresholds and the coverage score are estimates, with coverage counting rooms estimated at or above roughly **−67 dBm**. The Nest recommendation endpoint samples valid room positions on a grid and scores the result with greater weight on marked activities, alongside room coverage. It is a planning heuristic, not a guaranteed mathematical optimum for a real building.

The geometry uses room outlines as boundaries. There is **not** yet an independently editable wall editor with measured thickness/materials, diffraction/reflection solver, antenna pattern, channel interference, furniture attenuation calibration or measured RSSI calibration. Router position, band and transmit power are simulator inputs only; the app does **not** pair with, read from, or configure a physical router. Real hardware sync would require vendor-specific APIs or a measurement integration. See [Known limitations and work remaining](#known-limitations-and-work-remaining).

## Visual style and 3D model assets

The scene is a dark architectural cutaway: charcoal walls and background, dark oak-plank floors, warm local light pools, physically based materials, soft shadows, and muted green/clay interface accents with high-contrast signal colours. The house geometry and router remain Three.js scene objects so users can see the plan and signal. The furniture is no longer only generic cubes: the scene uses selected 1K glTF models with PBR textures, loaded locally through Three.js `GLTFLoader`. A shaped local proxy is shown if a model fails to load. The placement positions/scales are presentation defaults, not measured dimensions.

Models are selected from the CC0 **Poly Haven furniture collection**. Runtime files are bundled from the [GitHub distribution mirror](https://github.com/zuujis-cc0/polyhaven-models-furniture), whose README links to the original model pages on the [Poly Haven website](https://polyhaven.com/models). The project includes sofa, armchair, bed, coffee/dining tables, desk and chair models and the CC0 1.0 license. Full source/artist/model credits are recorded in [`apps/web/public/assets/models/polyhaven/ATTRIBUTION.md`](apps/web/public/assets/models/polyhaven/ATTRIBUTION.md). Assets are served from this app; they are not fetched from a third-party host at runtime. These are textured digital models, not photogrammetry scans or real-home measurements, and they do not affect the radio model.

## Architecture and data flow

1. Angular loads a sample layout and Three.js builds the 3D scene.
2. As the router position/power, activities/priorities or band change, Angular immediately redraws the local estimate and debounces a `POST /api/simulate` call to Nest.
3. When the user clicks **Find best spot**, Angular sends the layout, router settings, activity points/priorities and band to `POST /api/recommend`.
4. Nest searches candidate positions and returns a placement plus before/after coverage estimates. The browser moves the router to the recommendation and refreshes the 3D signal view.
5. The browser sends the recommended scenario to `POST /api/projects`; Nest gives it an ID and caches it for 24 hours. `GET /api/projects/:id` exists, but a user-facing scenario reload/share flow is not yet wired into the UI.
6. Nest caches repeated simulations/recommendations in Redis when available; otherwise it uses a local in-memory cache.
7. Low coverage can be posted to `POST /api/alerts/coverage`. If `POWER_AUTOMATE_WEBHOOK_URL` is configured, Nest forwards the alert to that Power Automate trigger.
8. Prometheus scrapes `/api/metrics`. The local configuration evaluates API availability, recommendation latency and Redis-configuration alerts.

The Angular dev server proxies relative `/api` requests to Nest. Browser code does not call `localhost` directly, so the preview and local development use the same relative API paths.

## Repository map

```text
apps/
  web/                         Angular + Three.js client
    src/app/app.component.*    Main experience, Three.js scene and UI
    src/app/home-layouts.ts    Sample apartment and duplex definitions
    public/assets/models/      Local CC0 PBR furniture models, textures and attribution
    proxy.conf.json            Local /api -> Nest proxy
  api/                         Nest.js application
    src/wifi.controller.ts     API routes
    src/wifi.service.ts        Signal estimates and recommendation search
    src/cache.service.ts       Redis + in-memory cache fallback
    src/metrics.service.ts     Prometheus metrics
    src/metrics.interceptor.ts HTTP request metrics
    test/                      API recommendation test
infra/terraform/               AWS infrastructure definitions
ops/prometheus/                Scrape config and alert rules
power-automate/                Low-coverage flow blueprint
 docs/EXISTING_PROJECTS.md     Comparative research on public projects
Dockerfile: apps/api/Dockerfile
Docker Compose: docker-compose.yml
```

## Run locally

### Requirements

- Node.js 22 or later and npm.
- Redis is optional for basic local development. Docker Compose is optional.

### Angular and Nest development servers

```bash
npm install
npm run dev
```

Open `http://localhost:4200`. The Angular dev server proxies `/api` to Nest on port `3000`. Without a Redis URL, Nest logs that it is using the in-memory cache.

### Build and tests

```bash
npm run build
npm test
```

### Optional Redis and Prometheus with Docker Compose

```bash
docker compose up --build
```

- API health: `http://localhost:3000/api/health`
- Prometheus: `http://localhost:9090`
- Metrics: `http://localhost:3000/api/metrics`

Docker Compose starts API, Redis and Prometheus; use `npm run dev:web` in a separate terminal for the Angular dev server.

### Environment variables

Set these for the API process or in an untracked local `.env` file:

```dotenv
PORT=3000
REDIS_URL=redis://localhost:6379
COVERAGE_ALERT_THRESHOLD=60
# Optional; treat this generated Power Automate URL as a secret.
POWER_AUTOMATE_WEBHOOK_URL=
```

Do not commit the Power Automate URL. The `.env.example` contains placeholders only.

## Nest API

All routes use the global `/api` prefix.

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/api/health` | Service health and cache mode. |
| `POST` | `/api/simulate` | Accepts `{ layoutId, rooms, router, activities, band }`; returns room/activity RSSI estimates, verdicts and estimated coverage. |
| `POST` | `/api/recommend` | Accepts the same model; returns recommended `x`, `z`, `floor`, score and before/after coverage estimate. |
| `POST` | `/api/projects` | Stores a scenario in the 24-hour cache and returns its ID. |
| `GET` | `/api/projects/:id` | Retrieves a cached scenario if it has not expired. |
| `POST` | `/api/alerts/coverage` | Checks estimated coverage and optionally forwards a low-coverage event to Power Automate. |
| `GET` | `/api/metrics` | Prometheus exposition format, including request/simulation/recommendation metrics and Node.js process metrics. |

The endpoints currently accept the expected model shape but do not yet have a full user/account system, request authentication or production-grade input validation/rate limiting.

## Redis and project data

`CacheService` uses Redis when `REDIS_URL` is configured and can connect; otherwise it falls back to an in-memory TTL map. Cached simulation/recommendation results and project scenarios expire after 24 hours. The memory fallback is convenient for development but is not durable or shared across API instances. AWS Terraform defines managed Redis for a deployed service.

There is no permanent relational/document database or account-level project library. The project save/read API is present; the Angular UI currently saves after a successful recommendation but does not expose a saved-project history or reload/share controls.

## Prometheus monitoring

`ops/prometheus/prometheus.yml` scrapes `api:3000/api/metrics` for the Docker Compose service. `ops/prometheus/alerts.yml` includes:

- `WifiApiDown` — scrape target unavailable.
- `WifiRecommendationsSlow` — p95 recommendation time above the example threshold.
- `WifiRedisFallback` — Redis is not configured.

Nest exports request count by method/route/status, simulation and recommendation counts, recommendation duration, Redis configuration status and default process/runtime metrics. Terraform creates an Amazon Managed Prometheus workspace, but the deployed ECS topology does not yet include a configured collector or remote-write agent. Complete that wiring, credentials and dashboard/alert routing before relying on AMP in production.

## Power Automate integration

`power-automate/coverage-alert-flow.json` is a **setup blueprint and payload contract**, not a pre-imported Power Automate solution. To activate it:

1. Create an automated cloud flow with the **When an HTTP request is received** trigger.
2. Use the JSON schema in the blueprint and save the flow to generate its private HTTPS trigger URL.
3. Add a condition for coverage below the threshold or one or more low-signal rooms.
4. Add a Microsoft Teams post action and connect the intended Teams account/channel.
5. Set `POWER_AUTOMATE_WEBHOOK_URL` in the API environment or a secret manager. Never put the real trigger URL in source control.
6. Test with a sample `POST /api/alerts/coverage` payload and confirm the flow run and Teams message.

In a real deployment, add authentication/rate limiting around public alert endpoints and consider notification cooldowns/deduplication.

## Vercel deployment

The repository can deploy as one Vercel project: Angular is built as the static site under `apps/web/dist/wifi-home/browser`, and [`api/[...path].ts`](api/[...path].ts) hosts Nest.js through an Express adapter for `/api/*`. The handler bootstraps Nest once per warm function instance. The API function and Angular client are built from the same repository and use same-origin `/api` requests.

Vercel project settings: repository root directory, **Angular** framework, `npm ci` install command, `npm run build` build command, and `apps/web/dist/wifi-home/browser` output directory. `vercel.json` declares those build settings and the serverless function duration. Deploy the desired Git branch to create a Preview deployment; production should normally come from `main` after the changes are merged.

Set `REDIS_URL` in Vercel project environment variables if scenario/cache state must be shared across serverless instances. Without it, the in-memory cache is best-effort and may reset between cold starts. `POWER_AUTOMATE_WEBHOOK_URL` remains optional. No database or secret values are included in source.

## AWS and Terraform

Terraform files are in `infra/terraform`. The starter topology defines:

- VPC, public/private subnets, internet gateway, route table and security groups.
- Public Application Load Balancer and Nest API target group/listener.
- ECS Fargate cluster/service and API task definition, ECR repository, execution role and CloudWatch log group.
- Private S3 bucket served through CloudFront Origin Access Control; CloudFront sends `/api/*` to the ALB.
- Multi-AZ ElastiCache Redis with encryption, auth token and Secrets Manager URL.
- Amazon Managed Prometheus workspace and output values for the web URL, API image repository, bucket and workspace/remote-write endpoint.
- Optional storage of the Power Automate trigger URL in Secrets Manager for ECS injection.

Terraform **has not been applied** to AWS. Applying creates billable resources. Check AWS region, quotas, cost and security before apply. The API image must exist in ECR before the service can run; a typical flow is:

1. Copy `infra/terraform/terraform.tfvars.example` to a private `terraform.tfvars` and set an API image URI.
2. Initialize Terraform and bootstrap the ECR repository (for example, a carefully reviewed targeted apply for `aws_ecr_repository.api`).
3. Build and push the API image to that ECR repository.
4. Run a full `terraform plan`, review every resource, then `terraform apply`.
5. Build Angular with `npm run build --workspace apps/web`, sync `apps/web/dist/wifi-home/browser/` to the Terraform `web_bucket` output, then invalidate CloudFront.
6. Configure a Prometheus/ADOT collector with AWS SigV4 remote write to the AMP output endpoint and grant only the needed `aps:RemoteWrite` permissions.

The Terraform configuration is a deployable starting point, not a production security review. Before public production traffic, finish private ECS egress/VPC endpoints, TLS from CloudFront to origin, origin access restrictions, WAF, auth, autoscaling, alarm routing, backup/retention, secret rotation and encrypted remote Terraform state. Terraform state can contain sensitive values; restrict and encrypt it. Do not commit populated `.tfvars` files.

## Existing-project research

These public projects were reviewed as design references; their code is not a dependency of this app.

| Project | Useful solution | Gap relative to this project |
|---|---|---|
| [roscore/wifi-sim](https://github.com/roscore/wifi-sim) | Closest theme: browser Wi-Fi simulator with a 3D home and per-room usability verdicts. Useful example of explaining coverage in terms of activities rather than only dBm. | Uses Rust/WebAssembly and browser-side computation, not the requested Angular/Nest/Redis/AWS architecture. |
| [itsfuad/wifi-planner](https://github.com/itsfuad/wifi-planner) | Practical floor-plan editing, walls/doors/furniture, material attenuation, heatmaps and mesh/backhaul analysis. | Its documented model is currently 2D and it is not the requested 3D multi-floor stack. |
| [PHATSAKORN-BORIBAL/Signalwalk](https://github.com/PHATSAKORN-BORIBAL/Signalwalk) | Measurement-first workflow, survey/calibration, dead-zone reporting and uncertainty-aware recommendations. | Focuses on measurement and floor-plan heatmaps rather than this project's 3D home experience and requested cloud stack. |
| [beambomb/WiFi-Simulator](https://github.com/beambomb/WiFi-Simulator) | Engineering-oriented 3D/full-stack direction with configurable obstacles, emitters and telemetry. | Uses Python/FastAPI and documents idealized modelling assumptions; it does not use the requested stack. |

More implementation-specific comparison notes are in [`docs/EXISTING_PROJECTS.md`](docs/EXISTING_PROJECTS.md). The main lessons adopted are room-level verdicts, explaining wall/floor losses, and clearly separating simulation from actual measurement.

## Known limitations and work remaining

### Product and simulation

- The new PBR furniture improves the interior, but walls/doors/windows/kitchen fittings are still simplified cutaway Three.js geometry. Add architectural detailing and visual quality checks across all preset layouts.
- Replace preset-only floorplans with an editable floor-plan builder/import flow, accurate dimensions and calibrated scale.
- Add explicit wall segments with material/thickness/door/window selection; currently room boundaries and rough room-kind losses stand in for walls.
- Improve the propagation model: measured material losses, antenna patterns, diffraction/reflection/multipath, furniture, client height, interference and channel overlap.
- Add real-measurement capture/import, calibration, uncertainty/confidence display and a clear way to compare measured and predicted signal.
- Add outlet constraints, multiple-router/mesh placement, channel guidance and user-adjustable activity importance to the optimizer.
- Add saved-scenario list, reload/share/export, and persistence beyond the 24-hour cache.
- Review prediction copy and privacy messaging. In local mode the API is local; in a cloud deployment, layout/router/activity data is sent to the configured Nest API and cached. The current interface should not imply that no data leaves the device in every deployment mode.
- Validate touch/browser performance and accessibility across real mobile devices.

### Services and operations

- Add API DTO validation, bounds, authentication, authorization, rate limits, webhook protection and notification deduplication/cooldowns.
- Add integration/e2e and Angular interaction tests, plus load/performance tests for recommendation search and the Three.js scene.
- Configure and verify a production Prometheus/ADOT remote-write collector, AMP dashboards, alert delivery and service-level objectives.
- Create and connect the actual Power Automate flow; the blueprint alone does not send messages.
- Deploy and security-review AWS infrastructure; test health checks, CloudFront routing, Redis TLS/auth, scaling, backups, TLS/WAF and rollback.
- Add CI for lint, tests, production build, image scan/publish and Terraform plan review.

## Verification

The implementation was checked with:

```bash
npm run build
npm test
npm audit --omit=dev --audit-level=high
```

The Angular and Nest production builds completed, the Nest recommendation unit test passed, and the production dependency audit reported zero vulnerabilities at the time checked. Terraform HCL files were parsed, but no real AWS plan/apply was performed. The full development-tool dependency tree may still report transitive audit notices; those are separate from the production dependency audit.
