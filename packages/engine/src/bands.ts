import type { Band, ChannelWidth, WallMaterial, SlabMaterial } from './types.js';

export interface BandMeta {
  band: Band;
  label: string;
  short: string;
  /** Midpoint frequency of the band in GHz — used for free-space loss. */
  midpointGhz: number;
  /** Free-space path loss at 1 m, dB. */
  pl1m: number;
  defaultEirp: number;
  /** Thermal noise floor in a 20 MHz channel, dBm. */
  noise20: number;
  color: string;
  wavelength: string;
  blurb: string;
}

const C = 299_792_458;

export function freeSpaceLoss(freqGhz: number, distanceM = 1): number {
  const f = freqGhz * 1e9;
  return 20 * Math.log10((4 * Math.PI * distanceM * f) / C);
}

export const BANDS: Record<Band, BandMeta> = {
  '2.4': {
    band: '2.4',
    label: '2.4 GHz',
    short: '2.4',
    midpointGhz: 2.437,
    pl1m: round1(freeSpaceLoss(2.437)),
    defaultEirp: 20,
    noise20: -90.97,
    color: '#5ee6ff',
    wavelength: '12.3 cm',
    blurb: 'Reaches furthest through walls, lowest top speed.',
  },
  '5': {
    band: '5',
    label: '5 GHz',
    short: '5',
    midpointGhz: 5.523,
    pl1m: round1(freeSpaceLoss(5.523)),
    defaultEirp: 23,
    noise20: -90.97,
    color: '#7c9dff',
    wavelength: '5.4 cm',
    blurb: 'The everyday band: fast, and still crosses a room or two.',
  },
  '6': {
    band: '6',
    label: '6 GHz',
    short: '6',
    midpointGhz: 6.525,
    pl1m: round1(freeSpaceLoss(6.525)),
    defaultEirp: 18,
    noise20: -90.97,
    color: '#b48bff',
    wavelength: '4.6 cm',
    blurb: 'Fastest and cleanest, but stopped by almost any wall.',
  },
};

function round1(n: number) {
  return Math.round(n * 10) / 10;
}

export interface MaterialMeta {
  key: WallMaterial;
  label: string;
  /** dB at 2.4 / 5 / 6 GHz, normal incidence. */
  loss: Record<Band, number>;
  color: string;
  thickness: number;
  note: string;
}

/**
 * Wall losses derived from the layered-slab method of ITU-R P.2040-4, averaged over
 * each band and over TE/TM polarisation. Pinned by `materials.test.ts`.
 */
export const WALL_MATERIALS: Record<WallMaterial, MaterialMeta> = {
  drywall: {
    key: 'drywall',
    label: 'Drywall stud wall',
    loss: { '2.4': 2.9, '5': 2.4, '6': 1.4 },
    color: '#8fa3b8',
    thickness: 0.12,
    note: 'Plasterboard on 89 mm studs. Thin plaster is nearly transparent at 2.4 GHz, and the two sheets interfere constructively at 6 GHz, so it loses less there.',
  },
  brick: {
    key: 'brick',
    label: 'Brick veneer',
    loss: { '2.4': 6.6, '5': 9.0, '6': 9.9 },
    color: '#c17a5c',
    thickness: 0.24,
    note: '90 mm brick, air gap, OSB and plasterboard. The most common wall between neighbouring flats in Bengaluru.',
  },
  concrete: {
    key: 'concrete',
    label: 'Concrete wall',
    loss: { '2.4': 14.7, '5': 26.5, '6': 29.9 },
    color: '#a9b1bd',
    thickness: 0.2,
    note: '200 mm poured concrete. Casts the hard shadows you see in the heatmap.',
  },
  'reinforced-concrete': {
    key: 'reinforced-concrete',
    label: 'Reinforced concrete',
    loss: { '2.4': 17.0, '5': 26.0, '6': 30.0 },
    color: '#8d939c',
    thickness: 0.25,
    note: 'Raft or shear wall with a steel mesh. Effectively a wall to 5 and 6 GHz.',
  },
  glass: {
    key: 'glass',
    label: 'Double glazing',
    loss: { '2.4': 0.5, '5': 6.1, '6': 8.3 },
    color: '#7fd4e8',
    thickness: 0.02,
    note: '3 mm glass · 13 mm air · 3 mm glass. Nearly invisible at 2.4 GHz because the panes are tiny against a 12 cm wavelength.',
  },
  'low-e-glass': {
    key: 'low-e-glass',
    label: 'Low-E window',
    loss: { '2.4': 23.5, '5': 29.9, '6': 29.8 },
    color: '#4a9fb5',
    thickness: 0.02,
    note: 'A metallised coating on modern windows. Blocks Wi-Fi almost like a metal door — a very common cause of dead rooms.',
  },
  wood: {
    key: 'wood',
    label: 'Wooden door',
    loss: { '2.4': 0.7, '5': 1.8, '6': 2.1 },
    color: '#b98252',
    thickness: 0.05,
    note: '44 mm solid-core door. Lighter than most people expect.',
  },
  metal: {
    key: 'metal',
    label: 'Metal / steel door',
    loss: { '2.4': 40, '5': 40, '6': 40 },
    color: '#6b7280',
    thickness: 0.04,
    note: 'Capped at 40 dB: real signal leaks around frames, but nothing useful gets through.',
  },
};

