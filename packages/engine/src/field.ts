import {
  BANDS,
  SLAB_MATERIALS,
  WALL_MATERIALS,
  channelsOverlap,
  noiseFloor,
  slabLossAt,
  estimateThroughput,
} from './bands.js';
import {
  boundsOfPolygons,
  growPoint,
  emptyBounds,
  pointInPolygon,
  polygonArea,
  segmentCross,
  type Bounds,
} from './geometry.js';
import {
  EMPTY,
  MAX_CELLS,
  qualityOf,
  type AccessPoint,
  type Band,
  type CoverageStats,
  type Field,
  type Floor,
  type Project,
  type QualityKey,
  type RoomStat,
  type Vec2,
  type ChannelWidth,
} from './types.js';

/** Receiver height above the floor, metres (a phone held at chest height). */
export const RX_HEIGHT = 1.1;

interface Segment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  loss: number;
}

export interface PreparedAp {
  ap: AccessPoint;
  floorIndex: number;
  floor: Floor;
  x: number;
  y: number;
  height: number;
  txPower: Partial<Record<Band, number>>;
  channel: Partial<Record<Band, number | null>>;
  width: Partial<Record<Band, ChannelWidth>>;
}

export interface PreparedFloor {
  floor: Floor;
  index: number;
  segs: Record<Band, Segment[]>;
  bounds: Bounds;
}

export interface Prepared {
  project: Project;
  floors: PreparedFloor[];
  aps: PreparedAp[];
}

export interface ComputeOptions {
  cellSize?: number;
  includePerAp?: boolean;
  includeStats?: boolean;
  rxHeight?: number;
}

/** Flat list of loss-carrying wall segments for a floor, per band. */
function prepareFloor(floor: Floor, index: number, region: 'US' | 'EU'): PreparedFloor {
  const lossTable: Record<Band, Segment[]> = { '2.4': [], '5': [], '6': [] };
  const bounds = emptyBounds();

  for (const wall of floor.walls) {
    const L = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    if (L < 1e-4) continue;
    const base = WALL_MATERIALS[wall.material] ?? WALL_MATERIALS.drywall;
    const glass = WALL_MATERIALS.glass;
    const openings = [...wall.openings].sort((a, b) => a.offset - b.offset);
    let cursor = 0;
    const push = (fromM: number, toM: number, material: 'wall' | 'glass' | 'open') => {
      if (toM - fromM < 1e-3) return;
      const t0 = Math.max(0, Math.min(1, fromM / L));
      const t1 = Math.max(0, Math.min(1, toM / L));
      const ax = wall.a.x + (wall.b.x - wall.a.x) * t0;
      const ay = wall.a.y + (wall.b.y - wall.a.y) * t0;
      const bx = wall.a.x + (wall.b.x - wall.a.x) * t1;
      const by = wall.a.y + (wall.b.y - wall.a.y) * t1;
      if (material === 'open') return;
      const table = material === 'glass' ? glass : base;
      for (const band of ['2.4', '5', '6'] as Band[]) {
        lossTable[band].push({ ax, ay, bx, by, loss: table.loss[band] });
      }
    };
    for (const o of openings) {
      const from = Math.max(cursor, o.offset);
      const to = Math.min(L, o.offset + o.width);
      if (to <= from) continue;
      push(cursor, from, 'wall');
      push(from, to, o.kind === 'window' ? 'glass' : 'open');
      cursor = Math.max(cursor, to);
    }
    push(cursor, L, 'wall');

    growPoint(bounds, wall.a, wall.thickness / 2);
    growPoint(bounds, wall.b, wall.thickness / 2);
  }

  for (const room of floor.rooms) for (const p of room.points) growPoint(bounds, p);

  return { floor, index, segs: lossTable, bounds };
}

