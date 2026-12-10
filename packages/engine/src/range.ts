import { EMPTY, type Field, type Vec2 } from './types.js';

/**
 * Iso-contour extraction for the coverage raster.
 *
 * The studio has always been able to say "82 % of the floor is above −67 dBm";
 * this module turns the same raster into the geometry behind that sentence:
 * the −67 dBm contour is the edge of the usable bubble, and every quality
 * threshold inside it is a ring you can see. Marching squares is used because
 * it follows walls and doorways instead of pretending radio travels in circles.
 */

export interface IsoLoop {
  points: Vec2[];
  /** Signed-ish area in m², used to rank loops for labels. */
  area: number;
  closed: boolean;
}

export interface IsoSegment {
  a: Vec2;
  b: Vec2;
}

type Seg = IsoSegment;

const CACHE = new WeakMap<Field, Map<string, IsoLoop[]>>();
const MASKED = new WeakMap<Field, { best: Float32Array; perAp: Float32Array[] }>();

/** Copies of the raster with non-habitable cells zeroed out. */
function maskedRasters(field: Field): { best: Float32Array; perAp: Float32Array[] } {
  const hit = MASKED.get(field);
  if (hit) return hit;
  const mask = (source: Float32Array) => {
    const out = new Float32Array(source.length);
    for (let i = 0; i < source.length; i++) out[i] = field.interior[i] === 1 ? source[i] : EMPTY;
    return out;
  };
  const entry = { best: mask(field.best), perAp: field.perAp.map(mask) };
  MASKED.set(field, entry);
  return entry;
}

/** One-cell zero border so contours close along the edge of the plan. */
function paddedMask(field: Field, test: (index: number) => boolean): {
  data: Float32Array;
  cols: number;
  rows: number;
  x0: number;
  y0: number;
} {
  const cols = field.cols + 2;
  const rows = field.rows + 2;
  const data = new Float32Array(cols * rows);
  for (let r = 0; r < field.rows; r++) {
    for (let c = 0; c < field.cols; c++) {
      const i = r * field.cols + c;
      data[(r + 1) * cols + c + 1] = field.interior[i] === 1 && test(i) ? 1 : 0;
    }
  }
  return { data, cols, rows, x0: field.x0 - field.cell, y0: field.y0 - field.cell };
}

function keyOf(p: Vec2): string {
  // 2 mm buckets: adjacent cells always agree on an interpolated crossing.
  return `${Math.round(p.x * 500)}:${Math.round(p.y * 500)}`;
}

function edgePoint(
  ax: number,
  ay: number,
  av: number,
  bx: number,
  by: number,
  bv: number,
  threshold: number,
): Vec2 {
  const denom = bv - av;
  let t = Math.abs(denom) < 1e-9 ? 0.5 : (threshold - av) / denom;
  t = Math.max(0, Math.min(1, t));
  return { x: ax + (bx - ax) * t, y: ay + (by - ay) * t };
}

/**
 * Marching squares over one raster. `mask` keeps the contour inside the
 * habitable envelope so range lobes stop at the outside wall instead of
 * spilling into the garden.
 */
