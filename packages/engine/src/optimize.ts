import { BANDS } from './bands.js';
import { floorBounds, prepare, computeField, apSignalAt, type Prepared, type PreparedAp } from './field.js';
import { pointInPolygon, pointSegDistance } from './geometry.js';
import { EMPTY, type AccessPoint, type Band, type Project, type Vec2 } from './types.js';

export type OptimizeMode = 'best-spot' | 'move-all' | 'add-one' | 'how-many';

export interface OptimizeRequest {
  floorIndex: number;
  band: Band;
  mode: OptimizeMode;
  /** Coverage goal for `how-many`, percent. */
  goalPct?: number;
  /** Restrict the search to this AP (best-spot). */
  targetApId?: string;
  maxAdd?: number;
}

export interface OptimizeMove {
  apId: string;
  name: string;
  from: Vec2;
  to: Vec2;
  gainPct: number;
}

export interface OptimizeResult {
  mode: OptimizeMode;
  band: Band;
  floorIndex: number;
  beforePct: number;
  afterPct: number;
  goalPct: number;
  moves: OptimizeMove[];
  added: AccessPoint[];
  candidates: number;
  elapsedMs: number;
  notes: string;
  /** Per-floor coverage after the change (statistics only). */
  after: { floorId: string; coveragePct: number }[];
}

interface Raster {
  cell: number;
  x0: number;
  y0: number;
  cols: number;
  rows: number;
  interior: Uint8Array;
  cellCount: number;
}

function buildRaster(prepared: Prepared, floorIndex: number, cell: number): Raster {
  const b = floorBounds(prepared, floorIndex, 0.4);
  const cols = Math.max(1, Math.ceil((b.maxX - b.minX) / cell));
  const rows = Math.max(1, Math.ceil((b.maxY - b.minY) / cell));
  const interior = new Uint8Array(cols * rows);
  const floor = prepared.project.floors[floorIndex];
  let cellCount = 0;
  for (let r = 0; r < rows; r++) {
    const y = b.minY + (r + 0.5) * cell;
    for (let c = 0; c < cols; c++) {
      const x = b.minX + (c + 0.5) * cell;
      const i = r * cols + c;
      const inside = floor.rooms.length ? floor.rooms.some((room) => pointInPolygon({ x, y }, room.points)) : true;
      if (inside && !floor.stairwells.some((s) => pointInPolygon({ x, y }, s.points))) {
        interior[i] = 1;
        cellCount++;
      }
    }
  }
  return { cell, x0: b.minX, y0: b.minY, cols, rows, interior, cellCount };
}