export const WALL_MATERIAL_LIST = Object.values(WALL_MATERIALS);

export interface SlabMeta {
  key: SlabMaterial;
  label: string;
  /** dB at 2.4 / 5 / 6 GHz at 0°, 60° and 75° from vertical. */
  loss: Record<Band, [number, number, number]>;
  color: string;
  note: string;
}

/**
 * Floor/ceiling losses. Paths to another storey meet the slab at an angle, and the
 * loss grows with it; we interpolate the published 0/60/75° values and cap at 75°.
 */
export const SLAB_MATERIALS: Record<SlabMaterial, SlabMeta> = {
  timber: {
    key: 'timber',
    label: 'Timber joist floor',
    loss: { '2.4': [2.5, 3.4, 5.4], '5': [2.7, 4.2, 6.6], '6': [3.1, 4.0, 6.4] },
    color: '#b98252',
    note: 'OSB, joist cavity and plasterboard. People upstairs usually get a usable signal.',
  },
  concrete: {
    key: 'concrete',
    label: 'Concrete slab',
    loss: { '2.4': [11.5, 12.4, 13.6], '5': [20.2, 22.0, 23.4], '6': [22.8, 24.7, 26.2] },
    color: '#a9b1bd',
    note: '150 mm slab between flats. 5 and 6 GHz rarely survive it without an AP upstairs.',
  },
  none: {
    key: 'none',
    label: 'Open / no slab',
    loss: { '2.4': [0, 0, 0], '5': [0, 0, 0], '6': [0, 0, 0] },
    color: '#2c3442',
    note: 'An open void or a stairwell with no ceiling in between.',
  },
};

/** Slab loss (dB) at an incidence angle from vertical, in degrees. */
export function slabLossAt(slab: SlabMaterial, band: Band, angleDeg: number): number {
  const table = SLAB_MATERIALS[slab]?.loss[band] ?? [0, 0, 0];
  const a = Math.min(75, Math.max(0, angleDeg));
  if (a <= 60) return lerp(table[0], table[1], a / 60);
  return lerp(table[1], table[2], (a - 60) / 15);
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * Math.min(1, Math.max(0, t));
}

/** Sanity range for the path-loss exponent used by calibration. */
export const N_RANGE: [number, number] = [1.8, 3.2];
export const WALL_FACTOR_RANGE: [number, number] = [0.4, 1.8];

export interface ChannelRegion {
  band: Band;
  start20: number;
  step: number;
  ranges: [number, number][];
  dfsRanges: [number, number][];
  maxChannel: number;
}

const REGIONS = {
  US: {
    '2.4': { start20: 1, step: 4, ranges: [[2400, 2483.5]], dfsRanges: [], maxChannel: 11 },
    '5': {
      start20: 36,
      step: 4,
      ranges: [
        [5150, 5350],
        [5470, 5850],
      ],
      dfsRanges: [
        [5250, 5350],
        [5470, 5725],
      ],
      maxChannel: 165,
    },
    '6': { start20: 1, step: 4, ranges: [[5925, 7125]], dfsRanges: [], maxChannel: 233 },
  },
  EU: {
    '2.4': { start20: 1, step: 4, ranges: [[2400, 2483.5]], dfsRanges: [], maxChannel: 13 },
    '5': {
      start20: 36,
      step: 4,
      ranges: [
        [5150, 5350],
        [5470, 5725],
      ],
      dfsRanges: [
        [5250, 5350],
        [5470, 5725],
      ],
      maxChannel: 140,
    },
    '6': { start20: 1, step: 4, ranges: [[5945, 6425]], dfsRanges: [], maxChannel: 93 },
  },
} as const;

