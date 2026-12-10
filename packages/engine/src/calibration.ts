import { BANDS, N_RANGE, WALL_FACTOR_RANGE } from './bands.js';
import { apSignalAt, prepare } from './field.js';
import type { Band, ModelCalibration, Project } from './types.js';

export interface Reading {
  floorId: string;
  x: number;
  y: number;
  band: Band;
  /** Measured signal, dBm. */
  dbm: number;
  /** Optionally attribute the reading to one access point. */
  apId?: string;
  name?: string;
}

export interface BandFit {
  band: Band;
  samples: number;
  used: number;
  offset: number;
  wallFactor: number;
  pathLossExponent: number;
  rmseBefore: number;
  rmseAfter: number;
  residuals: { name: string; measured: number; predicted: number; error: number }[];
  atLimit: boolean;
  note: string;
}

export interface CalibrationResult {
  bands: BandFit[];
  suggested: ModelCalibration;
  before: { rmse: number; samples: number };
  after: { rmse: number; samples: number };
  warnings: string[];
  summary: string;
}

function predictedDbm(project: Project, reading: Reading, band: Band, wallFactor: number, n: number): number | null {
  const floorIndex = project.floors.findIndex((f) => f.id === reading.floorId);
  if (floorIndex < 0) return null;
  const prepared = prepare(project);
  const cal = prepared.project.settings.calibration;
  const prev = { ...cal };
  prepared.project.settings.calibration = {
    ...cal,
    wallFactor,
    pathLossExponent: n,
    offsets: { '2.4': 0, '5': 0, '6': 0 },
  };
  let value: number | null = null;
  const candidates = reading.apId ? prepared.aps.filter((a) => a.ap.id === reading.apId) : prepared.aps;
  for (const ap of candidates) {
    const v = apSignalAt(prepared, ap, floorIndex, reading.x, reading.y, band);
    if (v > -900 && (value === null || v > value)) value = v;
  }
  prepared.project.settings.calibration = prev;
  return value;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function robustRmse(residuals: number[]): number {
  if (!residuals.length) return 0;
  const med = median(residuals);
  const kept = residuals.filter((r) => Math.abs(r - med) <= 12);
  const use = kept.length ? kept : residuals;
  return Math.sqrt(use.reduce((s, r) => s + r * r, 0) / use.length);
}

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

/** Fit wall loss, path-loss exponent and a per-band offset to real measurements. */
export function calibrate(project: Project, readings: Reading[]): CalibrationResult {
  const warnings: string[] = [];
  const bands: BandFit[] = [];
  const offsets: Record<Band, number> = { ...project.settings.calibration.offsets };
  let totalBefore = 0;
  let totalAfter = 0;
  let totalSamples = 0;
  const fittedN: number[] = [];
  const fittedW: number[] = [];

  for (const band of ['2.4', '5', '6'] as Band[]) {
    const set = readings.filter((r) => r.band === band && Number.isFinite(r.dbm));
    if (!set.length) continue;

    let best = { wallFactor: 1, n: 2, rmse: Infinity, residuals: [] as number[], preds: [] as number[] };
    const baseResiduals: number[] = [];
    const basePreds: number[] = [];
    for (const r of set) {
      const p = predictedDbm(project, r, band, project.settings.calibration.wallFactor, project.settings.calibration.pathLossExponent);
      if (p === null) continue;
      basePreds.push(p);
      baseResiduals.push(p - r.dbm);
    }
    const baseOffset = median(baseResiduals);
    const rmseBefore = robustRmse(baseResiduals);

    if (set.length >= 2) {
      for (let w = WALL_FACTOR_RANGE[0]; w <= WALL_FACTOR_RANGE[1] + 1e-9; w += 0.1) {
        for (let n = N_RANGE[0]; n <= N_RANGE[1] + 1e-9; n += 0.1) {
          const residuals: number[] = [];
          const preds: number[] = [];
          for (const r of set) {
            const p = predictedDbm(project, r, band, w, n);
            if (p === null) continue;
            preds.push(p);
            residuals.push(p - r.dbm);
          }
          const off = median(residuals);
          const score = robustRmse(residuals.map((v) => v - off));
          if (score < best.rmse - 1e-9) best = { wallFactor: w, n, rmse: score, residuals, preds };
        }
      }
    }

    const fitted = best.rmse < Infinity;
    const offset = fitted ? median(best.residuals) : baseOffset;
    const preds = fitted ? best.preds : basePreds;
    const residuals = fitted ? best.residuals : baseResiduals;
    const atLimit =
      fitted &&
      (Math.abs(best.wallFactor - WALL_FACTOR_RANGE[0]) < 0.05 ||
        Math.abs(best.wallFactor - WALL_FACTOR_RANGE[1]) < 0.05 ||
        Math.abs(best.n - N_RANGE[0]) < 0.05 ||
        Math.abs(best.n - N_RANGE[1]) < 0.05);

    const details = set.map((r, i) => ({
      name: r.name ?? `Reading ${i + 1}`,
      measured: round(r.dbm),
      predicted: preds[i] !== undefined ? round(preds[i] + offset) : 0,
      error: residuals[i] !== undefined ? round(residuals[i] - offset) : 0,
    }));

    offsets[band] = round(offset);
    fittedN.push(best.n);
    fittedW.push(best.wallFactor);
    totalBefore += rmseBefore ** 2 * set.length;
    totalAfter += (fitted ? best.rmse : rmseBefore) ** 2 * set.length;
    totalSamples += set.length;

    if (set.length < 3) warnings.push(`${BANDS[band].label}: ${set.length} reading${set.length === 1 ? '' : 's'} is too few to trust the fit — measure at least three spots.`);
    if (Math.abs(offset) > 20) warnings.push(`${BANDS[band].label}: the offset is ${round(offset)} dB. Check the band, the scale of the plan and the wall materials.`);
    if (atLimit) warnings.push(`${BANDS[band].label}: the fit hit the limit of what the model allows — the plan's scale or materials are probably off.`);

    bands.push({
      band,
      samples: set.length,
      used: fitted ? set.length : baseResiduals.length,
      offset: round(offset),
      wallFactor: round(best.wallFactor, 2),
      pathLossExponent: round(best.n, 2),
      rmseBefore: round(rmseBefore),
      rmseAfter: round(fitted ? best.rmse : rmseBefore),
      residuals: details,
      atLimit,
      note: fitted
        ? `Fade ${round(best.n, 2)} power, walls ×${round(best.wallFactor, 2)}, offset ${round(offset)} dB.`
        : 'Not enough readings to fit this band; the defaults are kept.',
    });
  }

  const n = fittedN.length ? median(fittedN) : project.settings.calibration.pathLossExponent;
  const wallFactor = fittedW.length ? median(fittedW) : project.settings.calibration.wallFactor;
  const suggested: ModelCalibration = {
    wallFactor: round(wallFactor, 2),
    pathLossExponent: round(n, 2),
    offsets,
    fittedAt: new Date().toISOString(),
    readings: totalSamples,
    rmseBefore: round(Math.sqrt(totalBefore / Math.max(1, totalSamples))),
    rmseAfter: round(Math.sqrt(totalAfter / Math.max(1, totalSamples))),
  };

  const beforeRmse = round(Math.sqrt(totalBefore / Math.max(1, totalSamples)));
  const afterRmse = round(Math.sqrt(totalAfter / Math.max(1, totalSamples)));
  const summary = totalSamples === 0
    ? 'Add a few measurements first — tap "Survey" on the map and enter the signal your phone shows.'
    : totalSamples < 3
      ? 'Only a couple of readings: the fit is a hint, not a calibration.'
      : `Fitted to ${totalSamples} readings: error ${beforeRmse} dB → ${afterRmse} dB (RMSE).`;

  return { bands, suggested, before: { rmse: beforeRmse, samples: totalSamples }, after: { rmse: afterRmse, samples: totalSamples }, warnings, summary };
}

/** Predicted signal for every band at a point, used by the survey UI. */
export function predictAt(project: Project, floorId: string, x: number, y: number): Partial<Record<Band, number>> {
  const floorIndex = project.floors.findIndex((f) => f.id === floorId);
  const out: Partial<Record<Band, number>> = {};
  if (floorIndex < 0) return out;
  const prepared = prepare(project);
  for (const band of ['2.4', '5', '6'] as Band[]) {
    let best = -999;
    for (const ap of prepared.aps) best = Math.max(best, apSignalAt(prepared, ap, floorIndex, x, y, band));
    if (best > -900) out[band] = round(best);
  }
  return out;
}
