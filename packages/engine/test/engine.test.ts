import { describe, expect, it } from 'vitest';
import {
  BANDS,
  DEFAULT_SETTINGS,
  WALL_MATERIALS,
  blankProject,
  calibrate,
  computeField,
  planChannels,
  prepare,
  sampleAt,
  sampleProject,
  optimize,
  slabLossAt,
  freeSpaceLoss,
  estimateThroughput,
  channelsFor,
  channelsOverlap,
  coverageOutline,
  isoLoops,
  rangeArea,
  rangeOutline,
} from '../src/index';
import type { Band, Project, Room } from '../src/index';

function roomPoly(x1: number, y1: number, x2: number, y2: number): Room {
  return {
    id: 'r1',
    name: 'Room',
    points: [
      { x: x1, y: y1 },
      { x: x2, y: y1 },
      { x: x2, y: y2 },
      { x: x1, y: y2 },
    ],
  };
}

function simpleProject(band: Band, txPower = 23): Project {
  const p = blankProject('test');
  p.cellSize = 0.25;
  p.floors[0].rooms = [roomPoly(0, 0, 20, 20)];
  p.floors[0].aps = [
    {
      id: 'ap1',
      name: 'AP',
      kind: 'router',
      floorId: p.floors[0].id,
      x: 10,
      y: 10,
      height: 1.2,
      radios: [{ band, channel: 36, width: 80, txPower }],
    },
  ];
  return p;
}

describe('material tables', () => {
  it('pins the published wall losses', () => {
    expect(WALL_MATERIALS.drywall.loss).toEqual({ '2.4': 2.9, '5': 2.4, '6': 1.4 });
    expect(WALL_MATERIALS.concrete.loss).toEqual({ '2.4': 14.7, '5': 26.5, '6': 29.9 });
    expect(WALL_MATERIALS['low-e-glass'].loss).toEqual({ '2.4': 23.5, '5': 29.9, '6': 29.8 });
    expect(WALL_MATERIALS.metal.loss['5']).toBe(40);
  });

  it('matches the free-space reference at 1 m and 10 m', () => {
    expect(BANDS['5'].pl1m).toBeCloseTo(47.3, 1);
    const p = simpleProject('5');
    // The reference formula is the free-space case; the shipped default is 2.7.
    p.settings.calibration.pathLossExponent = 2;
    const prepared = prepare(p);
    const at1 = sampleAt(prepared, 0, 11, 10, '5').dbm;
    const at10 = sampleAt(prepared, 0, 10, 20, '5').dbm;
    expect(at1).toBeGreaterThan(-26);
    expect(at10).toBeCloseTo(23 - 47.3 - 20 * Math.log10(10), 0);
    expect(at1 - at10).toBeCloseTo(20, 0);
    expect(freeSpaceLoss(2.437) - BANDS['2.4'].pl1m).toBeLessThan(0.1);
  });

  it('charges a concrete wall its table loss at each band', () => {
    for (const band of ['2.4', '5', '6'] as Band[]) {
      const open = simpleProject(band);
      const walled = simpleProject(band);
      walled.floors[0].walls = [
        {
          id: 'w1',
          a: { x: 9, y: 0 },
          b: { x: 9, y: 20 },
          material: 'concrete',
          thickness: 0.2,
          height: 2.8,
          openings: [],
        },
      ];
      const a = sampleAt(prepare(open), 0, 8, 10, band).dbm;
      const b = sampleAt(prepare(walled), 0, 8, 10, band).dbm;
      expect(a - b).toBeCloseTo(WALL_MATERIALS.concrete.loss[band], 0);
    }
  });

  it('charges the slab loss through a floor, and less through a stairwell', () => {
    const p = sampleProject('slab-test');
    const withStair = computeField(p, 1, '5');
    const noStair = sampleProject('slab-test-2');
    noStair.floors[1].stairwells = [];
    const without = computeField(noStair, 1, '5');
    // The stairwell is a shortcut: it should not make the whole floor worse.
    expect(withStair.stats.avgDbm).toBeGreaterThanOrEqual(without.stats.avgDbm - 1);
    expect(slabLossAt('concrete', '5', 0)).toBeCloseTo(20.2, 1);
    expect(slabLossAt('concrete', '5', 75)).toBeCloseTo(23.4, 1);
    expect(slabLossAt('timber', '2.4', 60)).toBeCloseTo(3.4, 1);
  });
});