export function prepare(project: Project): Prepared {
  const floors = project.floors.map((f, i) => prepareFloor(f, i, project.region));
  const aps: PreparedAp[] = [];
  project.floors.forEach((floor, floorIndex) => {
    for (const ap of floor.aps) {
      const txPower: Partial<Record<Band, number>> = {};
      const channel: Partial<Record<Band, number | null>> = {};
      const width: Partial<Record<Band, ChannelWidth>> = {};
      for (const radio of ap.radios) {
        if (txPower[radio.band] === undefined) {
          txPower[radio.band] = radio.txPower;
          channel[radio.band] = radio.channel;
          width[radio.band] = radio.width;
        }
      }
      aps.push({ ap, floorIndex, floor, x: ap.x, y: ap.y, height: ap.height, txPower, channel, width });
    }
  });
  const bounds = emptyBounds();
  for (const f of floors) {
    if (Number.isFinite(f.bounds.minX)) {
      growPoint(bounds, { x: f.bounds.minX, y: f.bounds.minY });
      growPoint(bounds, { x: f.bounds.maxX, y: f.bounds.maxY });
    }
  }
  return { project, floors, aps };
}

/** Grid bounds for a floor: rooms and walls plus a margin, or a disc around its APs. */
export function floorBounds(prepared: Prepared, floorIndex: number, margin = 0.8): Bounds {
  const pf = prepared.floors[floorIndex];
  const b = emptyBounds();
  if (pf && Number.isFinite(pf.bounds.minX)) {
    growPoint(b, { x: pf.bounds.minX, y: pf.bounds.minY }, margin);
    growPoint(b, { x: pf.bounds.maxX, y: pf.bounds.maxY }, margin);
    return b;
  }
  // A brand-new floor with no walls yet: show what reaches it from nearby APs.
  for (const ap of prepared.aps) {
    if (ap.floorIndex === floorIndex) growPoint(b, { x: ap.x, y: ap.y }, 6);
  }
  if (!Number.isFinite(b.minX)) growPoint(b, { x: 0, y: 0 }, 8);
  return b;
}

export function pickCellSize(bounds: Bounds, requested: number): number {
  const area = Math.max(1, (bounds.maxX - bounds.minX) * (bounds.maxY - bounds.minY));
  let cell = Math.max(0.05, requested);
  const steps = [0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.75, 1, 1.5, 2, 3, 4];
  for (const s of steps) {
    if (s < cell) continue;
    if (area / (s * s) <= MAX_CELLS) return s;
    cell = s;
  }
  return Math.ceil(Math.sqrt(area / MAX_CELLS) * 10) / 10;
}

/**
 * The propagation model.
 *
 * P_rx = EIRP − [ PL(1 m) + 10·n·log10(d) + Σ wallLoss · wallFactor + Σ slabLoss(θ) ] + bandOffset
 *
 * Distances are 3-D. Slab loss depends on the angle at which the straight path
 * meets the slab, capped at 75°.
 */
