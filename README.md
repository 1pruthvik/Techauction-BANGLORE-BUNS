# SignalForge

**A local-first, 3D Wi-Fi coverage studio.** Draw a floor plan to scale, place access points, and see
predicted coverage at 2.4, 5 and 6 GHz — in a precise 2D plan and an interactive 3D cutaway. Then
let the optimizer close the gaps, grade the model against real measurements, and keep the whole team
honest with audits that land in Teams.

Built with **Angular 20 · Three.js · NestJS 11 · Redis · AWS · Terraform · Power Automate · Prometheus**.

```
┌──────────────────────────── browser ────────────────────────────┐
│  Angular 20 SPA (standalone components + signals)               │
│  ├─ 2D canvas: walls, openings, heat raster, survey pins        │
│  ├─ Three.js: floors, glTF furniture, AP devices, coverage mesh │
│  └─ Web Worker: the exact same propagation engine as the API    │
└───────────────┬─────────────────────────────────────────────────┘
                │  /api  (proxied by nginx / CloudFront)
┌───────────────▼─────────────────────────────────────────────────┐
│  NestJS 11                                                      │
│  ├─ coverage · optimize · channels · calibrate · audit          │
│  ├─ projects + share links         (Redis, TTL, LRU)            │
│  ├─ /api/metrics                   (prom-client)                │
│  └─ Power Automate → Teams Adaptive Cards                       │
└───────────────┬───────────────────────────────┬─────────────────┘
        ElastiCache Redis                 Prometheus + Grafana
```

## Why it exists