describe('raster and summaries', () => {
  it('covers the sample home coherently', () => {
    const p = sampleProject();
    const field = computeField(p, 0, '5');
    expect(field.stats.area).toBeGreaterThan(90);
    expect(field.stats.area).toBeLessThan(115);
    expect(field.stats.coveragePct).toBeGreaterThan(40);
    expect(field.stats.coveragePct).toBeLessThanOrEqual(100);
    expect(field.stats.rooms.length).toBeGreaterThanOrEqual(5);
    expect(field.cols * field.rows).toBeLessThan(300_000);
    expect(field.best.length).toBe(field.cols * field.rows);
    const interior = field.interior.reduce((s, v) => s + v, 0);
    expect(interior).toBeGreaterThan(1000);
  });

  it('makes 2.4 GHz reach further through brick than 6 GHz', () => {
    const p = simpleProject('2.4');
    const wall = {
      id: 'w',
      a: { x: 14, y: 0 },
      b: { x: 14, y: 20 },
      material: 'brick' as const,
      thickness: 0.24,
      height: 2.8,
      openings: [],
    };
    p.floors[0].walls = [wall];
    const at24 = sampleAt(prepare(p), 0, 17, 10, '2.4').dbm;
    const p6 = structuredClone(p);
    p6.floors[0].aps[0].radios = [{ band: '6', channel: 37, width: 160, txPower: 18 }];
    const at6 = sampleAt(prepare(p6), 0, 17, 10, '6').dbm;
    expect(at24).toBeGreaterThan(at6);
  });

  it('reports the weakest and strongest cell inside the rooms', () => {
    const field = computeField(sampleProject(), 0, '5');
    expect(field.stats.weakest).toBeTruthy();
    expect(field.stats.strongest).toBeTruthy();
    expect(field.stats.strongest!.x).toBeGreaterThanOrEqual(0);
    expect(field.stats.strongest!.x).toBeLessThanOrEqual(12.6);
  });
});

describe('optimizer', () => {
  it('adds an access point that improves coverage', () => {
    const p = sampleProject('opt-test');
    p.floors = [p.floors[0]];
    p.floors[0].aps[0].locked = true;
    const before = computeField(p, 0, '5').stats.coveragePct;
    const result = optimize(p, { floorIndex: 0, band: '5', mode: 'add-one' });
    expect(result.afterPct).toBeGreaterThanOrEqual(before);
    expect(result.added.length).toBeLessThanOrEqual(1);
    expect(result.elapsedMs).toBeLessThan(20_000);
  });

  it('moves the router when it is unlocked', () => {
    const p = sampleProject('opt-move');
    p.floors = [p.floors[0]];
    p.floors[0].aps[0].locked = false;
    p.floors[0].aps[0].x = 0.4;
    p.floors[0].aps[0].y = 0.4;
    const result = optimize(p, { floorIndex: 0, band: '5', mode: 'best-spot' });
    expect(result.moves.length).toBe(1);
    expect(result.afterPct).toBeGreaterThanOrEqual(result.beforePct);
  });
});

describe('channels', () => {
  it('separates three 2.4 GHz radios that hear each other', () => {
    const p = simpleProject('2.4');
    p.floors[0].rooms = [roomPoly(0, 0, 20, 20)];
    p.floors[0].aps = [
      { ...p.floors[0].aps[0], id: 'a', x: 8, y: 10, radios: [{ band: '2.4', channel: 1, width: 20, txPower: 20 }] },
      { ...p.floors[0].aps[0], id: 'b', x: 10, y: 10, radios: [{ band: '2.4', channel: 1, width: 20, txPower: 20 }] },
      { ...p.floors[0].aps[0], id: 'c', x: 12, y: 10, radios: [{ band: '2.4', channel: 1, width: 20, txPower: 20 }] },
    ];
    const plan = planChannels(p);
    const chosen = plan.plans.map((x) => x.suggested);
    expect(new Set(chosen).size).toBe(3);
    expect(plan.conflictsAfter).toBe(0);
  });

  it('knows which channels overlap and which are legal', () => {
    expect(channelsOverlap('5', 36, 80, 44, 80)).toBe(true);
    expect(channelsOverlap('5', 36, 20, 44, 20)).toBe(false);
    expect(channelsFor('US', '2.4', 20)).toContain(1);
    expect(channelsFor('US', '2.4', 20)).toContain(11);
    expect(channelsFor('US', '5', 80, false).every((c) => c < 52 || c > 64)).toBe(true);
  });
});

