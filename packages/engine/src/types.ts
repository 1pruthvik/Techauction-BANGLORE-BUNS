/**
 * SignalForge domain model.
 *
 * The model is deliberately plain JSON: the same document is produced by the Angular
 * editor, sent to the NestJS API, cached in Redis and audited by Power Automate flows.
 */

export type Band = '2.4' | '5' | '6';

export type Vec2 = { x: number; y: number };

export type WallMaterial =
  | 'drywall'
  | 'brick'
  | 'concrete'
  | 'reinforced-concrete'
  | 'glass'
  | 'low-e-glass'
  | 'wood'
  | 'metal';

export type SlabMaterial = 'timber' | 'concrete' | 'none';

export type OpeningKind = 'door' | 'window' | 'arch';

/** A hole cut into a wall. `offset` is measured along the wall from point `a`, in metres. */
export interface Opening {
  id: string;
  kind: OpeningKind;
  offset: number;
  width: number;
}

export interface Wall {
  id: string;
  a: Vec2;
  b: Vec2;
  material: WallMaterial;
  /** Rendered / structural thickness in metres. */
  thickness: number;
  height: number;
  openings: Opening[];
}

export interface Room {
  id: string;
  name: string;
  points: Vec2[];
  color?: string;
}

/** A hole in a slab (stairwell, atrium): no floor to stand on, and no slab loss through it. */
export interface Stairwell {
  id: string;
  points: Vec2[];
}

export type ChannelWidth = 20 | 40 | 80 | 160;

export interface Radio {
  band: Band;
  /** Primary channel number, or null for auto. */
  channel: number | null;
  width: ChannelWidth;
  /** Conducted + antenna EIRP in dBm. */
  txPower: number;
}

export type ApKind = 'router' | 'ap' | 'mesh' | 'repeater';

export interface AccessPoint {
  id: string;
  name: string;
  kind: ApKind;
  floorId: string;
  x: number;
  y: number;
  /** Mounting height above the floor, metres. */
  height: number;
  /** Locked access points are never moved by the optimizer. */
  locked?: boolean;
  radios: Radio[];
  /** Per-device throughput ceiling, Mbps (null = unknown). */
  maxMbps?: number | null;
}

export interface SurveyPoint {
  id: string;
  name: string;
  floorId: string;
  x: number;
  y: number;
  band: Band;
  dbm: number;
  channel?: number | null;
  width?: ChannelWidth;
  device?: string;
  note?: string;
}

export interface NeighbourNetwork {
  id: string;
  ssid: string;
  band: Band;
  channel: number;
  width: ChannelWidth;
  dbm: number;
}

export interface Floor {
  id: string;
  name: string;
  /** 0 = ground, negative = basement. */
  level: number;
  /** Floor-to-ceiling height in metres. */
  storeyHeight: number;
  slab: SlabMaterial;
  walls: Wall[];
  rooms: Room[];
  stairwells: Stairwell[];
  aps: AccessPoint[];
  survey: SurveyPoint[];
}

export interface ModelCalibration {
  /** Multiplies predicted wall loss. */
  wallFactor: number;
  /** Path-loss exponent. */
  pathLossExponent: number;
  /** Per-band dB offset added to every prediction (device gain / model bias). */
  offsets: Record<Band, number>;
  /** Sources of the fit, for reproducibility. */
  fittedAt?: string;
  readings?: number;
  rmseBefore?: number;
  rmseAfter?: number;
}

export interface ModelSettings {
  targetDbm: number;
  overlapMargin: number;
  roamThreshold: number;
  noiseFigure: number;
  calibration: ModelCalibration;
  /** Band steering thresholds used by the Auto band view. */
  steering: { six: number; five: number };
}

export interface BaselineSnapshot {
  aps: AccessPoint[];
  label: string;
  capturedAt: string;
}