export function computeFieldPrepared(
  prepared: Prepared,
  floorIndex: number,
  band: Band,
  opts: ComputeOptions = {},
): Field {
  const { project } = prepared;
  const pf = prepared.floors[floorIndex];
  if (!pf) throw new Error(`Floor ${floorIndex} does not exist`);
  const floor = pf.floor;
  const bounds = floorBounds(prepared, floorIndex);
  const cell = pickCellSize(bounds, opts.cellSize ?? project.cellSize ?? 0.2);
  const cols = Math.max(1, Math.ceil((bounds.maxX - bounds.minX) / cell));
  const rows = Math.max(1, Math.ceil((bounds.maxY - bounds.minY) / cell));
  const count = cols * rows;
  const x0 = bounds.minX;
  const y0 = bounds.minY;

  const aps = prepared.aps.filter((a) => a.txPower[band] !== undefined);
  const apIds = aps.map((a) => a.ap.id);

  const best = new Float32Array(count).fill(EMPTY);
  const bestAp = new Int32Array(count).fill(-1);
  const perAp: Float32Array[] = opts.includePerAp === false ? [] : aps.map(() => new Float32Array(count).fill(EMPTY));
  const interior = new Uint8Array(count);

  const cal = project.settings.calibration;
  const n = cal.pathLossExponent || 2;
  const wallFactor = cal.wallFactor || 1;
  const offset = cal.offsets?.[band] ?? 0;
  const pl1 = BANDS[band].pl1m;
  const rxHeight = opts.rxHeight ?? RX_HEIGHT;

  const segsHere = pf.segs[band];
  const stairwells = floor.stairwells;

  // interior mask
  for (let row = 0; row < rows; row++) {
    const y = y0 + (row + 0.5) * cell;
    for (let col = 0; col < cols; col++) {
      const x = x0 + (col + 0.5) * cell;
      const idx = row * cols + col;
      if (!floor.rooms.length) {
        interior[idx] = 1;
        continue;
      }
      let inside = false;
      for (const room of floor.rooms) {
        if (pointInPolygon({ x, y }, room.points)) {
          inside = true;
          break;
        }
      }
      if (inside && !stairwells.some((s) => pointInPolygon({ x, y }, s.points))) interior[idx] = 1;
    }
  }

  for (let row = 0; row < rows; row++) {
    const y = y0 + (row + 0.5) * cell;
    for (let col = 0; col < cols; col++) {
      const x = x0 + (col + 0.5) * cell;
      const idx = row * cols + col;

      let bestVal = EMPTY;
      let bestIdx = -1;

      for (let ai = 0; ai < aps.length; ai++) {
        const ap = aps[ai];
        const value = apSignalAt(prepared, ap, floorIndex, x, y, band, rxHeight);
        if (perAp[ai]) perAp[ai][idx] = value;
        if (value > bestVal) {
          bestVal = value;
          bestIdx = ai;
        }
      }

      best[idx] = bestVal;
      bestAp[idx] = bestIdx;
    }
  }

  const field: Field = {
    floorId: floor.id,
    band,
    cell,
    x0,
    y0,
    cols,
    rows,
    best,
    bestAp,
    interior,
    apIds,
    perAp,
    stats: emptyStats(project.settings.targetDbm),
  };
  if (opts.includeStats !== false) field.stats = coverageStats(project, field, floor);
  return field;
}

/**
 * Predicted signal (dBm) from one access point at a point on `floorIndex`.
 * This is the single source of truth for the path-loss equation, used by the raster,
 * the survey predictions and the optimizer alike.
 */
export function apSignalAt(
  prepared: Prepared,
  ap: PreparedAp,
  floorIndex: number,
  x: number,
  y: number,
  band: Band,
  rxHeight = RX_HEIGHT,
): number {
  const t = ap.txPower[band];
  if (t === undefined) return EMPTY;
  const floor = prepared.project.floors[floorIndex];
  const pf = prepared.floors[floorIndex];
  const apFloor = prepared.floors[ap.floorIndex];
  if (!floor || !pf || !apFloor) return EMPTY;

  const cal = prepared.project.settings.calibration;
  const n = cal.pathLossExponent || 2;
  const wallFactor = cal.wallFactor || 1;
  const offset = cal.offsets?.[band] ?? 0;

  const horizontal = Math.hypot(x - ap.x, y - ap.y);
  const levelDiff = floor.level - ap.floor.level;
  const storey = (floor.storeyHeight + ap.floor.storeyHeight) / 2 || 2.8;
  const dz = levelDiff === 0 ? ap.height - rxHeight : levelDiff * storey - ap.height + rxHeight;
  const d = Math.max(1, Math.hypot(horizontal, dz));

  let loss = BANDS[band].pl1m + 10 * n * Math.log10(d);
  loss += traceLoss(ap.x, ap.y, x, y, pf.segs, band, wallFactor);
  if (apFloor !== pf) loss += traceLoss(ap.x, ap.y, x, y, apFloor.segs, band, wallFactor);

  if (levelDiff !== 0) {
    const slabs = Math.abs(levelDiff);
    const angle = (Math.atan2(horizontal, Math.abs(dz) || 1e-6) * 180) / Math.PI;
    const lower = Math.min(floor.level, ap.floor.level);
    for (let k = 1; k <= slabs; k++) {
      const f = k / slabs;
      const px = ap.x + (x - ap.x) * f;
      const py = ap.y + (y - ap.y) * f;
      const slabFloor = prepared.project.floors.find((fl) => fl.level === lower + k - 1);
      const open = slabFloor?.stairwells.some((s) => pointInPolygon({ x: px, y: py }, s.points)) ?? false;
      if (!open) loss += slabLossAt(slabFloor?.slab ?? 'concrete', band, angle);
    }
  }
  return clampSignal(t - loss + offset);
}