describe('calibration', () => {
  it('recovers a synthetic offset and wall factor', () => {
    const p = sampleProject('cal-test');
    const field = computeField(p, 0, '5');
    const readings = [];
    for (let i = 0; i < 8; i++) {
      const x = 1 + i * 1.3;
      const y = 2 + (i % 3) * 2.2;
      const pred = sampleAt(prepare(p), 0, x, y, '5').dbm;
      readings.push({ floorId: p.floors[0].id, x, y, band: '5' as Band, dbm: pred - 4, name: `P${i}` });
    }
    const result = calibrate(p, readings);
    const fit = result.bands.find((b) => b.band === '5')!;
    expect(Math.abs(fit.offset - 4)).toBeLessThan(3.5);
    expect(result.after.rmse).toBeLessThanOrEqual(result.before.rmse + 0.2);
    expect(Math.abs(fit.offset)).toBeGreaterThan(1);
  });
});

describe('speed model', () => {
  it('scales with signal and width', () => {
    expect(estimateThroughput(-40, 160)).toBeGreaterThan(estimateThroughput(-70, 160));
    expect(estimateThroughput(-35, 160)).toBeGreaterThan(estimateThroughput(-35, 20));
    expect(estimateThroughput(-100, 80)).toBe(0);
  });
});

describe('range geometry', () => {
  it('traces a known iso-line radius within a cell', () => {
    const cols = 40;
    const rows = 40;
    const cell = 0.5;
    const best = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = (c + 0.5) * cell;
        const y = (r + 0.5) * cell;
        // -30 dBm at 1 m, 20 dB/decade: -46 dBm lands on a 6.31 m radius.
        best[r * cols + c] = -30 - 20 * Math.log10(Math.max(1, Math.hypot(x - 7, y - 7)));
      }
    }
    const field = {
      floorId: 'f',
      band: '5',
      cell,
      x0: 0,
      y0: 0,
      cols,
      rows,
      best,
      bestAp: new Int32Array(cols * rows),
      interior: new Uint8Array(cols * rows).fill(1),
      apIds: ['ap'],
      perAp: [best],
      stats: {} as never,
    };
    const loops = isoLoops(field as never, -46);
    expect(loops).toHaveLength(1);
    const radius = Math.sqrt(loops[0].area / Math.PI);
    expect(Math.abs(radius - 6.31)).toBeLessThan(0.25);
  });

  it('matches the raster area it was derived from', () => {
    const project = sampleProject('outline-test');
    const field = computeField(project, 0, '5', { cellSize: 0.2 });
    const target = project.settings.targetDbm;
    let cells = 0;
    for (let i = 0; i < field.best.length; i++) {
      if (field.interior[i] === 1 && field.best[i] >= target) cells++;
    }
    const raster = cells * field.cell * field.cell;
    const outline = coverageOutline(field, target).reduce((sum, loop) => sum + loop.area, 0);
    expect(Math.abs(outline - raster) / raster).toBeLessThan(0.05);
  });

  it('draws one wall-aware envelope per access point', () => {
    const project = sampleProject('range-test');
    const field = computeField(project, 0, '5', { cellSize: 0.2 });
    const target = project.settings.targetDbm;
    field.apIds.forEach((_, index) => {
      const loops = rangeOutline(field, index, target);
      const area = loops.reduce((sum, loop) => sum + loop.area, 0);
      expect(Math.abs(area - rangeArea(field, index, target)) / Math.max(1, area)).toBeLessThan(0.05);
      expect(loops.length).toBeGreaterThan(0);
      expect(loops[0].points.length).toBeGreaterThan(8);
    });
  });
});
