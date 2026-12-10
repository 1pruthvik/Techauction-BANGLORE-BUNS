/// <reference lib="webworker" />
import { autoBandMap, computeField, type AutoBandResult, type Band, type Field, type Project } from '@signalforge/engine';

interface ComputeRequest {
  id: number;
  project: Project;
  floorIndex: number;
  band: Band;
  cellSize?: number;
  wantAuto: boolean;
  wantBaseline: boolean;
}

function baselineProject(project: Project): Project | null {
  if (!project.baseline?.aps?.length) return null;
  return {
    ...project,
    floors: project.floors.map((floor) => ({
      ...floor,
      aps: project.baseline!.aps.filter((ap) => ap.floorId === floor.id).map((ap) => ({ ...ap })),
    })),
  };
}

addEventListener('message', (event: MessageEvent<ComputeRequest>) => {
  const req = event.data;
  try {
    const started = performance.now();
    const field = computeField(req.project, req.floorIndex, req.band, { cellSize: req.cellSize });
    let auto: AutoBandResult | null = null;
    if (req.wantAuto) auto = autoBandMap(req.project, req.floorIndex);
    let baseline: Field | null = null;
    if (req.wantBaseline) {
      const bp = baselineProject(req.project);
      if (bp) baseline = computeField(bp, req.floorIndex, req.band, { cellSize: req.cellSize, includePerAp: false });
    }
    const transfer: ArrayBuffer[] = [
      field.best.buffer,
      field.bestAp.buffer,
      field.interior.buffer,
      ...field.perAp.map((a) => a.buffer),
    ];
    if (auto) transfer.push(auto.dbm.buffer);
    if (baseline) transfer.push(baseline.best.buffer, baseline.bestAp.buffer, baseline.interior.buffer);
    (self as unknown as Worker).postMessage(
      { id: req.id, field, auto, baseline, elapsedMs: Math.round(performance.now() - started) },
      transfer,
    );
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: req.id, error: (err as Error).message });
  }
});