function marchSegments(
  values: Float32Array,
  cols: number,
  rows: number,
  x0: number,
  y0: number,
  cell: number,
  threshold: number,
  mask?: Uint8Array,
): Seg[] {
  if (cols < 2 || rows < 2) return [];
  const sx = (c: number) => x0 + (c + 0.5) * cell;
  const sy = (r: number) => y0 + (r + 0.5) * cell;
  const inside = (i: number) => {
    const v = values[i];
    return v > EMPTY + 1 && Number.isFinite(v) && v >= threshold;
  };
  const drawn = (c: number, r: number) => {
    if (!mask) return true;
    const i = r * cols + c;
    return mask[i] === 1 && mask[i + 1] === 1 && mask[i + cols] === 1 && mask[i + cols + 1] === 1;
  };

  const segs: Seg[] = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      if (!drawn(c, r)) continue;
      const iTL = r * cols + c;
      const iTR = iTL + 1;
      const iBR = iTL + cols + 1;
      const iBL = iTL + cols;
      const vTL = values[iTL];
      const vTR = values[iTR];
      const vBR = values[iBR];
      const vBL = values[iBL];
      const bTL = inside(iTL);
      const bTR = inside(iTR);
      const bBR = inside(iBR);
      const bBL = inside(iBL);
      const code = (bTL ? 1 : 0) | (bTR ? 2 : 0) | (bBR ? 4 : 0) | (bBL ? 8 : 0);
      if (code === 0 || code === 15) continue;

      const top = edgePoint(sx(c), sy(r), vTL, sx(c + 1), sy(r), vTR, threshold);
      const right = edgePoint(sx(c + 1), sy(r), vTR, sx(c + 1), sy(r + 1), vBR, threshold);
      const bottom = edgePoint(sx(c), sy(r + 1), vBL, sx(c + 1), sy(r + 1), vBR, threshold);
      const left = edgePoint(sx(c), sy(r), vTL, sx(c), sy(r + 1), vBL, threshold);

      const pair = (p: Vec2, q: Vec2) => segs.push({ a: p, b: q });
      switch (code) {
        case 1:
        case 14:
          pair(left, top);
          break;
        case 2:
        case 13:
          pair(top, right);
          break;
        case 3:
        case 12:
          pair(left, right);
          break;
        case 4:
        case 11:
          pair(right, bottom);
          break;
        case 6:
        case 9:
          pair(top, bottom);
          break;
        case 7:
        case 8:
          pair(left, bottom);
          break;
        case 5:
          pair(left, top);
          pair(right, bottom);
          break;
        case 10:
          pair(top, right);
          pair(left, bottom);
          break;
      }
    }
  }
  return segs;
}

function marchingSquares(
  values: Float32Array,
  cols: number,
  rows: number,
  x0: number,
  y0: number,
  cell: number,
  threshold: number,
  mask?: Uint8Array,
): IsoLoop[] {
  return stitch(marchSegments(values, cols, rows, x0, y0, cell, threshold, mask));
}

function stitch(segs: Seg[]): IsoLoop[] {
  if (!segs.length) return [];
  const buckets = new Map<string, number[]>();
  segs.forEach((s, i) => {
    for (const p of [s.a, s.b]) {
      const k = keyOf(p);
      const list = buckets.get(k);
      if (list) list.push(i);
      else buckets.set(k, [i]);
    }
  });

  const used = new Uint8Array(segs.length);
  const loops: IsoLoop[] = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const first = segs[i];
    const points: Vec2[] = [first.a, first.b];
    const startKey = keyOf(first.a);
    let current = first.b;
    let closed = false;
    for (let guard = 0; guard < segs.length + 4; guard++) {
      const k = keyOf(current);
      if (k === startKey) {
        closed = true;
        break;
      }
      const candidates = buckets.get(k);
      if (!candidates) break;
      let nextIndex = -1;
      for (const candidate of candidates) {
        if (!used[candidate]) {
          nextIndex = candidate;
          break;
        }
      }
      if (nextIndex < 0) break;
      used[nextIndex] = 1;
      const seg = segs[nextIndex];
      current = keyOf(seg.a) === k ? seg.b : seg.a;
      points.push(current);
      if (keyOf(current) === startKey) {
        closed = true;
        break;
      }
    }
    const clean: Vec2[] = [];
    for (const p of points) {
      const last = clean[clean.length - 1];
      if (!last || Math.hypot(last.x - p.x, last.y - p.y) > 1e-4) clean.push(p);
    }
    if (clean.length > 9 && keyOf(clean[0]) === keyOf(clean[clean.length - 1])) clean.pop();
    if (clean.length < 3) continue;
    let area = 0;
    for (let p = 0; p < clean.length; p++) {
      const a = clean[p];
      const b = clean[(p + 1) % clean.length];
      area += a.x * b.y - b.x * a.y;
    }
    loops.push({ points: clean, area: Math.abs(area) / 2, closed });
  }
  return loops.sort((a, b) => b.area - a.area);
}

const SEG_CACHE = new WeakMap<Field, Map<string, IsoSegment[]>>();

/**
 * Raw marching-squares segments. Strokes use these instead of stitched loops:
 * a contour that dies at the edge of the raster must not be closed with a
 * chord across the room.
 */
