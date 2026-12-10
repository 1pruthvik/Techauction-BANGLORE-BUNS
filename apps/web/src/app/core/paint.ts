import {
  BANDS,
  EMPTY,
  QUALITY_BANDS,
  estimateThroughput,
  overlapMap,
  sinrMap,
  type AutoBandResult,
  type Band,
  type Field,
  type Project,
  type ViewKind,
} from './engine';

export const AP_PALETTE = ['#2ff0a8', '#6aa9ff', '#b48bff', '#ffd166', '#ff8a3d', '#5ee6ff', '#ff5d73', '#9ef01a'];

export const SIGNAL_STOPS: Array<[number, string]> = [
  [-95, '#5b1b33'],
  [-86, '#c42a4b'],
  [-78, '#ff5d73'],
  [-70, '#ff8a3d'],
  [-66, '#ffd166'],
  [-60, '#c6ef5a'],
  [-52, '#9ef01a'],
  [-46, '#2ff0a8'],
  [-36, '#8fffe0'],
];

const SPEED_STOPS: Array<[number, string]> = [
  [0, '#5b1b33'],
  [40, '#ff5d73'],
  [120, '#ff8a3d'],
  [240, '#ffd166'],
  [420, '#9ef01a'],
  [700, '#2ff0a8'],
  [1100, '#8fffe0'],
];

const SINR_STOPS: Array<[number, string]> = [
  [0, '#5b1b33'],
  [6, '#ff5d73'],
  [14, '#ff8a3d'],
  [21, '#ffd166'],
  [28, '#c6ef5a'],
  [35, '#2ff0a8'],
  [42, '#8fffe0'],
];

const CHANGE_STOPS: Array<[number, string]> = [
  [-20, '#ff3d5e'],
  [-8, '#ff8a3d'],
  [-2, '#ffd166'],
  [0, '#5a6b7d'],
  [2, '#c6ef5a'],
  [8, '#2ff0a8'],
  [18, '#8fffe0'],
];

const OVERLAP_STOPS: Array<[number, string]> = [
  [0, '#4a5b6d'],
  [1, '#ffd166'],
  [2, '#ff8a3d'],
  [3, '#ff5d73'],
  [5, '#b3123f'],
];

const BAND_TINT: Record<Band, string> = { '2.4': '#5ee6ff', '5': '#6aa9ff', '6': '#b48bff' };

type RGB = [number, number, number];

