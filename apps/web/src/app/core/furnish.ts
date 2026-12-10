import { pointInPolygon, type Floor, type Room, type Vec2 } from './engine';

/**
 * Deterministic furnishing.
 *
 * Rooms are drawn first and dressed afterwards, so the 3D view reads like a
 * home instead of a wireframe. Placement is a set of small architectural
 * rules — back to a wall, clear of door swings, inside the room polygon,
 * never overlapping — evaluated against the live plan. Nothing is stored in
 * the project document: move a wall and the furniture re-solves with it.
 */

export type FurnitureKind =
  | 'sofa'
  | 'sofaCorner'
  | 'coffee'
  | 'rug'
  | 'tv'
  | 'plant'
  | 'lamp'
  | 'dining'
  | 'chair'
  | 'bed'
  | 'nightstand'
  | 'bookcase'
  | 'desk'
  | 'officeChair'
  | 'monitor'
  | 'cabinet'
  | 'fridge'
  | 'stove'
  | 'toilet'
  | 'bathtub'
  | 'sink'
  | 'speaker';

export interface FurniturePiece {
  id: string;
  kind: FurnitureKind;
  /** Centre in plan metres. */
  x: number;
  y: number;
  /** Yaw in radians; the model's local +Z is treated as "front". */
  rot: number;
  /** Footprint along the local X axis (width), metres. */
  w: number;
  /** Footprint along the local Z axis (depth), metres. */
  d: number;
  /** Real-world height, metres. */
  h: number;
  /** Height above the floor for pieces that stand on something else (TV on a sideboard). */
  elevation: number;
}

interface Spec {
  w: number;
  d: number;
  h: number;
  elevation?: number;
}

export const FURNITURE_SPECS: Record<FurnitureKind, Spec> = {
  sofa: { w: 2.05, d: 0.86, h: 0.8 },
  sofaCorner: { w: 2.2, d: 2.2, h: 0.8 },
  coffee: { w: 1.05, d: 0.62, h: 0.4 },
  rug: { w: 2.5, d: 1.75, h: 0.02 },
  tv: { w: 1.28, d: 0.16, h: 0.62, elevation: 0.52 },
  plant: { w: 0.5, d: 0.5, h: 1.35 },
  lamp: { w: 0.4, d: 0.4, h: 1.6 },
  dining: { w: 1.6, d: 0.92, h: 0.75 },
  chair: { w: 0.48, d: 0.5, h: 0.94 },
  bed: { w: 1.66, d: 2.06, h: 0.92 },
  nightstand: { w: 0.5, d: 0.44, h: 0.54 },
  bookcase: { w: 0.92, d: 0.4, h: 1.9 },
  desk: { w: 1.42, d: 0.7, h: 0.74 },
  officeChair: { w: 0.6, d: 0.6, h: 1.05 },
  monitor: { w: 0.62, d: 0.14, h: 0.42, elevation: 0.74 },
  cabinet: { w: 0.62, d: 0.6, h: 0.9 },
  fridge: { w: 0.76, d: 0.7, h: 1.84 },
  stove: { w: 0.62, d: 0.6, h: 0.9 },
  toilet: { w: 0.44, d: 0.68, h: 0.76 },
  bathtub: { w: 1.7, d: 0.8, h: 0.58 },
  sink: { w: 0.56, d: 0.46, h: 0.86 },
  speaker: { w: 0.36, d: 0.36, h: 1.0 },
};

/** The GLB that backs each kind (relative to /models/). */
export const MODEL_FILES: Record<FurnitureKind, string> = {
  sofa: 'sofa.glb',
  sofaCorner: 'sofa-corner.glb',
  coffee: 'coffee-table.glb',
  rug: 'rug.glb',
  tv: 'tv.glb',
  plant: 'plant.glb',
  lamp: 'floor-lamp.glb',
  dining: 'dining-table.glb',
  chair: 'chair.glb',
  bed: 'bed.glb',
  nightstand: 'side-table.glb',
  bookcase: 'bookcase.glb',
  desk: 'desk.glb',
  officeChair: 'office-chair.glb',
  monitor: 'monitor.glb',
  cabinet: 'kitchen-cabinet.glb',
  fridge: 'fridge.glb',
  stove: 'stove.glb',
  toilet: 'toilet.glb',
  bathtub: 'bathtub.glb',
  sink: 'sink.glb',
  speaker: 'speaker.glb',
};

type Side = 'n' | 's' | 'e' | 'w';

interface Frame {
  side: Side;
  start: Vec2;
  dir: Vec2;
  normal: Vec2;
  rot: number;
  length: number;
  /** Size of the room along the wall normal. */
  depth: number;
}

