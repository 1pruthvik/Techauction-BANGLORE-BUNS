import type { AccessPoint, Floor, Opening, Project, Room, Vec2, Wall, WallMaterial } from './types.js';
import { DEFAULT_SETTINGS } from './types.js';

let seq = 0;
const uid = (p: string) => `${p}-${(++seq).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

function wall(
  a: Vec2,
  b: Vec2,
  material: WallMaterial,
  openings: Array<{ kind: Opening['kind']; offset: number; width: number }> = [],
  thickness = material === 'brick' ? 0.24 : 0.12,
): Wall {
  return {
    id: uid('w'),
    a,
    b,
    material,
    thickness,
    height: 2.8,
    openings: openings.map((o) => ({ id: uid('o'), ...o })),
  };
}

function room(name: string, x1: number, y1: number, x2: number, y2: number, color?: string): Room {
  return {
    id: uid('r'),
    name,
    color,
    points: [
      { x: x1, y: y1 },
      { x: x2, y: y1 },
      { x: x2, y: y2 },
      { x: x1, y: y2 },
    ],
  };
}

function ap(
  name: string,
  floorId: string,
  x: number,
  y: number,
  kind: AccessPoint['kind'],
  options: Partial<AccessPoint> = {},
): AccessPoint {
  return {
    id: uid('ap'),
    name,
    kind,
    floorId,
    x,
    y,
    height: 1.2,
    radios: [
      { band: '2.4', channel: 6, width: 20, txPower: 20 },
      { band: '5', channel: 36, width: 80, txPower: 23 },
      { band: '6', channel: 37, width: 160, txPower: 18 },
    ],
    ...options,
  };
}

export function sampleGroundFloor(): Floor {
  const id = 'floor-ground';
  const walls: Wall[] = [
    wall({ x: 0, y: 0 }, { x: 12.6, y: 0 }, 'brick', [
      { kind: 'window', offset: 1.2, width: 2.4 },
      { kind: 'window', offset: 8.0, width: 0.9 },
    ]),
    wall({ x: 12.6, y: 0 }, { x: 12.6, y: 9 }, 'brick', [
      { kind: 'window', offset: 1.0, width: 1.2 },
      { kind: 'window', offset: 4.2, width: 1.8 },
    ]),
    wall({ x: 12.6, y: 9 }, { x: 0, y: 9 }, 'brick', [
      { kind: 'window', offset: 0.8, width: 1.8 },
      { kind: 'window', offset: 6.0, width: 3.2 },
    ]),
    wall({ x: 0, y: 9 }, { x: 0, y: 0 }, 'brick', [{ kind: 'window', offset: 2.0, width: 1.8 }]),
    wall({ x: 7.2, y: 0 }, { x: 7.2, y: 9 }, 'drywall', [
      { kind: 'door', offset: 0.7, width: 0.8 },
      { kind: 'arch', offset: 5.6, width: 1.3 },
    ]),
    wall({ x: 8.4, y: 3.6 }, { x: 8.4, y: 9 }, 'drywall', [{ kind: 'door', offset: 1.0, width: 0.9 }]),
    wall({ x: 7.2, y: 3.6 }, { x: 12.6, y: 3.6 }, 'concrete', [
      { kind: 'door', offset: 0.45, width: 0.8 },
      { kind: 'arch', offset: 3.6, width: 1.6 },
    ], 0.18),
    wall({ x: 9.3, y: 0 }, { x: 9.3, y: 3.6 }, 'drywall', [{ kind: 'door', offset: 2.6, width: 0.8 }]),
    wall({ x: 7.2, y: 1.8 }, { x: 9.3, y: 1.8 }, 'drywall'),
  ];

  const rooms: Room[] = [
    room('Living & dining', 0, 0, 7.2, 9, '#8eadd2'),
    room('Passage', 7.2, 3.6, 8.4, 9, '#b9c6d4'),
    room('Bedroom 1', 8.4, 3.6, 12.6, 9, '#97bbad'),
    room('Bath', 7.2, 1.8, 9.3, 3.6, '#7fd4e8'),
    room('Utility', 7.2, 0, 9.3, 1.8, '#deb879'),
    room('Bedroom 2', 9.3, 0, 12.6, 3.6, '#9e9ccb'),
  ];

  const router = ap('Living room router', id, 2.0, 7.4, 'router', {
    locked: true,
    name: 'Living room router',
    radios: [
      { band: '2.4', channel: 6, width: 20, txPower: 20 },
      { band: '5', channel: 36, width: 80, txPower: 23 },
      { band: '6', channel: 37, width: 160, txPower: 18 },
    ],
  });

  return {
    id,
    name: 'Ground floor',
    level: 0,
    storeyHeight: 2.8,
    slab: 'concrete',
    walls,
    rooms,
    stairwells: [],
    aps: [router],
    survey: [
      { id: uid('s'), name: 'Sofa', floorId: id, x: 2.4, y: 3.4, band: '5', dbm: -52, channel: 36, width: 80 },
      { id: uid('s'), name: 'Dining table', floorId: id, x: 5.6, y: 5.2, band: '5', dbm: -58, channel: 36, width: 80 },
      { id: uid('s'), name: 'Bedroom 1 desk', floorId: id, x: 11.0, y: 7.6, band: '5', dbm: -69, channel: 36, width: 80 },
      { id: uid('s'), name: 'Bedroom 2 corner', floorId: id, x: 11.6, y: 1.2, band: '5', dbm: -76, channel: 36, width: 80 },
    ],
  };
}

export function sampleUpperFloor(): Floor {
  const id = 'floor-upper';
  const walls: Wall[] = [
    wall({ x: 0, y: 0 }, { x: 12.6, y: 0 }, 'brick', [{ kind: 'window', offset: 2.0, width: 1.6 }]),
    wall({ x: 12.6, y: 0 }, { x: 12.6, y: 5 }, 'brick', [{ kind: 'window', offset: 1.4, width: 1.4 }]),
    wall({ x: 12.6, y: 5 }, { x: 0, y: 5 }, 'brick', [
      { kind: 'window', offset: 4.0, width: 2.0 },
      { kind: 'window', offset: 8.6, width: 1.4 },
    ]),
    wall({ x: 0, y: 5 }, { x: 0, y: 0 }, 'brick', [{ kind: 'window', offset: 2.4, width: 1.2 }]),
    wall({ x: 7.6, y: 0 }, { x: 7.6, y: 5 }, 'drywall', [{ kind: 'door', offset: 3.2, width: 0.9 }]),
  ];
  const rooms: Room[] = [
    room('Loft', 0, 0, 7.6, 5, '#a8c686'),
    room('Study', 7.6, 0, 12.6, 5, '#c8a2c8'),
  ];
  const mesh = ap('Loft mesh node', id, 6.6, 3.6, 'mesh', {
    name: 'Loft mesh node',
    height: 1.6,
    radios: [{ band: '5', channel: 44, width: 80, txPower: 21 }],
    maxMbps: 640,
  });
  return {
    id,
    name: 'Upper floor',
    level: 1,
    storeyHeight: 2.6,
    slab: 'timber',
    walls,
    rooms,
    stairwells: [
      {
        id: uid('st'),
        points: [
          { x: 5.4, y: 0.8 },
          { x: 6.8, y: 0.8 },
          { x: 6.8, y: 3.0 },
          { x: 5.4, y: 3.0 },
        ],
      },
    ],
    aps: [mesh],
    survey: [
      { id: uid('s'), name: 'Loft window', floorId: id, x: 2.0, y: 1.2, band: '5', dbm: -63, channel: 44, width: 80 },
      { id: uid('s'), name: 'Study corner', floorId: id, x: 11.6, y: 4.2, band: '5', dbm: -74, channel: 44, width: 80 },
    ],
  };
}

/** A realistic 102 m² two-storey plan, used for the first run and the screenshots. */
export function sampleProject(id = 'sample-indiranagar'): Project {
  const ground = sampleGroundFloor();
  const upper = sampleUpperFloor();
  const router = ground.aps[0];
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    id,
    name: 'Indiranagar duplex',
    units: 'metric',
    region: 'US',
    dfs: false,
    floors: [ground, upper],
    neighbours: [
      { id: uid('nb'), ssid: 'Airtel_Home_5G', band: '5', channel: 44, width: 80, dbm: -78 },
      { id: uid('nb'), ssid: 'Neighbour_2.4', band: '2.4', channel: 3, width: 20, dbm: -84 },
    ],
    settings: structuredCloneSafe(DEFAULT_SETTINGS),
    cellSize: 0.2,
    baseline: {
      label: 'Router where the cable enters',
      capturedAt: now,
      aps: [{ ...structuredCloneSafe(router), locked: true, x: 6.6, y: 8.2 }],
    },
    createdAt: now,
    updatedAt: now,
  };
}

function structuredCloneSafe<T>(v: T): T {
  if (typeof structuredClone === 'function') return structuredClone(v);
  return JSON.parse(JSON.stringify(v)) as T;
}

export function blankProject(name = 'New home'): Project {
  const now = new Date().toISOString();
  const ground: Floor = {
    id: 'floor-ground',
    name: 'Ground floor',
    level: 0,
    storeyHeight: 2.8,
    slab: 'concrete',
    walls: [],
    rooms: [],
    stairwells: [],
    aps: [],
    survey: [],
  };
  return {
    schemaVersion: 1,
    id: uid('project'),
    name,
    units: 'metric',
    region: 'US',
    dfs: false,
    floors: [ground],
    neighbours: [],
    settings: structuredCloneSafe(DEFAULT_SETTINGS),
    cellSize: 0.2,
    createdAt: now,
    updatedAt: now,
  };
}