function traceLoss(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  segs: Record<Band, Segment[]>,
  band: Band,
  factor: number,
): number {
  let total = 0;
  for (const s of segs[band]) {
    if (segmentCross({ x: ax, y: ay }, { x: bx, y: by }, { x: s.ax, y: s.ay }, { x: s.bx, y: s.by })) total += s.loss;
  }
  return total * factor;
}

function clampSignal(v: number): number {
  if (!Number.isFinite(v)) return EMPTY;
  return Math.max(-112, Math.min(-18, v));
}

export function emptyStats(targetDbm: number): CoverageStats {
  return {
    area: 0,
    coveredArea: 0,
    coveragePct: 0,
    targetDbm,
    avgDbm: 0,
    minDbm: 0,
    maxDbm: 0,
    byQuality: { excellent: 0, good: 0, fair: 0, weak: 0, unusable: 0, none: 0 },
    weakest: null,
    strongest: null,
    rooms: [],
  };
}

/** Share of the floor area by quality, plus per-room numbers. */
export function coverageStats(project: Project, field: Field, floor?: Floor): CoverageStats {
  const stats = emptyStats(project.settings.targetDbm);
  const cellArea = field.cell * field.cell;
  const counts: Record<QualityKey, number> = { excellent: 0, good: 0, fair: 0, weak: 0, unusable: 0, none: 0 };
  const roomAcc = new Map<string, { area: number; cov: number; sum: number; n: number; min: number }>();
  let interiorCells = 0;
  let covered = 0;
  let sum = 0;
  let n = 0;
  let min = Infinity;
  let max = -Infinity;
  let weakest: Vec2 | null = null;
  let strongest: Vec2 | null = null;

  const realFloor = floor ?? project.floors.find((f) => f.id === field.floorId);
  if (realFloor) for (const room of realFloor.rooms) roomAcc.set(room.id, { area: 0, cov: 0, sum: 0, n: 0, min: 0 });

  for (let row = 0; row < field.rows; row++) {
    const y = field.y0 + (row + 0.5) * field.cell;
    for (let col = 0; col < field.cols; col++) {
      const idx = row * field.cols + col;
      if (!field.interior[idx]) continue;
      interiorCells++;
      const dbm = field.best[idx];
      const x = field.x0 + (col + 0.5) * field.cell;
      const has = dbm > EMPTY + 1;
      const q = qualityOf(has ? dbm : null);
      counts[q]++;
      if (has) {
        if (dbm >= stats.targetDbm) covered++;
        sum += dbm;
        n++;
        if (dbm < min) {
          min = dbm;
          weakest = { x, y };
        }
        if (dbm > max) {
          max = dbm;
          strongest = { x, y };
        }
      }
      if (realFloor) {
        for (const room of realFloor.rooms) {
          const acc = roomAcc.get(room.id)!;
          if (pointInPolygon({ x, y }, room.points)) {
            acc.area += cellArea;
            if (has) {
              acc.sum += dbm;
              acc.n++;
              if (dbm >= stats.targetDbm) acc.cov += cellArea;
              acc.min = Math.min(acc.min || Infinity, dbm);
            }
            break;
          }
        }
      }
    }
  }

  stats.area = interiorCells * cellArea;
  stats.coveredArea = covered * cellArea;
  stats.coveragePct = interiorCells ? Math.round((covered / interiorCells) * 1000) / 10 : 0;
  stats.avgDbm = n ? Math.round(sum / n) : 0;
  stats.minDbm = n ? Math.round(min) : 0;
  stats.maxDbm = n ? Math.round(max) : 0;
  stats.weakest = weakest;
  stats.strongest = strongest;
  for (const key of Object.keys(counts) as QualityKey[]) {
    stats.byQuality[key] = interiorCells ? Math.round((counts[key] / interiorCells) * 1000) / 10 : 0;
  }
  stats.rooms = [...roomAcc.entries()]
    .filter(([, acc]) => acc.area > 0.5)
    .map<RoomStat>(([roomId, acc]) => {
      const name = realFloor?.rooms.find((r) => r.id === roomId)?.name ?? 'Room';
      return {
        roomId,
        name,
        area: Math.round(acc.area * 10) / 10,
        coveragePct: acc.area ? Math.round((acc.cov / acc.area) * 1000) / 10 : 0,
        avgDbm: acc.n ? Math.round(acc.sum / acc.n) : 0,
        minDbm: acc.n ? Math.round(acc.min) : 0,
      };
    })
    .sort((a, b) => a.coveragePct - b.coveragePct);
  return stats;
}