function wallSegments(prepared: Prepared, floorIndex: number): { a: Vec2; b: Vec2 }[] {
  const seen = new Set<string>();
  const out: { a: Vec2; b: Vec2 }[] = [];
  for (const s of prepared.floors[floorIndex].segs['5']) {
    const key = `${s.ax.toFixed(2)},${s.ay.toFixed(2)},${s.bx.toFixed(2)},${s.by.toFixed(2)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ a: { x: s.ax, y: s.ay }, b: { x: s.bx, y: s.by } });
  }
  return out;
}

function candidates(prepared: Prepared, floorIndex: number, raster: Raster, walls: { a: Vec2; b: Vec2 }[]): Vec2[] {
  const out: Vec2[] = [];
  const floor = prepared.project.floors[floorIndex];
  const clearance = 0.32;
  const wanted = 420;
  let step = Math.max(0.5, raster.cell * 2);
  for (let attempt = 0; attempt < 6; attempt++) {
    out.length = 0;
    for (let y = raster.y0 + step / 2; y < raster.y0 + raster.rows * raster.cell; y += step) {
      for (let x = raster.x0 + step / 2; x < raster.x0 + raster.cols * raster.cell; x += step) {
        const p = { x, y };
        if (!floor.rooms.some((room) => pointInPolygon(p, room.points))) continue;
        if (floor.stairwells.some((s) => pointInPolygon(p, s.points))) continue;
        if (walls.some((w) => pointSegDistance(p, w.a, w.b) < clearance)) continue;
        out.push(p);
      }
    }
    if (out.length >= wanted || attempt === 5) break;
    step *= 0.85;
  }
  return out;
}

function computeExistingBest(
  prepared: Prepared,
  floorIndex: number,
  band: Band,
  raster: Raster,
  aps: AccessPoint[],
): Float32Array {
  const best = new Float32Array(raster.cols * raster.rows).fill(EMPTY);
  const preparedAps = prepared.aps.filter((a) => aps.some((x) => x.id === a.ap.id));
  for (let r = 0; r < raster.rows; r++) {
    const y = raster.y0 + (r + 0.5) * raster.cell;
    for (let c = 0; c < raster.cols; c++) {
      const i = r * raster.cols + c;
      if (!raster.interior[i]) continue;
      const x = raster.x0 + (c + 0.5) * raster.cell;
      let top = EMPTY;
      for (const ap of preparedAps) top = Math.max(top, apSignalAt(prepared, ap, floorIndex, x, y, band));
      best[i] = top;
    }
  }
  return best;
}

interface CandidateScore {
  point: Vec2;
  pct: number;
  sum: number;
}

function scorePoint(
  prepared: Prepared,
  floorIndex: number,
  band: Band,
  raster: Raster,
  existing: Float32Array | null,
  point: Vec2,
  target: number,
  probe: AccessPoint,
): CandidateScore {
  const floor = prepared.project.floors[floorIndex];
  const apFloor = prepared.project.floors.find((f) => f.id === probe.floorId);
  if (!floor || !apFloor) return { point, pct: 0, sum: 0 };
  const fake = {
    ap: probe,
    floorIndex,
    floor: apFloor,
    x: point.x,
    y: point.y,
    height: probe.height,
    txPower: { [band]: probe.radios.find((r) => r.band === band)?.txPower ?? BANDS[band].defaultEirp } as Partial<Record<Band, number>>,
    channel: {} as Partial<Record<Band, number | null>>,
    width: {} as PreparedAp['width'],
  };
  let covered = 0;
  let sum = 0;
  let total = 0;
  for (let r = 0; r < raster.rows; r++) {
    const y = raster.y0 + (r + 0.5) * raster.cell;
    for (let c = 0; c < raster.cols; c++) {
      const i = r * raster.cols + c;
      if (!raster.interior[i]) continue;
      total++;
      const x = raster.x0 + (c + 0.5) * raster.cell;
      const sig = apSignalAt(prepared, fake as never, floorIndex, x, y, band);
      const v = existing ? Math.max(existing[i], sig) : sig;
      if (v >= target) covered++;
      if (v > EMPTY + 1) sum += v;
    }
  }
  return { point, pct: total ? (covered / total) * 100 : 0, sum };
}

function scanBest(
  prepared: Prepared,
  floorIndex: number,
  band: Band,
  raster: Raster,
  existing: Float32Array | null,
  points: Vec2[],
  target: number,
  probe: AccessPoint,
): CandidateScore {
  let best: CandidateScore = { point: points[0] ?? { x: 0, y: 0 }, pct: -1, sum: -Infinity };
  for (const p of points) {
    const s = scorePoint(prepared, floorIndex, band, raster, existing, p, target, probe);
    if (s.pct > best.pct + 1e-9 || (Math.abs(s.pct - best.pct) < 1e-9 && s.sum > best.sum)) best = s;
  }
  return best;
}

function candidateId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

export function optimize(project: Project, req: OptimizeRequest): OptimizeResult {
  const started = Date.now();
  const band = req.band;
  const floorIndex = req.floorIndex;
  const floor = project.floors[floorIndex];
  if (!floor) throw new Error('Unknown floor');
  const prepared = prepare(project);
  const raster = buildRaster(prepared, floorIndex, Math.max(0.4, project.cellSize * 2));
  const walls = wallSegments(prepared, floorIndex);
  const points = candidates(prepared, floorIndex, raster, walls);
  const target = project.settings.targetDbm;
  const beforeField = computeField(project, floorIndex, band);
  const goalPct = req.goalPct ?? 95;

  const cloneProject = structuredCloneProject(project);
  const moves: OptimizeMove[] = [];
  const added: AccessPoint[] = [];
  let candidatesScanned = points.length;

  const runSingle = (
    current: Project,
    ap: AccessPoint,
    lockedIds: Set<string>,
  ): CandidateScore | null => {
    const livePrepared = prepare(current);
    const apFloor = current.floors.find((f) => f.id === ap.floorId)!;
    const others = current.floors.flatMap((f) => f.aps).filter((a) => !lockedIds.has(a.id) && a.id !== ap.id);
    const existing = computeExistingBest(livePrepared, floorIndex, band, raster, others);
    const probe: AccessPoint = { ...ap, x: 0, y: 0, floorId: apFloor.id };
    const coarse = scanBest(livePrepared, floorIndex, band, raster, existing, points, target, probe);
    // Local refinement at a third of the step.
    const step = Math.max(0.12, raster.cell / 3);
    const around: Vec2[] = [];
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const p = { x: coarse.point.x + dx * step, y: coarse.point.y + dy * step };
        if (floor.rooms.some((room) => pointInPolygon(p, room.points)) && !walls.some((w) => pointSegDistance(p, w.a, w.b) < 0.2)) {
          around.push(p);
        }
      }
    }
    candidatesScanned += around.length;
    return scanBest(livePrepared, floorIndex, band, raster, existing, around.length ? around : [coarse.point], target, probe);
  };

  const findAp = (p: Project, id: string) => p.floors.flatMap((f) => f.aps).find((a) => a.id === id);

  if (req.mode === 'best-spot' || req.mode === 'move-all') {
    const movable = floor.aps.filter((a) => !a.locked && (req.mode === 'move-all' || !req.targetApId || a.id === req.targetApId));
    const locked = new Set(floor.aps.filter((a) => a.locked || !movable.includes(a)).map((a) => a.id));
    for (const ap of movable) {
      const s = runSingle(cloneProject, ap, locked);
      if (!s) continue;
      const real = findAp(cloneProject, ap.id)!;
      const from = { x: real.x, y: real.y };
      real.x = s.point.x;
      real.y = s.point.y;
      moves.push({ apId: ap.id, name: ap.name, from, to: { x: s.point.x, y: s.point.y }, gainPct: 0 });
      locked.add(ap.id);
    }
  }

  if (req.mode === 'add-one' || req.mode === 'how-many') {
    const maxAdd = req.mode === 'add-one' ? 1 : Math.max(1, Math.min(4, req.maxAdd ?? 4));
    let currentPct = beforeField.stats.coveragePct;
    let guard = 0;
    while (guard < maxAdd && (req.mode === 'add-one' || currentPct < goalPct)) {
      guard++;
      const probe: AccessPoint = {
        id: `candidate-${guard}`,
        name: `AP ${currentPct.toFixed(0)}`,
        kind: 'ap',
        floorId: floor.id,
        x: floor.rooms[0] ? floor.rooms[0].points[0].x : 0,
        y: floor.rooms[0] ? floor.rooms[0].points[0].y : 0,
        height: 1.4,
        radios: [{ band, channel: null, width: 80, txPower: BANDS[band].defaultEirp }],
      };
      const livePrepared = prepare(cloneProject);
      const all = cloneProject.floors.flatMap((f) => f.aps);
      const existing = computeExistingBest(livePrepared, floorIndex, band, raster, all);
      const coarse = scanBest(livePrepared, floorIndex, band, raster, existing, points, target, probe);
      const step = Math.max(0.12, raster.cell / 3);
      const around: Vec2[] = [];
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const p = { x: coarse.point.x + dx * step, y: coarse.point.y + dy * step };
          if (floor.rooms.some((room) => pointInPolygon(p, room.points)) && !walls.some((w) => pointSegDistance(p, w.a, w.b) < 0.2)) around.push(p);
        }
      }
      candidatesScanned += around.length;
      const best = scanBest(livePrepared, floorIndex, band, raster, existing, around.length ? around : [coarse.point], target, probe);
      const before = currentPct;
      if (best.pct <= before + 0.25 && req.mode === 'how-many') break;
      const newAp: AccessPoint = {
        ...probe,
        id: candidateId('ap'),
        name: `AP ${added.length + 1}`,
        x: best.point.x,
        y: best.point.y,
      };
      const targetFloor = cloneProject.floors.find((f) => f.id === floor.id)!;
      targetFloor.aps.push(newAp);
      added.push(newAp);
      const field = computeField(cloneProject, floorIndex, band, { includePerAp: false });
      currentPct = field.stats.coveragePct;
      if (best.pct <= before + 0.25) break;
    }
  }

  const afterField = computeField(cloneProject, floorIndex, band, { includePerAp: false });
  for (const m of moves) m.gainPct = Math.round((afterField.stats.coveragePct - beforeField.stats.coveragePct) * 10) / 10;

  const after = cloneProject.floors.map((f) => ({
    floorId: f.id,
    coveragePct: computeField(cloneProject, cloneProject.floors.indexOf(f), band, { includePerAp: false, includeStats: true }).stats.coveragePct,
  }));

  const notes =
    req.mode === 'how-many'
      ? added.length
        ? `Added ${added.length} access point${added.length > 1 ? 's' : ''} to pass ${goalPct}% at ${BANDS[band].label}.`
        : `The current plan already reaches ${goalPct}% (or no extra AP helped).`
      : req.mode === 'add-one'
        ? added.length
          ? `One extra access point lifts coverage by ${(afterField.stats.coveragePct - beforeField.stats.coveragePct).toFixed(1)} points.`
          : 'An extra access point would not help on this floor.'
        : moves.length
          ? `Moved ${moves.length} access point${moves.length > 1 ? 's' : ''}: ${beforeField.stats.coveragePct.toFixed(1)}% → ${afterField.stats.coveragePct.toFixed(1)}%.`
          : 'No unlocked access points to move on this floor.';

  return {
    mode: req.mode,
    band,
    floorIndex,
    beforePct: Math.round(beforeField.stats.coveragePct * 10) / 10,
    afterPct: Math.round(afterField.stats.coveragePct * 10) / 10,
    goalPct,
    moves,
    added,
    candidates: candidatesScanned,
    elapsedMs: Date.now() - started,
    notes,
    after,
  };
}

/** Apply an optimizer result to a project (pure). */
export function applyOptimize(project: Project, result: OptimizeResult, floorId: string): Project {
  const next = structuredCloneProject(project);
  const floor = next.floors.find((f) => f.id === floorId);
  if (!floor) return next;
  for (const move of result.moves) {
    const ap = next.floors.flatMap((f) => f.aps).find((a) => a.id === move.apId);
    if (ap) {
      ap.x = move.to.x;
      ap.y = move.to.y;
    }
  }
  for (const ap of result.added) floor.aps.push({ ...ap, floorId: floor.id });
  next.updatedAt = new Date().toISOString();
  return next;
}

export function structuredCloneProject(project: Project): Project {
  if (typeof structuredClone === 'function') return structuredClone(project);
  return JSON.parse(JSON.stringify(project)) as Project;
}