Two excellent open-source planners — [SignalPlan](https://github.com/NC4321/SignalPlan) and
[WiFi-Heatmap-Architect](https://github.com/Zizlik/WiFi-Heatmap-Architect) — show what a serious
browser-based Wi-Fi planner should do: scaled plans, material-aware walls, per-band heatmaps,
survey calibration, multi-floor buildings. SignalForge rebuilds that capability on a production
stack: a shared TypeScript engine, a real API, cache, infrastructure as code, metrics, and
notification plumbing.

The model is deliberately transparent: log-distance path loss with per-material attenuation at
three band midpoints (ITU-R P.2040 ballpark figures), floor slabs at three incidence angles, and a
calibration pass that can bend fade rate and wall loss — but never beyond published limits.

## What you can do

| | |
| --- | --- |
| **Draw** | Rectangles, polygon rooms, wall runs, doors, windows and open arches. Seven wall materials, three slab types, storey height, floor duplication. |
| **Place** | APs with mount height, per-radio band, channel, width, EIRP and lock to protect confirmed installs. |
| **See** | Signal, auto band steering, speed, roaming, overlap, SINR interference and change-versus-baseline views. The −67 dBm edge, every quality contour and each AP's real range envelope are drawn through the solver raster — they bend around walls instead of pretending radio travels in circles. A furnished 3D cutaway extrudes the same field into a signal terrain. |
| **Fix** | Best spot · move all · add one · how many. Candidate scoring on a coarse grid, then a fine refinement around the winner. |
| **Verify** | Survey pins with measured dBm, predicted-versus-measured error, CSV/JSON import, least-squares calibration per band. |
| **Ship** | Channel planner with DFS awareness, audits per floor, share links, PNG/JSON export, autosave, undo/redo, keyboard-first UI, guided tour. |
| **Operate** | `/api/metrics`, Grafana dashboard, eight alert rules, Terraform for VPC/ECS/Redis/S3/CloudFront, Power Automate delivery to Teams. |

## Reading the coverage

The plan is a measurement, not a poster:

- **Range envelopes** — for every AP, the exact set of cells that clear the target, outlined at
  its cell boundary. Doorways leak, brick blocks, and the shape is never a circle.
- **Quality contours** — iso-lines at every legend threshold, traced with marching squares over
  the same raster the API returns.
- **Coverage surface** — in 3D the field is extruded to a low terrain, coloured by quality, with the
  target edge drawn on top. Real shadows from walls and furniture land on the plan beneath it.
- **Furnished floors** — 22 CC0 glTF models are normalised to real dimensions and placed by rule
  (backs to walls, door swings kept clear, nothing overlapping). Decoration only: furniture never
  changes the radio solve.

Toggle `Range`, `Contours` and `Furniture` in the legend, or the same layers in the 3D toolbar.

## The interface

A single shell adapts from a wall display to a 360 px phone without hiding a feature:

| Width | Layout |
| --- | --- |
| ≥ 1121 px | Tool rail · map · docked inspector. Everything visible at once. |
| 861–1120 px | The inspector becomes a drawer over the map with a scrim; the rail stays. |
| ≤ 860 px | Map on top, a horizontally scrollable tool rail, then a bottom sheet. Drag or tap the handle to collapse it to the tab strip. |
| Landscape phones | Rail returns to the left edge, the sheet becomes a side drawer. |

The HUD strip (floors + views) scrolls sideways instead of wrapping over the map, the status bar
cycles 2.4/5/6 GHz on touch, and every control is sized for a thumb (38–40 px targets, 16 px inputs so
iOS never auto-zooms). Pinch-to-zoom keeps its focal point and also pans; `env(safe-area-inset-*)`
keeps the chrome out of notches and home indicators. Dialogs dock to the bottom edge on small
screens, toasts sit above the sheet, and `prefers-reduced-motion` disables every transition.

## Quick start

```bash
git clone <this repo> && cd Techauction-BANGLORE-BUNS
npm install
npm run build -w @signalforge/engine      # the SPA and API compile against it

# terminal 1 — API on :3000 (in-memory fallback if Redis is absent)
npm run dev:api

# terminal 2 — studio on :4200, proxying /api
npm run dev:web
```

Open <http://localhost:4200>. Without an API the editor still works end to end: the worker solves
fields locally and the plan autosaves to `localStorage`.

With Redis, Prometheus and Grafana:

```bash
docker compose up --build
# studio   http://localhost:8080
# api      http://localhost:3000/api/docs
# grafana  http://localhost:3001  (admin / signalforge)
```

## Repository layout

```
apps/
  api/            NestJS 11 — coverage, projects, audits, alerts, metrics
  web/            Angular 20 + Three.js studio
packages/
  engine/         Shared TypeScript propagation engine (no DOM, no Node)
    src/field.ts        grid solve, multi-floor slabs, interiors
    src/optimize.ts     candidate search + greedy AP count
    src/channels.ts     2.4/5/6 GHz plans, DFS, conflict detection
    src/calibration.ts  least-squares fit with clamped parameters
    src/audit.ts        per-floor grades + issues + headline
infra/terraform/  VPC, ECS Fargate, ElastiCache, S3 + CloudFront, alarms
ops/
  prometheus/     scrape config + alert rules
  grafana/        provisioned datasource and dashboard
  power-automate/ importable flow, sample payload, setup guide
docs/             architecture, model, API reference
```

## The propagation model

```
P_rx(dBm) = EIRP − [ PL(d₀) + 10·n·log₁₀(d/d₀) + Σ L_wall + Σ L_slab ]
```

* `d₀ = 1 m`, `PL(d₀)` is free-space loss at the band midpoint (2.437 / 5.523 / 6.525 GHz).
* `n` starts at 2.0 and is calibrated per deployment.
* Walls attenuate per material and frequency; slabs attenuate by incidence angle.
* Receiver height is 1.1 m; distance is 3D from the AP mount height.
* Rooms are solved on a 0.25 m grid clipped to the interior polygon; coverage percentage counts
  only interior cells above the target.

Full tables, defaults and tuning notes: [`docs/MODEL.md`](docs/MODEL.md).

## API surface

```
GET    /api/health                  liveness + redis mode
GET    /api/health/ready            readiness for the ALB
GET    /api/status                  version, region, uptime
GET    /api/metrics                 Prometheus exposition
GET    /api/ops/summary             counters for the Ops panel

GET    /api/projects                saved plans
POST   /api/projects                create / upsert
GET    /api/projects/:id            load
PUT    /api/projects/:id            save
DELETE /api/projects/:id            delete
POST   /api/projects/:id/share      mint a read-only token
GET    /api/share/:token            resolve a shared plan

POST   /api/coverage/field          solve a floor (base64 int16 grids)
POST   /api/coverage/optimize       best spot / move all / add one / how many
POST   /api/coverage/channels       plan and conflict-check channels
POST   /api/coverage/calibrate      fit against survey readings
POST   /api/coverage/audit          per-floor grade
GET    /api/coverage/sample         a furnished demo duplex

GET    /api/alerts/config           whether the webhook is live
POST   /api/alerts/test             send a test Adaptive Card
POST   /api/audits/run              audit (+ optional notify)
GET    /api/audits/:id              audit by id
POST   /api/audits/sweep            audit every saved plan
```

Swagger lives at `/api/docs`. Request/response examples: [`docs/API.md`](docs/API.md).

## Observability

The API exports `signalforge_*` counters and histograms: request totals and latency, coverage runs
and grid cells, optimizer runs, cache hits/misses, Power Automate outcomes, audits, project count,
Redis availability and engine info. `ops/prometheus/alerts.yml` ships eight rules — API down, error
rate, p95 latency, slow field solves, cache hit rate, Redis loss, webhook failures and optimizer
slowdowns. The Grafana dashboard is provisioned automatically.

## Infrastructure

```bash
cd infra/terraform
cp terraform.tfvars.example terraform.tfvars   # set redis_auth_token at minimum
terraform init
terraform plan -out plan.bin
terraform apply plan.bin
```

Creates a two-AZ VPC, Fargate service behind an ALB, multi-AZ ElastiCache with TLS + AUTH, a private
S3 bucket served by CloudFront (with `/api/*` reverse-proxied to the ALB), ECR, CloudWatch alarms and
an SNS topic. Deployment runbook: [`docs/DEPLOY.md`](docs/DEPLOY.md).

## Teams alerts

`POST /api/audits/run` with `notify=true` sends an Adaptive Card through Power Automate. Import
`ops/power-automate/flow-definition.json`, point the trigger at a Teams channel, and hand the URL to
the API. Three retries with backoff, an 8 s timeout, and counters that Prometheus can alert on.

## Quality gates

```bash
npm run build -w @signalforge/engine   # engine
npm test  -w @signalforge/engine       # 16 physics/model/range tests
npm run build -w @signalforge/api
npm test  -w @signalforge/api          # 12 API integration tests
npm run build -w @signalforge/web
npm run typecheck                      # engine + API + studio
```

CI runs all of the above, builds both container images, and validates Terraform formatting and
schema.

## Attribution

The interaction vocabulary of this studio — plan drawing, material walls, survey calibration,
multi-floor heatmaps, channel planning, optimizer modes — is directly inspired by
**SignalPlan** (MIT, © NC4321) and **WiFi-Heatmap-Architect** (MIT, © Zizlik). No source code is
copied; the engine, UI and infrastructure are original implementations. See [`NOTICE`](NOTICE).

MIT licensed — see [`LICENSE`](LICENSE).