function hexToRgb(hex: string): RGB {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

const stopCache = new Map<string, Array<[number, RGB]>>();

function stops(key: string, list: Array<[number, string]>): Array<[number, RGB]> {
  let parsed = stopCache.get(key);
  if (!parsed) {
    parsed = list.map(([v, c]) => [v, hexToRgb(c)]);
    stopCache.set(key, parsed);
  }
  return parsed;
}

function interpolate(table: Array<[number, RGB]>, value: number): RGB {
  if (value <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    if (value <= table[i][0]) {
      const [v0, c0] = table[i - 1];
      const [v1, c1] = table[i];
      const t = (value - v0) / (v1 - v0 || 1);
      return [c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t];
    }
  }
  return table[table.length - 1][1];
}

export interface PaintInput {
  field: Field;
  project: Project;
  view: ViewKind;
  auto?: AutoBandResult | null;
  baseline?: Field | null;
}

export interface PaintedField {
  canvas: HTMLCanvasElement;
  x0: number;
  y0: number;
  cell: number;
  cols: number;
  rows: number;
}

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

/**
 * Render a field into an RGBA canvas at one pixel per cell, then upscale smoothly.
 * Used by the 2D map, the PNG export and the Three.js slab textures.
 */
export function paintField(input: PaintInput, scale = 1): PaintedField {
  const { field, view } = input;
  const { cols, rows } = field;
  const small = document.createElement('canvas');
  small.width = cols;
  small.height = rows;
  const ctx = small.getContext('2d', { willReadFrequently: true })!;
  const image = ctx.createImageData(cols, rows);
  const data = image.data;

  const sinr = view === 'interference' ? sinrMap(input.project, field) : null;
  const overlap = view === 'overlap' ? overlapMap(field, input.project.settings.overlapMargin, input.project.settings.roamThreshold) : null;
  const base = input.baseline ?? null;
  const apIndex = new Map(field.apIds.map((id, i) => [id, i]));

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const idx = row * cols + col;
      const p = idx * 4;
      const inside = field.interior[idx] === 1;
      if (!inside) {
        data[p + 3] = 0;
        continue;
      }
      const value = field.best[idx];
      const has = value > EMPTY + 1;
      let rgb: RGB = [90, 107, 125];
      let alpha = 0;

      switch (view) {
        case 'signal': {
          if (!has) break;
          rgb = interpolate(stops('signal', SIGNAL_STOPS), value);
          alpha = 0.86;
          break;
        }
        case 'auto': {
          const band = input.auto?.band[idx] ?? null;
          if (!band) break;
          rgb = hexToRgb(BAND_TINT[band]);
          const dbm = input.auto?.dbm[idx] ?? value;
          alpha = 0.22 + 0.62 * clamp01((dbm + 88) / 42);
          break;
        }
        case 'speed': {
          if (!has) break;
          const mbps = estimateThroughput(value, 80);
          rgb = interpolate(stops('speed', SPEED_STOPS), mbps);
          alpha = 0.86;
          break;
        }
        case 'roaming': {
          if (!has || field.bestAp[idx] < 0) break;
          rgb = hexToRgb(AP_PALETTE[field.bestAp[idx] % AP_PALETTE.length]);
          alpha = 0.5 + 0.32 * clamp01((value + 90) / 45);
          break;
        }
        case 'overlap': {
          if (!overlap) break;
          const count = overlap[idx];
          if (!count) break;
          rgb = interpolate(stops('overlap', OVERLAP_STOPS), count);
          alpha = 0.18 + Math.min(0.62, count * 0.18);
          break;
        }
        case 'interference': {
          if (!sinr) break;
          const s = sinr[idx];
          if (!Number.isFinite(s)) break;
          rgb = interpolate(stops('sinr', SINR_STOPS), s);
          alpha = 0.84;
          break;
        }
        case 'change': {
          if (!base || !has) break;
          const before = base.best[idx];
          if (before <= EMPTY + 1) break;
          const delta = value - before;
          if (Math.abs(delta) < 0.8) {
            rgb = [90, 107, 125];
            alpha = 0.12;
            break;
          }
          rgb = interpolate(stops('change', CHANGE_STOPS), delta);
          alpha = 0.2 + 0.6 * clamp01(Math.abs(delta) / 16);
          break;
        }
      }

      data[p] = rgb[0];
      data[p + 1] = rgb[1];
      data[p + 2] = rgb[2];
      data[p + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(image, 0, 0);
  if (scale === 1) return { canvas: small, x0: field.x0, y0: field.y0, cell: field.cell, cols, rows };

  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(cols * scale));
  out.height = Math.max(1, Math.round(rows * scale));
  const octx = out.getContext('2d')!;
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(small, 0, 0, out.width, out.height);
  return { canvas: out, x0: field.x0, y0: field.y0, cell: field.cell, cols, rows };
}

export interface LegendEntry {
  label: string;
  color: string;
  hint?: string;
}

export interface Legend {
  title: string;
  entries: LegendEntry[];
  note?: string;
}

export function legendFor(input: PaintInput): Legend {
  const target = input.project.settings.targetDbm;
  switch (input.view) {
    case 'signal':
      return {
        title: 'Signal strength',
        entries: [...QUALITY_BANDS].reverse().map((b) => ({
          label: b.label,
          color: b.color,
          hint: b.key === 'unusable' ? `< ${b.min} dBm` : `${b.min} dBm and up`,
        })),
        note: `Target ${target} dBm`,
      };
    case 'auto':
      return {
        title: 'Most likely band',
        entries: (['6', '5', '2.4'] as Band[]).map((band) => ({
          label: BANDS[band].label,
          color: BAND_TINT[band],
          hint: band === '6' ? 'near the AP' : band === '5' ? 'mid-range' : 'through walls',
        })),
        note: 'Band steering picks per spot',
      };
    case 'speed':
      return {
        title: 'Estimated throughput',
        entries: [
          { label: '1000+ Mb/s', color: '#8fffe0' },
          { label: '500 Mb/s', color: '#2ff0a8' },
          { label: '250 Mb/s', color: '#ffd166' },
          { label: '80 Mb/s', color: '#ff8a3d' },
          { label: 'Under 20', color: '#ff5d73' },
        ],
        note: '80 MHz client, planning estimate',
      };
    case 'roaming':
      return {
        title: 'Serving access point',
        entries: input.field.apIds.slice(0, 8).map((id, i) => ({
          label: input.project.floors.flatMap((f) => f.aps).find((a) => a.id === id)?.name ?? `AP ${i + 1}`,
          color: AP_PALETTE[i % AP_PALETTE.length],
        })),
      };
    case 'overlap':
      return {
        title: 'Competing access points',
        entries: [
          { label: '1 — only one', color: '#ffd166' },
          { label: '2 — two compete', color: '#ff8a3d' },
          { label: '3+ — congested', color: '#ff5d73' },
        ],
        note: `Within ${input.project.settings.overlapMargin} dB, above ${input.project.settings.roamThreshold} dBm`,
      };
    case 'interference':
      return {
        title: 'Signal to interference (SINR)',
        entries: [
          { label: 'Fastest', color: '#8fffe0', hint: '39 dB+' },
          { label: 'Very fast', color: '#2ff0a8', hint: '34 dB' },
          { label: 'Fast', color: '#ffd166', hint: '27 dB' },
          { label: 'Medium', color: '#ff8a3d', hint: '21 dB' },
          { label: 'Slow', color: '#ff5d73', hint: '9 dB' },
        ],
        note: 'Serving AP vs same-channel neighbours',
      };
    case 'change':
      return {
        title: 'Change vs today',
        entries: [
          { label: 'Much better', color: '#8fffe0' },
          { label: 'Better', color: '#2ff0a8' },
          { label: 'No change', color: '#5a6b7d' },
          { label: 'Worse', color: '#ff8a3d' },
          { label: 'Much worse', color: '#ff5d73' },
        ],
        note: input.baseline ? input.project.baseline?.label ?? 'Baseline plan' : 'No baseline captured',
      };
  }
}

export function formatDbm(dbm: number | null | undefined): string {
  if (dbm === null || dbm === undefined || !Number.isFinite(dbm)) return '—';
  return `${Math.round(dbm)} dBm`;
}

export function formatArea(area: number, units: 'metric' | 'imperial' = 'metric'): string {
  if (units === 'imperial') return `${Math.round(area * 10.7639)} ft²`;
  return `${area.toFixed(1)} m²`;
}

export function formatDistance(m: number, units: 'metric' | 'imperial' = 'metric'): string {
  if (units === 'imperial') return `${(m * 3.28084).toFixed(1)} ft`;
  return `${m.toFixed(m < 10 ? 2 : 1)} m`;
}

export function roomTint(index: number, alpha = 0.06): string {
  const palette = ['142,173,210', '222,184,121', '158,156,203', '151,187,173', '215,154,154', '168,198,134'];
  return `rgba(${palette[index % palette.length]},${alpha})`;
}