export function computeField(project: Project, floorIndex: number, band: Band, opts: ComputeOptions = {}): Field {
  return computeFieldPrepared(prepare(project), floorIndex, band, opts);
}

export interface SampleResult {
  dbm: Partial<Record<Band, number>>;
  bestAp: string | null;
}

/** Signal at one arbitrary point (used for survey pins and "what would change here"). */
export function sampleAt(
  prepared: Prepared,
  floorIndex: number,
  x: number,
  y: number,
  band: Band,
): { dbm: number; apId: string | null } {
  let best = EMPTY;
  let apId: string | null = null;
  for (const ap of prepared.aps) {
    const value = apSignalAt(prepared, ap, floorIndex, x, y, band);
    if (value > best) {
      best = value;
      apId = ap.ap.id;
    }
  }
  return { dbm: best, apId };
}

/* ------------------------------------------------------------------ views */

/** Number of competing APs per cell (within `margin` of the best, at or above `threshold`). */
export function overlapMap(field: Field, margin: number, threshold: number): Uint8Array {
  const out = new Uint8Array(field.best.length);
  const bestList = field.best;
  for (let i = 0; i < bestList.length; i++) {
    const top = bestList[i];
    if (top <= EMPTY + 1 || top < threshold) continue;
    let count = 0;
    for (const arr of field.perAp) {
      const v = arr[i];
      if (v > EMPTY + 1 && v >= threshold && v >= top - margin) count++;
    }
    out[i] = Math.min(255, count);
  }
  return out;
}

/** SINR per cell at the serving AP, in dB. NaN where nothing reaches. */
export function sinrMap(project: Project, field: Field, prepared?: Prepared): Float32Array {
  const out = new Float32Array(field.best.length).fill(NaN);
  const prep = prepared ?? prepare(project);
  const byId = new Map(prep.aps.map((a) => [a.ap.id, a]));
  const noiseFigure = project.settings.noiseFigure ?? 10;
  for (let i = 0; i < field.best.length; i++) {
    const top = field.best[i];
    if (top <= EMPTY + 1) continue;
    const servingId = field.apIds[field.bestAp[i]];
    const serving = servingId ? byId.get(servingId) : undefined;
    if (!serving) continue;
    const width = serving.width[field.band] ?? 80;
    const ch = serving.channel[field.band];
    let interferenceMw = 0;
    if (ch !== null && ch !== undefined) {
      for (const other of prep.aps) {
        if (other.ap.id === serving.ap.id) continue;
        const och = other.channel[field.band];
        const ow = other.width[field.band] ?? 20;
        if (och === null || och === undefined) continue;
        if (!channelsOverlap(field.band, ch, width, och, ow)) continue;
        const v = field.perAp[field.apIds.indexOf(other.ap.id)]?.[i];
        if (v === undefined || !Number.isFinite(v) || v <= EMPTY + 1) continue;
        // Shared spectrum fraction approximates adjacent-channel interference.
        const overlapFrac = Math.min(1, Math.max(0.02, (ow + width) / 2 / Math.max(width, ow))) * 0.55;
        interferenceMw += Math.pow(10, v / 10) * overlapFrac;
      }
      for (const nb of project.neighbours) {
        if (nb.band !== field.band) continue;
        if (!channelsOverlap(field.band, ch, width, nb.channel, nb.width)) continue;
        interferenceMw += Math.pow(10, nb.dbm / 10) * 0.7;
      }
    }
    const noiseMw = Math.pow(10, noiseFloor(width, noiseFigure) / 10);
    const totalMw = interferenceMw + noiseMw;
    out[i] = top - 10 * Math.log10(totalMw);
  }
  return out;
}

