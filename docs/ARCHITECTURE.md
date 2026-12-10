# Architecture

## Shape

```
Angular SPA ──┬─ Web Worker ── @signalforge/engine (field solve)
              └─ /api ──────── NestJS ── @signalforge/engine (same functions)
                                   │
                                   ├── Redis: plans, share tokens, field cache
                                   ├── prom-client → /api/metrics
                                   └── Power Automate → Teams
```

The engine is a pure TypeScript package: no DOM, no Node APIs, no globals. The browser imports the
source through a `tsconfig` path so the dev server never needs a rebuild; the API compiles the ESM
build. One implementation means a plan cannot look different in the editor and in an audit.

## Why the field is computed twice

The editor must stay interactive at 60 fps while a full solve is ~40 ms for a 6 000-cell floor and
can be 10× that for a large building. Two compute paths:

1. **Worker, debounced 80 ms** after any change that affects physics. Produces the raster the canvas
   and Three.js paint. This is the source of truth for the UI.
2. **API**, used for anything that must be shared or verified: audits, channel planning, server-side
   optimize, and the Redis cache. The client only calls it when online and when the user asks for a
   cloud operation.

Both call `computeField`, so results are deterministic. A sequence counter drops stale worker
replies.

## Angular structure

* **Signals everywhere** — `ProjectStore` is a single injectable with `signal`, `computed` and
  `effect`. Panels are standalone, OnPush, and read the store directly.
* **Two renderers** — the 2D canvas draws with a camera (`cx, cy, zoom`) in world metres; Three.js
  builds one group per floor and paints the raster into a `CanvasTexture`. The 3D view is a cutaway:
  current floor opaque, others ghosted, with an explode slider.
* **Undo/redo** — immutable project snapshots; drag operations push a single history entry.
* **Autosave** — debounced to `localStorage`, then to the API when online. Share URLs (`?s=`) load
  read-only copies.
* **No CSS framework** — a token-based design system with dark/light themes and four layouts:
  rail + docked inspector on desktop, a drawer with a scrim on tablets, a bottom sheet with a
  draggable handle on phones, and a left rail with a side drawer in phone landscape. Touch targets,
  input font sizes (16 px to defeat iOS zoom), safe-area insets and reduced motion are all handled
  in `styles.css`, so the components stay layout-agnostic.

## Request lifecycle (cloud coverage)

```
POST /coverage/field
  └─ hash(project, floor, band, cell)
      ├─ hit  → base64 rasters + stats  (cached: true)
      └─ miss → computeField → encode → Redis SETEX → response
```

Rasters are `int16` dBm×10, `uint8` serving index, `uint8` overlap count and `uint8` interior mask,
base64-encoded. JSON numbers would triple the payload and lose the browser's typed-array fast path.

## Failure modes

| Failure | Behaviour |
| --- | --- |
| Redis unreachable | API logs once, falls back to an in-memory map, `redis_up = 0`, Prometheus warns |
| API unreachable | SPA silently runs local-only, save pill reads *local only*, all editing still works |
| Power Automate down | Three retries, `result="failed"` counter, audit still returns |
| Worker crash | Compute service respawns it on the next request |
| WebGL unavailable | 2D mode remains, 3D tab shows a message |
| Huge floor plan | Grid is capped; optimize samples a coarse candidate lattice |

## Data model

```ts
Project { id, name, settings, floors[] }
Floor   { id, name, storeyHeight, slab, rooms[], walls[], aps[], survey[], stairs[] }
Room    { id, name, points: Vec2[], kind }
Wall    { id, a, b, thickness, material, openings[] }
AP      { id, name, x, y, mountHeight, locked, radios[] }
Radio   { band, channel, width, eirp, enabled }
Survey  { id, name, x, y, dbm, band, note, at }
Settings{ targetDbm, internetMbps, dfs, region, calibration, … }
```

Wall openings are relative positions along `a→b`, so moving a wall carries its doors with it.
Survey points belong to a floor; calibration is global and per band.

## Range geometry and the furnished scene

The 3D view is not a decorative render of the plan: each layer is generated from the same
`Field` the API returns.

- **Coverage mesh** — one vertex per raster sample, height normalised from the target band
  (`target − 30 … target + 16 dBm`), colour from `QUALITY_BANDS`. Vertex sharing between
  cells keeps it smooth; the current floor doubles as a shadow receiver for walls and
  furniture.
- **Iso-lines** — marching squares in `packages/engine/src/range.ts`, cached per `Field`.
  The line at a threshold is *not* the same thing as the qualifying area: when the strong
  region touches a wall, the line bounds the weak pockets. Fills therefore use
  `rangeOutline`/`coverageOutline`, which march a binary qualifying mask instead of the raw
  raster. This is why the −67 dBm envelope always looks like the room, not like a donut.
- **Range envelopes** — per-AP qualifying outlines, extruded into a 0.5 m ribbon in the AP
  colour. Selected APs are emphasised; others stay as a hint.
- **Furniture** — 22 CC0 glTF models (`apps/web/public/models`, 400 kB total) are normalised
  to real dimensions on load, cloned per instance, and placed by rule in `core/furnish.ts`
  (wall backing, door-swing clearance, polygon containment, no overlaps). Decoration only:
  the RF solve never reads the furniture.

**Why no runtime download of models:** a coverage tool must work offline and behind a
locked-down proxy. The whole library is vendored, versioned in git, and less than the size
of a single hero image.
