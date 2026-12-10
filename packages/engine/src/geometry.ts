import type { Opening, Vec2, Wall } from './types.js';

export const EPS = 1e-9;

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function len(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function norm(a: Vec2, b: Vec2): Vec2 {
  const d = len(a, b) || 1;
  return { x: (b.x - a.x) / d, y: (b.y - a.y) / d };
}

export function lerp2(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/**
 * Where segment AB crosses segment CD.
 * Returns { t: 0..1 along AB, u: 0..1 along CD } or null.
 */
export function segmentCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): { t: number; u: number } | null {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < EPS) return null;
  const qx = c.x - a.x;
  const qy = c.y - a.y;
  const t = (qx * sy - qy * sx) / denom;
  const u = (qx * ry - qy * rx) / denom;
  if (t <= 0 || t >= 1 || u < 0 || u > 1) return null;
  return { t, u };
}

export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    if (yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function polygonArea(poly: Vec2[]): number {
  if (poly.length < 3) return 0;
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

export function polygonCentroid(poly: Vec2[]): Vec2 {
  if (!poly.length) return { x: 0, y: 0 };
  let x = 0;
  let y = 0;
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const f = p.x * q.y - q.x * p.y;
    a += f;
    x += (p.x + q.x) * f;
    y += (p.y + q.y) * f;
  }
  if (Math.abs(a) < EPS) {
    const avg = poly.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
    return { x: avg.x / poly.length, y: avg.y / poly.length };
  }
  return { x: x / (3 * a), y: y / (3 * a) };
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function emptyBounds(): Bounds {
  return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
}

export function growPoint(b: Bounds, p: Vec2, pad = 0) {
  b.minX = Math.min(b.minX, p.x - pad);
  b.minY = Math.min(b.minY, p.y - pad);
  b.maxX = Math.max(b.maxX, p.x + pad);
  b.maxY = Math.max(b.maxY, p.y + pad);
}

export function boundsOfPolygons(polys: Vec2[][]): Bounds {
  const b = emptyBounds();
  for (const poly of polys) for (const p of poly) growPoint(b, p);
  return b;
}

export function pointSegDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  if (l2 < EPS) return dist(p, a);
  let t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * (b.x - a.x)), p.y - (a.y + t * (b.y - a.y)));
}

export function intersectsBounds(b: Bounds, p: Vec2, margin = 0): boolean {
  return p.x >= b.minX - margin && p.x <= b.maxX + margin && p.y >= b.minY - margin && p.y <= b.maxY + margin;
}

export interface WallPiece {
  a: Vec2;
  b: Vec2;
  /** Loss-carrying span between two openings (solid wall). */
  solid: boolean;
  opening?: Opening;
}

/** Split a wall into the solid pieces and the openings, in order along the wall. */
export function wallPieces(wall: Wall): WallPiece[] {
  const L = len(wall.a, wall.b);
  if (L < 1e-6) return [];
  const openings = [...wall.openings]
    .filter((o) => o.width > 0)
    .map((o) => ({ o, from: clamp(o.offset, 0, L), to: clamp(o.offset + o.width, 0, L) }))
    .filter((x) => x.to - x.from > 1e-3)
    .sort((a, b) => a.from - b.from);

  const pieces: WallPiece[] = [];
  let cursor = 0;
  for (const { o, from, to } of openings) {
    if (from > cursor + 1e-3) {
      pieces.push({ a: lerp2(wall.a, wall.b, cursor / L), b: lerp2(wall.a, wall.b, from / L), solid: true });
    }
    pieces.push({
      a: lerp2(wall.a, wall.b, from / L),
      b: lerp2(wall.a, wall.b, to / L),
      solid: false,
      opening: o,
    });
    cursor = Math.max(cursor, to);
  }
  if (cursor < L - 1e-3) {
    pieces.push({ a: lerp2(wall.a, wall.b, cursor / L), b: wall.b, solid: true });
  }
  return pieces;
}

function clamp(n: number, a: number, b: number) {
  return Math.max(a, Math.min(b, n));
}

/** Distance in metres along a wall where a perpendicular from `p` lands. */
export function projectOnWall(p: Vec2, wall: Wall): { t: number; distance: number; point: Vec2 } {
  const L = len(wall.a, wall.b) || 1;
  const ux = (wall.b.x - wall.a.x) / L;
  const uy = (wall.b.y - wall.a.y) / L;
  const t = (p.x - wall.a.x) * ux + (p.y - wall.a.y) * uy;
  const point = { x: wall.a.x + ux * t, y: wall.a.y + uy * t };
  return { t, distance: dist(p, point), point };
}

export function snapAngle(from: Vec2, to: Vec2, stepDeg = 15, toleranceDeg = 4): Vec2 {
  const d = dist(from, to);
  const ang = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
  const snapped = Math.round(ang / stepDeg) * stepDeg;
  if (Math.abs(ang - snapped) > toleranceDeg) return to;
  const r = (snapped * Math.PI) / 180;
  return { x: from.x + Math.cos(r) * d, y: from.y + Math.sin(r) * d };
}

export function rectPolygon(x: number, y: number, w: number, h: number): Vec2[] {
  return [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
}

/** Shoelace-based point-in-polygon with tolerance for self-touching rooms is not needed here. */
export function polygonContains(poly: Vec2[], p: Vec2): boolean {
  return pointInPolygon(p, poly);
}
