import { BANDS, channelFreq, channelsFor, channelsOverlap, needsDfs } from './bands.js';
import { apSignalAt, prepare } from './field.js';
import type { Band, ChannelWidth, Project } from './types.js';

export interface RadioPlan {
  apId: string;
  apName: string;
  floorId: string;
  band: Band;
  current: number | null;
  width: ChannelWidth;
  suggested: number | null;
  suggestedWidth: ChannelWidth;
  reason: string;
  /** Both APs hear each other above the -82 dBm carrier-sense level. */
  neighbours: string[];
}

export interface ChannelPlan {
  plans: RadioPlan[];
  conflictsBefore: number;
  conflictsAfter: number;
  note: string;
  bands: Partial<Record<Band, { assigned: number[]; available: number[] }>>;
}

const HEAR_DBM = -82;

function preferredWidth(band: Band, neighbours: number): ChannelWidth {
  if (band === '2.4') return 20;
  if (band === '6') return neighbours > 1 ? 80 : 160;
  return neighbours > 1 ? 40 : 80;
}

/** Greedy, explainable channel assignment for every radio in the plan. */
export function planChannels(project: Project): ChannelPlan {
  const prepared = prepare(project);
  const plans: RadioPlan[] = [];
  const bandsOut: ChannelPlan['bands'] = {};
  let conflictsBefore = 0;
  let conflictsAfter = 0;

  const radios = prepared.aps.flatMap((ap) =>
    ap.ap.radios.map((radio) => ({ ap, radio, band: radio.band })),
  );

  for (const band of ['2.4', '5', '6'] as Band[]) {
    const group = radios.filter((r) => r.band === band);
    if (!group.length) continue;

    const hear = new Map<string, Set<string>>();
    for (const r of group) hear.set(r.ap.ap.id, new Set());
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i];
        const b = group[j];
        const ab = apSignalAt(prepared, a.ap, b.ap.floorIndex, b.ap.x, b.ap.y, band);
        const ba = apSignalAt(prepared, b.ap, a.ap.floorIndex, a.ap.x, a.ap.y, band);
        if (Math.max(ab, ba) >= HEAR_DBM) {
          hear.get(a.ap.ap.id)!.add(b.ap.ap.id);
          hear.get(b.ap.ap.id)!.add(a.ap.ap.id);
        }
      }
    }

    const availableFor = (width: ChannelWidth) => channelsFor(project.region, band, width, project.dfs);

    const assigned = new Map<string, { channel: number; width: ChannelWidth }>();
    const order = [...group].sort((a, b) => (hear.get(b.ap.ap.id)?.size ?? 0) - (hear.get(a.ap.ap.id)?.size ?? 0));

    for (const entry of order) {
      const id = entry.ap.ap.id;
      const neighbours = [...(hear.get(id) ?? [])];
      const width = preferredWidth(band, neighbours.length);
      let list = availableFor(width);
      let useWidth = width;
      if (!list.length) {
        useWidth = 20;
        list = availableFor(20);
      }
      if (!list.length) continue;

      let bestChannel = list[0];
      let bestCost = Infinity;
      let bestMinDist = -1;
      for (const ch of list) {
        let cost = 0;
        let minDist = Infinity;
        for (const nid of neighbours) {
          const other = assigned.get(nid);
          if (!other) continue;
          const fa = channelFreq(band, ch);
          const fb = channelFreq(band, other.channel);
          const separation = Math.abs(fa - fb) - (useWidth + other.width) / 2;
          cost += separation < 0 ? 12 : separation < 20 ? 2.5 : 0;
          minDist = Math.min(minDist, Math.max(0, separation));
        }
        if (needsDfs(project.region, band, ch, useWidth)) cost += 0.8;
        if (cost < bestCost - 1e-9 || (Math.abs(cost - bestCost) < 1e-9 && minDist > bestMinDist)) {
          bestCost = cost;
          bestChannel = ch;
          bestMinDist = minDist;
        }
      }
      assigned.set(id, { channel: bestChannel, width: useWidth });
    }

    // Count conflicts before and after on this band.
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i];
        const b = group[j];
        if (!hear.get(a.ap.ap.id)?.has(b.ap.ap.id)) continue;
        const ca = a.radio.channel;
        const cb = b.radio.channel;
        if (ca !== null && cb !== null && channelsOverlap(band, ca, a.radio.width, cb, b.radio.width)) conflictsBefore++;
        const aa = assigned.get(a.ap.ap.id);
        const ab = assigned.get(b.ap.ap.id);
        if (aa && ab && channelsOverlap(band, aa.channel, aa.width, ab.channel, ab.width)) conflictsAfter++;
      }
    }

    for (const entry of group) {
      const a = assigned.get(entry.ap.ap.id);
      if (!a) continue;
      const neighbours = [...(hear.get(entry.ap.ap.id) ?? [])];
      const collides = neighbours.filter((nid) => {
        const other = assigned.get(nid);
        return other && channelsOverlap(band, a.channel, a.width, other.channel, other.width);
      });
      const current = entry.radio.channel;
      const reason = !neighbours.length
        ? 'No other access point hears this one — free to use the widest, fastest channel.'
        : collides.length
          ? `Shares spectrum with ${collides.length} nearby AP${collides.length > 1 ? 's' : ''}; no channel is fully free at this width.`
          : current === a.channel
            ? `Already clear of ${neighbours.length} neighbouring AP${neighbours.length > 1 ? 's' : ''}.`
            : `Separated from ${neighbours.length} neighbouring AP${neighbours.length > 1 ? 's' : ''}${needsDfs(project.region, band, a.channel, a.width) ? ' using a DFS channel' : ''}.`;
      plans.push({
        apId: entry.ap.ap.id,
        apName: entry.ap.ap.name,
        floorId: entry.ap.floor.id,
        band,
        current,
        width: entry.radio.width,
        suggested: a.channel,
        suggestedWidth: a.width,
        reason,
        neighbours: neighbours.map((nid) => prepared.aps.find((x) => x.ap.id === nid)?.ap.name ?? nid),
      });
    }
    bandsOut[band] = { assigned: [...assigned.values()].map((a) => a.channel), available: availableFor(20) };
  }

  const note = !plans.length
    ? 'No radios to plan yet — add an access point first.'
    : conflictsAfter === 0
      ? `No co-channel conflicts: every radio that hears another is on separate spectrum at ${BANDS['5'].label}.`
      : `Reduced co-channel conflicts from ${conflictsBefore} to ${conflictsAfter} pair${conflictsAfter === 1 ? '' : 's'}.`;

  return { plans, conflictsBefore, conflictsAfter, note, bands: bandsOut };
}

export interface ApplyChannelOptions {
  /** Only bands to apply; defaults to all. */
  bands?: Band[];
}

export function applyChannelPlan(project: Project, plan: ChannelPlan, opts: ApplyChannelOptions = {}): Project {
  const next = structuredClone(project);
  const bands = new Set(opts.bands ?? (['2.4', '5', '6'] as Band[]));
  for (const p of plan.plans) {
    if (!bands.has(p.band) || p.suggested === null) continue;
    const ap = next.floors.flatMap((f) => f.aps).find((a) => a.id === p.apId);
    const radio = ap?.radios.find((r) => r.band === p.band);
    if (radio) {
      radio.channel = p.suggested;
      radio.width = p.suggestedWidth;
    }
  }
  next.updatedAt = new Date().toISOString();
  return next;
}

function structuredClone<T>(v: T): T {
  if (typeof globalThis.structuredClone === 'function') return globalThis.structuredClone(v);
  return JSON.parse(JSON.stringify(v)) as T;
}