interface Rect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function boundsOf(room: Room): Rect {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of room.points) {
    b.minX = Math.min(b.minX, p.x);
    b.minY = Math.min(b.minY, p.y);
    b.maxX = Math.max(b.maxX, p.x);
    b.maxY = Math.max(b.maxY, p.y);
  }
  return b;
}

function frameFor(side: Side, room: Room, clear: number): Frame {
  const b = boundsOf(room);
  const w = b.maxX - b.minX;
  const d = b.maxY - b.minY;
  switch (side) {
    case 'n':
      return {
        side,
        start: { x: b.minX + clear, y: b.minY + clear },
        dir: { x: 1, y: 0 },
        normal: { x: 0, y: 1 },
        rot: 0,
        length: Math.max(0, w - clear * 2),
        depth: d,
      };
    case 's':
      return {
        side,
        start: { x: b.maxX - clear, y: b.maxY - clear },
        dir: { x: -1, y: 0 },
        normal: { x: 0, y: -1 },
        rot: Math.PI,
        length: Math.max(0, w - clear * 2),
        depth: d,
      };
    case 'w':
      return {
        side,
        start: { x: b.minX + clear, y: b.maxY - clear },
        dir: { x: 0, y: -1 },
        normal: { x: 1, y: 0 },
        rot: Math.PI / 2,
        length: Math.max(0, d - clear * 2),
        depth: w,
      };
    default:
      return {
        side,
        start: { x: b.maxX - clear, y: b.minY + clear },
        dir: { x: 0, y: 1 },
        normal: { x: -1, y: 0 },
        rot: -Math.PI / 2,
        length: Math.max(0, d - clear * 2),
        depth: w,
      };
  }
}

function longSide(room: Room): Side {
  const b = boundsOf(room);
  return b.maxY - b.minY >= b.maxX - b.minX ? 'w' : 'n';
}

/** Longest wall that is not busy with door swings. */
function bestFrame(floor: Floor, room: Room): Frame {
  const doors = doorCentres(floor);
  let best = frameFor(longSide(room), room, 0.18);
  let bestScore = -Infinity;
  for (const side of ['n', 's', 'e', 'w'] as Side[]) {
    const frame = frameFor(side, room, 0.18);
    let busy = 0;
    const end = { x: frame.start.x + frame.dir.x * frame.length, y: frame.start.y + frame.dir.y * frame.length };
    for (const door of doors) {
      const dx = end.x - frame.start.x;
      const dy = end.y - frame.start.y;
      const len2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((door.x - frame.start.x) * dx + (door.y - frame.start.y) * dy) / len2));
      const px = frame.start.x + dx * t;
      const py = frame.start.y + dy * t;
      if (Math.hypot(door.x - px, door.y - py) < 0.9) busy++;
    }
    const score = frame.length - busy * 3.2;
    if (score > bestScore) {
      bestScore = score;
      best = frame;
    }
  }
  return best;
}

function opposite(side: Side): Side {
  return side === 'n' ? 's' : side === 's' ? 'n' : side === 'e' ? 'w' : 'e';
}

interface Ctx {
  room: Room;
  placed: FurniturePiece[];
  seq: number;
  /** Minimum distance from a door centre a piece must keep, metres. */
  clearance: number;
}

function footprint(piece: FurniturePiece): Rect {
  const c = Math.abs(Math.cos(piece.rot));
  const s = Math.abs(Math.sin(piece.rot));
  const halfX = (piece.w * c + piece.d * s) / 2;
  const halfY = (piece.w * s + piece.d * c) / 2;
  return { minX: piece.x - halfX, maxX: piece.x + halfX, minY: piece.y - halfY, maxY: piece.y + halfY };
}

function overlaps(a: Rect, b: Rect, margin = 0.06): boolean {
  return (
    a.minX < b.maxX + margin &&
    a.maxX > b.minX - margin &&
    a.minY < b.maxY + margin &&
    a.maxY > b.minY - margin
  );
}

function doorCentres(floor: Floor): Vec2[] {
  const out: Vec2[] = [];
  for (const wall of floor.walls) {
    const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) || 1;
    for (const opening of wall.openings) {
      if (opening.kind === 'window') continue;
      const t = (opening.offset + opening.width / 2) / length;
      out.push({ x: wall.a.x + (wall.b.x - wall.a.x) * t, y: wall.a.y + (wall.b.y - wall.a.y) * t });
    }
  }
  return out;
}

