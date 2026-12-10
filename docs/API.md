# API reference

Base URL `/api`. JSON in, JSON out. Swagger: `GET /api/docs`.

## Health & ops

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | `{ status, uptimeSeconds, version, redis }` |
| GET | `/health/ready` | 200 when Redis or the in-memory fallback is usable |
| GET | `/status` | version, region, environment, redis mode, uptime |
| GET | `/metrics` | Prometheus text exposition |
| GET | `/ops/summary` | counters for the Ops panel |

## Projects

```
POST   /projects                { project }
GET    /projects                [{ id, name, floors, apCount, areaM2, updatedAt }]
GET    /projects/:id
PUT    /projects/:id
DELETE /projects/:id
POST   /projects/:id/share      → { token, url, expiresAt }
GET    /share/:token
```

Plans are stored in Redis (`sf:plan:<id>`) with a share token index (`sf:share:<token>`), both with
TTL. With no Redis the API keeps them in memory and reports `redis: "memory"`.

## Coverage

### `POST /coverage/field`

```jsonc
{
  "project": { /* full plan */ },
  "floorIndex": 0,
  "band": "5",          // "2.4" | "5" | "6"
  "cell": 0.25          // optional, metres
}
```

Response is compact because it can be large:

```jsonc
{
  "floorId": "f1",
  "x0": 0, "y0": 0, "cols": 88, "rows": 72, "cell": 0.25,
  "band": "5",
  "best": "<base64 int16, dBm × 10>",
  "serving": "<base64 uint8, AP index + 1, 0 = none>",
  "second": "<base64 int16>",
  "count": "<base64 uint8>",
  "interior": "<base64 uint8, 1 = inside a room>",
  "apIds": ["ap-1", "ap-2"],
  "stats": { "coveragePct": 97.7, "area": 113.4, "byQuality": { "excellent": 41, ... }, "rooms": [...] },
  "cached": false,
  "elapsedMs": 42
}
```

Cache key: `sha1(project + floor + band + cell)`, TTL from `REDIS_TTL_SECONDS` (default 1 h).

### `POST /coverage/optimize`

```jsonc
{ "project": {...}, "floorIndex": 0, "band": "5", "mode": "add-one", "goalPct": 95 }
```

`mode`: `best-spot` · `move-all` · `add-one` · `how-many`. Returns
`{ mode, beforePct, afterPct, moves[], added[], candidates, notes, elapsedMs }`.

### `POST /coverage/channels`

Returns a per-AP channel assignment, conflict list and DFS notes for the requested band.

### `POST /coverage/calibrate`

Body `{ project, band? }`, returns `{ before, after, bands[], summary, warnings[] }`.

### `POST /coverage/audit`

Body `{ project, goalPct }`, returns per-floor coverage, score, pass flag, issues and a headline
string suitable for Teams.

## Alerts

```
GET  /alerts/config   { configured, enabled }
POST /alerts/test     → { delivered, reason }
```

Payload sent to Power Automate:

```jsonc
{
  "type": "message",
  "text": "headline",
  "attachments": [{ "contentType": "application/vnd.microsoft.card.adaptive", "content": { ... } }],
  "signalforge": { "event": "audit.failed", "title": "...", "message": "...", "facts": [], "sentAt": "..." }
}
```

## Audits

```
POST /audits/run     { project?, notify? }  → audit (+ delivery result)
GET  /audits/:id
POST /audits/sweep   { notify? }            → audits for every saved plan
```

## Errors

```json
{ "statusCode": 400, "message": ["band must be one of 2.4, 5, 6"], "error": "Bad Request" }
```

Validation errors are 400, missing plans 404, rate limiting 429 with `Retry-After`. Optional API key
auth (`x-api-key`) applies to writes when `API_KEY` is set.
