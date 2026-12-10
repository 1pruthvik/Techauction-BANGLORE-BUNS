import { Injectable, signal } from '@angular/core';
import type { AutoBandResult, Band, Field, Project } from './engine';

export interface ComputeResult {
  field: Field;
  auto: AutoBandResult | null;
  baseline: Field | null;
  elapsedMs: number;
}

interface WorkerResponse extends ComputeResult {
  id: number;
  error?: string;
}

/** Runs the shared RF engine off the main thread so dragging an AP stays at 60 fps. */
@Injectable({ providedIn: 'root' })
export class ComputeService {
  readonly supported = signal(true);
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: ComputeResult) => void; reject: (e: Error) => void }>();

  constructor() {
    try {
      this.worker = new Worker(new URL('./compute.worker', import.meta.url), { type: 'module' });
      this.worker.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
        const res = event.data;
        const entry = this.pending.get(res.id);
        if (!entry) return;
        this.pending.delete(res.id);
        if (res.error) entry.reject(new Error(res.error));
        else entry.resolve({ field: res.field, auto: res.auto, baseline: res.baseline, elapsedMs: res.elapsedMs });
      });
      this.worker.addEventListener('error', (err) => {
        console.warn('Coverage worker failed, falling back to the main thread', err);
        this.supported.set(false);
        this.worker = null;
        for (const [, entry] of this.pending) entry.reject(new Error('worker failed'));
        this.pending.clear();
      });
    } catch (err) {
      console.warn('Worker unavailable, computing on the main thread', err);
      this.supported.set(false);
    }
  }

  async compute(
    project: Project,
    floorIndex: number,
    band: Band,
    options: { cellSize?: number; wantAuto?: boolean; wantBaseline?: boolean },
  ): Promise<ComputeResult> {
    const id = ++this.seq;
    if (this.worker) {
      return new Promise<ComputeResult>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        this.worker!.postMessage({
          id,
          project,
          floorIndex,
          band,
          cellSize: options.cellSize,
          wantAuto: Boolean(options.wantAuto),
          wantBaseline: Boolean(options.wantBaseline),
        });
      });
    }
    // Fallback: same engine, main thread.
    const { autoBandMap, computeField } = await import('./engine');
    const started = performance.now();
    const field = computeField(project, floorIndex, band, { cellSize: options.cellSize });
    const auto = options.wantAuto ? autoBandMap(project, floorIndex) : null;
    let baseline: Field | null = null;
    if (options.wantBaseline && project.baseline?.aps?.length) {
      const bp: Project = {
        ...project,
        floors: project.floors.map((floor) => ({
          ...floor,
          aps: project.baseline!.aps.filter((ap) => ap.floorId === floor.id),
        })),
      };
      baseline = computeField(bp, floorIndex, band, { cellSize: options.cellSize, includePerAp: false });
    }
    return { field, auto, baseline, elapsedMs: Math.round(performance.now() - started) };
  }
}