function makeCtx(room: Room, clearance = 0.62): Ctx {
  return { room, placed: [], seq: 0, clearance };
}

function add(
  ctx: Ctx,
  doors: Vec2[],
  kind: FurnitureKind,
  x: number,
  y: number,
  rot: number,
  options: { w?: number; d?: number; elevation?: number; ignoreDoors?: boolean } = {},
): FurniturePiece | null {
  const spec = FURNITURE_SPECS[kind];
  const piece: FurniturePiece = {
    id: `${ctx.room.id}-${kind}-${ctx.seq++}`,
    kind,
    x,
    y,
    rot,
    w: options.w ?? spec.w,
    d: options.d ?? spec.d,
    h: spec.h,
    elevation: options.elevation ?? spec.elevation ?? 0,
  };
  const box = footprint(piece);
  // Keep the piece inside the room polygon (corners are enough for the
  // orthogonal-ish rooms people draw with this tool).
  const corners: Vec2[] = [
    { x: box.minX, y: box.minY },
    { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY },
    { x: box.minX, y: box.maxY },
    { x, y },
  ];
  if (!corners.every((p) => pointInPolygon(p, ctx.room.points))) return null;
  if (piece.kind !== 'rug' && !options.ignoreDoors) {
    for (const door of doors) {
      if (Math.hypot(door.x - x, door.y - y) < Math.max(piece.w, piece.d) / 2 + ctx.clearance) return null;
    }
  }
  const stacked = piece.elevation > 0.2;
  for (const other of ctx.placed) {
    if (other.kind === 'rug' || piece.kind === 'rug' || stacked || other.elevation > 0.2) continue;
    if (overlaps(box, footprint(other))) return null;
  }
  ctx.placed.push(piece);
  return piece;
}

/** Place a piece by distance along the wall and distance out from it. */
function along(
  ctx: Ctx,
  doors: Vec2[],
  frame: Frame,
  kind: FurnitureKind,
  offset: number,
  out: number,
  options: { w?: number; d?: number; elevation?: number; ignoreDoors?: boolean } = {},
): FurniturePiece | null {
  const spec = FURNITURE_SPECS[kind];
  const w = options.w ?? spec.w;
  const d = options.d ?? spec.d;
  const x = frame.start.x + frame.dir.x * (offset + w / 2) + frame.normal.x * (out + d / 2);
  const y = frame.start.y + frame.dir.y * (offset + w / 2) + frame.normal.y * (out + d / 2);
  return add(ctx, doors, kind, x, y, frame.rot, { ...options, w, d });
}

function centreOf(room: Room): Vec2 {
  const b = boundsOf(room);
  return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
}

function roomKind(name: string): 'living' | 'bed' | 'kitchen' | 'bath' | 'office' | 'dining' | 'circulation' | 'generic' {
  const n = name.toLowerCase();
  if (/passage|hall|corridor|stair|lobby|entry|foyer/.test(n)) return 'circulation';
  if (/bath|toilet|wc|powder|shower/.test(n)) return 'bath';
  if (/kitchen|utility|laundry|pantry|service/.test(n)) return 'kitchen';
  if (/bed|nursery|guest/.test(n)) return 'bed';
  if (/office|study|desk|work|library/.test(n)) return 'office';
  if (/dining/.test(n) && !/living|lounge/.test(n)) return 'dining';
  if (/living|lounge|family|great|salon|recreation|media/.test(n)) return 'living';
  return 'generic';
}