export interface Project {
  schemaVersion: 1;
  id: string;
  name: string;
  units: 'metric' | 'imperial';
  region: 'US' | 'EU';
  dfs: boolean;
  floors: Floor[];
  neighbours: NeighbourNetwork[];
  settings: ModelSettings;
  /** Raster cell size in metres. */
  cellSize: number;
  baseline?: BaselineSnapshot;
  createdAt: string;
  updatedAt: string;
}

export type ViewKind =
  | 'signal'
  | 'auto'
  | 'speed'
  | 'roaming'
  | 'overlap'
  | 'interference'
  | 'change';

export type QualityKey = 'excellent' | 'good' | 'fair' | 'weak' | 'unusable' | 'none';

export interface QualityBand {
  key: QualityKey;
  label: string;
  min: number;
  color: string;
  hint: string;
}

/** Signal quality bands shown in the legend and used by every summary. */
export const QUALITY_BANDS: QualityBand[] = [
  { key: 'excellent', label: 'Excellent', min: -55, color: '#2ff0a8', hint: '8K video, cloud gaming, instant sync' },
  { key: 'good', label: 'Good', min: -65, color: '#9ef01a', hint: '4K streaming and video calls anywhere' },
  { key: 'fair', label: 'Fair', min: -72, color: '#ffd166', hint: 'HD streaming, browsing, calls' },
  { key: 'weak', label: 'Weak', min: -80, color: '#ff8a3d', hint: 'Messaging and audio only' },
  { key: 'unusable', label: 'Unusable', min: -95, color: '#ff4d6d', hint: 'Drops, stalls, no association' },
];

export function qualityOf(dbm: number | null | undefined): QualityKey {
  if (dbm === null || dbm === undefined || !Number.isFinite(dbm)) return 'none';
  for (const band of QUALITY_BANDS) if (dbm >= band.min) return band.key;
  return 'unusable';
}

export interface RoomStat {
  roomId: string;
  name: string;
  area: number;
  coveragePct: number;
  avgDbm: number;
  minDbm: number;
}

export interface CoverageStats {
  area: number;
  coveredArea: number;
  coveragePct: number;
  targetDbm: number;
  avgDbm: number;
  minDbm: number;
  maxDbm: number;
  byQuality: Record<QualityKey, number>;
  weakest: Vec2 | null;
  strongest: Vec2 | null;
  rooms: RoomStat[];
}

export interface Field {
  floorId: string;
  band: Band;
  cell: number;
  /** World coordinates of the grid's top-left cell centre. */
  x0: number;
  y0: number;
  cols: number;
  rows: number;
  /** Strongest signal per cell, dBm; -999 means "no source reaches". */
  best: Float32Array;
  /** Index into `apIds` of the strongest source, -1 for none. */
  bestAp: Int32Array;
  /** 1 where the cell is inside a room and not inside a stairwell. */
  interior: Uint8Array;
  /** Index into `apIds` of a serving access point (nearest if none reaches). */
  apIds: string[];
  /** Signal from every access point, in `apIds` order. */
  perAp: Float32Array[];
  stats: CoverageStats;
}

export const EMPTY = -999;

export const DEFAULT_SETTINGS: ModelSettings = {
  targetDbm: -67,
  overlapMargin: 8,
  roamThreshold: -70,
  noiseFigure: 10,
  calibration: {
    wallFactor: 1,
    pathLossExponent: 2.7,
    offsets: { '2.4': 0, '5': 0, '6': 0 },
  },
  steering: { six: -70, five: -72 },
};

export const DEFAULT_CELL = 0.2;

/** Largest grid we will ever build (about 100 m x 100 m at 10 cm). */
export const MAX_CELLS = 300_000;

export function emptyFloor(id: string, name: string, level = 0): Floor {
  return {
    id,
    name,
    level,
    storeyHeight: 2.8,
    slab: 'concrete',
    walls: [],
    rooms: [],
    stairwells: [],
    aps: [],
    survey: [],
  };
}