export type Region = keyof typeof REGIONS;

/** Channel centre frequency in MHz. */
export function channelFreq(band: Band, channel: number): number {
  if (band === '2.4') return 2407 + 5 * channel;
  if (band === '5') return 5000 + 5 * channel;
  return 5950 + 5 * channel;
}

/** Channel numbers allowed at a width in a region. */
export function channelsFor(region: Region, band: Band, width: ChannelWidth, dfs = true): number[] {
  const spec = REGIONS[region][band];
  const out: number[] = [];
  if (band === '2.4' && width === 160) return out;
  for (let c = spec.start20; c <= spec.maxChannel; c += width / 20) {
    const centre = channelFreq(band, c);
    const low = centre - width / 2;
    const high = centre + width / 2;
    const inside = spec.ranges.some(([a, b]) => low >= a && high <= b);
    if (!inside) continue;
    if (!dfs && spec.dfsRanges.some(([a, b]) => low < b && high > a)) continue;
    out.push(c);
  }
  return out;
}

export function needsDfs(region: Region, band: Band, channel: number, width: ChannelWidth): boolean {
  const spec = REGIONS[region][band];
  const centre = channelFreq(band, channel);
  const low = centre - width / 2;
  const high = centre + width / 2;
  return spec.dfsRanges.some(([a, b]) => low < b && high > a);
}

/** True when two channel spans share spectrum. */
export function channelsOverlap(band: Band, c1: number, w1: number, c2: number, w2: number): boolean {
  const a = channelFreq(band, c1);
  const b = channelFreq(band, c2);
  return Math.abs(a - b) < (w1 + w2) / 2;
}

/** Thermal noise floor for a channel width, dBm. */
export function noiseFloor(width: number, noiseFigure = 10): number {
  return -173.98 + 10 * Math.log10(width * 1e6) + noiseFigure;
}

/** SINR needed for each WLAN rate class (20 MHz, 10 dB NF). */
export const SINR_RATES = [
  { key: 'fastest', label: 'Fastest', sinr: 39, rate: 'MCS 11 · 1024-QAM', color: '#2ff0a8' },
  { key: 'very-fast', label: 'Very fast', sinr: 34, color: '#9ef01a', rate: 'MCS 9 · 256-QAM' },
  { key: 'fast', label: 'Fast', sinr: 27, color: '#ffd166', rate: 'MCS 7 · 64-QAM' },
  { key: 'medium', label: 'Medium', sinr: 21, rate: 'MCS 4 · 16-QAM', color: '#ff8a3d' },
  { key: 'slow', label: 'Slow', sinr: 9, rate: 'MCS 0 · BPSK', color: '#ff4d6d' },
] as const;

export function rateClass(sinr: number) {
  return SINR_RATES.find((r) => sinr >= r.sinr) ?? null;
}

/**
 * Best-effort throughput estimate: an effective MCS ladder calibrated to a 2x2
 * client, scaled by channel width, then capped by the device and WAN.
 * It is an estimate for planning, not a speed test.
 */
const MCS_LADDER: [number, number][] = [
  [-82, 8],
  [-78, 20],
  [-74, 40],
  [-70, 62],
  [-66, 90],
  [-62, 130],
  [-58, 190],
  [-54, 250],
  [-50, 320],
];

export function estimateThroughput(dbm: number, width: ChannelWidth = 80, deviceCap = 940): number {
  if (dbm <= -95) return 0;
  let mcs = 2;
  for (const [threshold, mbps] of MCS_LADDER) if (dbm >= threshold) mcs = mbps;
  const widthGain = width === 20 ? 0.35 : width === 40 ? 0.6 : width === 80 ? 1 : 1.45;
  return Math.round(Math.min(deviceCap, mcs * widthGain));
}

export function bandOrder(bands: Band[]): Band[] {
  const order: Band[] = ['6', '5', '2.4'];
  return order.filter((b) => bands.includes(b));
}