function furnishLiving(ctx: Ctx, frame: Frame, doors: Vec2[], withDining: boolean): void {
  const { room } = ctx;
  const sofaW = Math.min(FURNITURE_SPECS.sofa.w, frame.length - 1.4);
  if (sofaW < 1.3) return;
  const offset = (frame.length - sofaW) / 2;
  const sofa = along(ctx, doors, frame, 'sofa', offset, 0.1, { w: sofaW });
  if (!sofa) return;
  along(ctx, doors, frame, 'lamp', offset - 0.66, 0.16);
  along(ctx, doors, frame, 'nightstand', offset + sofaW + 0.16, 0.16);

  const out = 0.1 + FURNITURE_SPECS.sofa.d + 0.55;
  const coffeeW = Math.min(1.05, frame.length - 1.8);
  if (coffeeW > 0.7) {
    along(ctx, doors, frame, 'rug', offset - 0.3, out - 0.5, {
      w: Math.min(frame.length - 0.8, 3.0),
      d: 1.9,
      ignoreDoors: true,
    });
    along(ctx, doors, frame, 'coffee', offset + (sofaW - coffeeW) / 2, out, { w: coffeeW });
  }

  // TV on the opposite wall, on a low sideboard, lined up with the sofa.
  const normalDepth = frame.depth;
  if (!withDining && normalDepth > 3.6) {
    const back = frameFor(opposite(frame.side), room, 0.12);
    const mirror = back.length - (offset + sofaW / 2);
    const cabinetW = Math.min(1.8, back.length - 1.0);
    if (cabinetW > 0.9) {
      const cab = along(ctx, doors, back, 'cabinet', mirror - cabinetW / 2, 0.02, {
        w: cabinetW,
        d: 0.44,
      });
      if (cab) {
        along(ctx, doors, back, 'tv', mirror - 0.64, 0.06, { w: 1.28, d: 0.14, elevation: 0.9 });
      }
    }
  }

  // Tall corner planting, kept out of the walking path.
  const corner = frameFor('e', room, 0.42);
  along(ctx, doors, corner, 'plant', corner.length - 0.6, 0.1);

  if (withDining && frame.length > 5.6) {
    const c = centreOf(room);
    const tableX = c.x + frame.normal.x * (frame.depth * 0.24);
    const tableY = c.y + frame.normal.y * (frame.depth * 0.24);
    add(ctx, doors, 'dining', tableX, tableY, frame.rot);
    placeSeats(ctx, doors, frame, tableX, tableY);
  }
}

/** Four chairs around a 1.6 × 0.92 table, long axis along the wall. */
function placeSeats(ctx: Ctx, doors: Vec2[], frame: Frame, tableX: number, tableY: number): void {
  const long = FURNITURE_SPECS.dining.w / 2 + FURNITURE_SPECS.chair.w / 2 + 0.1;
  const short = FURNITURE_SPECS.dining.d / 2 + FURNITURE_SPECS.chair.d / 2 + 0.08;
  const seats: Array<[number, number, number]> = [
    [long, 0, -Math.PI / 2],
    [-long, 0, Math.PI / 2],
    [0, short, Math.PI],
    [0, -short, 0],
  ];
  for (const [sx, sy, rot] of seats) {
    add(
      ctx,
      doors,
      'chair',
      tableX + frame.dir.x * sx + frame.normal.x * sy,
      tableY + frame.dir.y * sx + frame.normal.y * sy,
      frame.rot + rot,
    );
  }
}

function furnishBedroom(ctx: Ctx, frame: Frame, doors: Vec2[]): void {
  const { room } = ctx;
  const bedW = Math.min(FURNITURE_SPECS.bed.w, frame.length - 0.9);
  if (bedW < 1.2) return;
  const offset = (frame.length - bedW) / 2;
  const bed = along(ctx, doors, frame, 'bed', offset, 0.06, { w: bedW });
  if (!bed) return;
  const nsLeft = offset - 0.5 - 0.12;
  const nsRight = offset + bedW + 0.12;
  along(ctx, doors, frame, 'nightstand', nsLeft, 0.08);
  along(ctx, doors, frame, 'nightstand', nsRight, 0.08);
  along(ctx, doors, frame, 'lamp', nsRight + 0.12, 0.12, { w: 0.26, d: 0.26, elevation: 0.54 });

  const side = frameFor('e', room, 0.14);
  along(ctx, doors, side, 'bookcase', 0.2, 0.02);
  const foot = frameFor(opposite(frame.side), room, 0.5);
  along(ctx, doors, foot, 'rug', foot.length - 2.2, 0.35, { w: 1.9, d: 1.25, ignoreDoors: true });
  const home = frameFor('w', room, 0.35);
  along(ctx, doors, home, 'plant', home.length - 0.9, 0.1, { w: 0.5, d: 0.5 });
}

function furnishKitchen(ctx: Ctx, frame: Frame, doors: Vec2[]): void {
  const run: FurnitureKind[] = ['fridge', 'cabinet', 'stove', 'cabinet', 'sink', 'cabinet'];
  let cursor = 0.05;
  for (const kind of run) {
    const spec = FURNITURE_SPECS[kind];
    if (cursor + spec.w > frame.length - 0.05) break;
    const piece = along(ctx, doors, frame, kind, cursor, 0.01);
    if (piece) cursor += spec.w + 0.1;
    else cursor += 0.2;
  }

}

function furnishBath(ctx: Ctx, frame: Frame, doors: Vec2[]): void {
  if (frame.length > 2.6) along(ctx, doors, frame, 'bathtub', 0.12, 0.04, { w: Math.min(1.7, frame.length - 0.4) });
  along(ctx, doors, frame, 'toilet', frame.length - 0.75, 0.06);
  const side = frameFor('e', ctx.room, 0.2);
  along(ctx, doors, side, 'sink', 0.35, 0.02);
}