export function isoSegments(field: Field, target: number, apIndex?: number): IsoSegment[] {
  let perField = SEG_CACHE.get(field);
  if (!perField) {
    perField = new Map();
    SEG_CACHE.set(field, perField);
  }
  const key = `${apIndex ?? 'best'}:${target.toFixed(1)}`;
  const hit = perField.get(key);
  if (hit) return hit;
  const rasters = maskedRasters(field);
  const source = apIndex === undefined ? rasters.best : rasters.perAp[apIndex];
  const segments = source
    ? marchSegments(source, field.cols, field.rows, field.x0, field.y0, field.cell, target)
    : [];
  perField.set(key, segments);
  return segments;
}

/** Contours of the strongest-server raster (or one AP's raster) at `target` dBm. */
export function isoLoops(field: Field, target: number, apIndex?: number): IsoLoop[] {
  let perField = CACHE.get(field);
  if (!perField) {
    perField = new Map();
    CACHE.set(field, perField);
  }
  const key = `${apIndex ?? 'best'}:${target.toFixed(1)}`;
  const cached = perField.get(key);
  if (cached) return cached;

  const rasters = maskedRasters(field);
  const source = apIndex === undefined ? rasters.best : rasters.perAp[apIndex];
  const loops = source
    ? marchingSquares(source, field.cols, field.rows, field.x0, field.y0, field.cell, target)
    : [];
  perField.set(key, loops);
  return loops;
}

function cached(field: Field, key: string, build: () => IsoLoop[]): IsoLoop[] {
  let perField = CACHE.get(field);
  if (!perField) {
    perField = new Map();
    CACHE.set(field, perField);
  }
  const hit = perField.get(key);
  if (hit) return hit;
  const loops = build();
  perField.set(key, loops);
  return loops;
}

/**
 * Outline of the *qualifying* area, not of the iso-line.
 *
 * A threshold iso-line bounds the pockets that fall below it as soon as the
 * strong area touches a wall — filling that path paints the weak spots, not
 * the coverage. This binary pass asks the honest question instead: which cells
 * clear the target, and what is the outline around them?
 */
export function rangeOutline(field: Field, apIndex: number, target: number): IsoLoop[] {
  const source = field.perAp[apIndex];
  if (!source) return [];
  return cached(field, `range:${apIndex}:${target.toFixed(1)}`, () => {
    const padded = paddedMask(field, (i) => source[i] > EMPTY + 1 && source[i] >= target);
    return marchingSquares(padded.data, padded.cols, padded.rows, padded.x0, padded.y0, field.cell, 0.5);
  });
}

/** Outline of all cells served above the target by any AP. */
export function coverageOutline(field: Field, target: number): IsoLoop[] {
  return cached(field, `coverage:${target.toFixed(1)}`, () => {
    const padded = paddedMask(field, (i) => field.best[i] > EMPTY + 1 && field.best[i] >= target);
    return marchingSquares(padded.data, padded.cols, padded.rows, padded.x0, padded.y0, field.cell, 0.5);
  });
}

/** Coverage area for one AP at the target, m². */
export function rangeArea(field: Field, apIndex: number, target: number): number {
  const source = field.perAp[apIndex];
  if (!source) return 0;
  let cells = 0;
  for (let i = 0; i < source.length; i++) {
    if (field.interior[i] === 1 && source[i] > EMPTY + 1 && source[i] >= target) cells++;
  }
  return cells * field.cell * field.cell;
}

export function loopPointsAttribute(loop: IsoLoop): Vec2[] {
  return loop.points;
}

/** Largest loop's equivalent radius, handy for HUD labels. */
export function loopRadius(loop: IsoLoop): number {
  return Math.sqrt(loop.area / Math.PI);
}

/** Flatten loops into a Path2D in world space. */
export function loopsPath(loops: IsoLoop[], project: (p: Vec2) => { x: number; y: number }): Path2D {
  const path = new Path2D();
  for (const loop of loops) {
    loop.points.forEach((p, i) => {
      const s = project(p);
      if (i === 0) path.moveTo(s.x, s.y);
      else path.lineTo(s.x, s.y);
    });
    // Open fragments end at the edge of the raster; closing them would draw a
    // chord straight across the room.
    if (loop.closed) path.closePath();
  }
  return path;
}