/** Throughput estimate in Mbps per cell. */
export function speedMap(field: Field, deviceCap = 940): Float32Array {
  const out = new Float32Array(field.best.length);
  for (let i = 0; i < field.best.length; i++) {
    const v = field.best[i];
    out[i] = v <= EMPTY + 1 ? 0 : estimateThroughput(v, 80, deviceCap);
  }
  return out;
}

/** Proposed minus baseline signal, per cell (positive is better). */
export function deltaMap(project: Project, field: Field, baseline?: Field): Float32Array {
  const base = baseline ?? computeField(project, project.floors.findIndex((f) => f.id === field.floorId), field.band);
  const out = new Float32Array(field.best.length).fill(NaN);
  for (let i = 0; i < field.best.length; i++) {
    const a = field.best[i];
    const b = base.best[i];
    if (a <= EMPTY + 1 || b <= EMPTY + 1) continue;
    out[i] = a - b;
  }
  return out;
}

export interface AutoBandResult {
  band: (Band | null)[];
  dbm: Float32Array;
}

/** Which band a steering client would most likely use in each cell. */
export function autoBandMap(project: Project, floorIndex: number, prepared?: Prepared): AutoBandResult {
  const prep = prepared ?? prepare(project);
  const f6 = computeFieldPrepared(prep, floorIndex, '6', { includeStats: false, includePerAp: false });
  const f5 = computeFieldPrepared(prep, floorIndex, '5', { includeStats: false, includePerAp: false });
  const f24 = computeFieldPrepared(prep, floorIndex, '2.4', { includeStats: false, includePerAp: false });
  const band: (Band | null)[] = new Array(f6.best.length).fill(null);
  const dbm = new Float32Array(f6.best.length).fill(EMPTY);
  const six = project.settings.steering.six;
  const five = project.settings.steering.five;
  for (let i = 0; i < f6.best.length; i++) {
    if (f6.best[i] >= six) {
      band[i] = '6';
      dbm[i] = f6.best[i];
    } else if (f5.best[i] >= five) {
      band[i] = '5';
      dbm[i] = f5.best[i];
    } else if (f24.best[i] > EMPTY + 1) {
      band[i] = '2.4';
      dbm[i] = f24.best[i];
    }
  }
  return { band, dbm };
}

/** Bounding box of everything on a floor, in metres. */
export function projectBounds(project: Project): Bounds {
  const polys = project.floors.flatMap((f) => f.rooms.map((r) => r.points));
  if (polys.length) return boundsOfPolygons(polys);
  const b = emptyBounds();
  for (const f of project.floors) for (const p of f.walls) {
    growPoint(b, p.a);
    growPoint(b, p.b);
  }
  return b;
}

/** Floor area from room polygons (m²). */
export function floorArea(floor: Floor): number {
  return floor.rooms.reduce((sum, r) => sum + polygonArea(r.points), 0);
}