function furnishOffice(ctx: Ctx, frame: Frame, doors: Vec2[]): void {
  const deskW = Math.min(FURNITURE_SPECS.desk.w, frame.length - 0.6);
  if (deskW < 0.9) return;
  const offset = (frame.length - deskW) / 2;
  const desk = along(ctx, doors, frame, 'desk', offset, 0.02, { w: deskW });
  if (!desk) return;
  along(ctx, doors, frame, 'monitor', offset + deskW / 2 - 0.31, 0.16, {
    w: 0.62,
    d: 0.14,
    elevation: FURNITURE_SPECS.desk.h,
  });
  along(ctx, doors, frame, 'officeChair', offset + deskW / 2 - 0.3, 0.92);
  const side = frameFor('e', ctx.room, 0.1);
  along(ctx, doors, side, 'bookcase', 0.2, 0.02);
}

function furnishDining(ctx: Ctx, frame: Frame, doors: Vec2[]): void {
  const c = centreOf(ctx.room);
  const table = add(ctx, doors, 'dining', c.x, c.y, frame.rot);
  if (!table) return;
  placeSeats(ctx, doors, frame, c.x, c.y);
}

function furnishGeneric(ctx: Ctx, frame: Frame, doors: Vec2[]): void {
  const area = Math.abs(
    ctx.room.points.reduce((sum, p, i) => {
      const q = ctx.room.points[(i + 1) % ctx.room.points.length];
      return sum + (p.x * q.y - q.x * p.y);
    }, 0) / 2,
  );
  if (area > 18 && frame.length > 3.4) {
    const sofaW = Math.min(FURNITURE_SPECS.sofa.w, frame.length - 1.6);
    const offset = (frame.length - sofaW) / 2;
    const sofa = along(ctx, doors, frame, 'sofa', offset, 0.1, { w: sofaW });
    if (sofa) {
      along(ctx, doors, frame, 'coffee', offset + (sofaW - 1.05) / 2, 1.55);
      along(ctx, doors, frame, 'rug', offset - 0.2, 0.9, {
        w: Math.min(frame.length - 0.7, 2.7),
        d: 1.9,
        ignoreDoors: true,
      });
    }
    along(ctx, doors, frame, 'plant', Math.max(0.1, frame.length - 0.75), 0.12);
  } else if (area > 9) {
    along(ctx, doors, frame, 'rug', Math.max(0.2, (frame.length - 1.8) / 2), 0.9, {
      w: Math.min(1.8, frame.length - 0.6),
      d: 1.2,
      ignoreDoors: true,
    });
    along(ctx, doors, frame, 'plant', 0.3, 0.12);
  } else {
    along(ctx, doors, frame, 'plant', Math.max(0.1, frame.length - 0.7), 0.12);
  }
}

const CACHE = new WeakMap<Floor, FurniturePiece[]>();

/**
 * Dress a floor. Pure and cheap enough to re-run on every edit; the result is
 * memoised by object identity, so both the plan and the 3D scene reuse it.
 */
export function furnishFloor(floor: Floor): FurniturePiece[] {
  const hit = CACHE.get(floor);
  if (hit) return hit;
  const pieces = computeFurnishing(floor);
  CACHE.set(floor, pieces);
  return pieces;
}

function computeFurnishing(floor: Floor): FurniturePiece[] {
  const doors = doorCentres(floor);
  const out: FurniturePiece[] = [];
  for (const room of floor.rooms) {
    const kind = roomKind(room.name);
    if (kind === 'circulation') continue;
    const frame = bestFrame(floor, room);
    if (frame.length < 1.4) continue;
    const ctx = makeCtx(room, kind === 'bath' ? 0.3 : 0.62);
    const withDining = /dining/i.test(room.name) && /living|lounge|family|great/i.test(room.name);
    switch (kind) {
      case 'living':
        furnishLiving(ctx, frame, doors, withDining);
        break;
      case 'bed':
        furnishBedroom(ctx, frame, doors);
        break;
      case 'kitchen':
        furnishKitchen(ctx, frame, doors);
        break;
      case 'bath':
        furnishBath(ctx, frame, doors);
        break;
      case 'office':
        furnishOffice(ctx, frame, doors);
        break;
      case 'dining':
        furnishDining(ctx, frame, doors);
        break;
      default:
        furnishGeneric(ctx, frame, doors);
    }
    out.push(...ctx.placed);
  }
  return out;
}
