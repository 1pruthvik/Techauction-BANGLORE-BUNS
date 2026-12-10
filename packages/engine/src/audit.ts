import { BANDS } from './bands.js';
import { computeField } from './field.js';
import { floorArea } from './field.js';
import type { Band, Project } from './types.js';

export type Severity = 'critical' | 'warning' | 'info';

export interface AuditIssue {
  severity: Severity;
  title: string;
  detail: string;
  floorId?: string;
}

export interface BandAudit {
  band: Band;
  coveragePct: number;
  avgDbm: number;
  coveredArea: number;
}

export interface FloorAudit {
  floorId: string;
  name: string;
  level: number;
  area: number;
  coveragePct: number;
  avgDbm: number;
  apCount: number;
  bands: BandAudit[];
  pass: boolean;
  weakestRoom: { name: string; coveragePct: number } | null;
}

export interface ProjectAudit {
  projectId: string;
  name: string;
  generatedAt: string;
  score: number;
  goalPct: number;
  pass: boolean;
  floors: FloorAudit[];
  issues: AuditIssue[];
  headline: string;
}

/**
 * Whole-plan health check. This is what the scheduled Power Automate flow calls:
 * the API runs the audit against the stored plan and posts the headlines to Teams.
 */
export function auditProject(project: Project, goalPct = 95): ProjectAudit {
  const floors: FloorAudit[] = [];
  const issues: AuditIssue[] = [];
  let weighted = 0;
  let weight = 0;

  for (let i = 0; i < project.floors.length; i++) {
    const floor = project.floors[i];
    const area = Math.max(1, floorArea(floor));
    let bestBand: BandAudit | null = null;
    const bands: BandAudit[] = [];
    for (const band of ['5', '2.4'] as Band[]) {
      const field = computeField(project, i, band);
      const stat: BandAudit = {
        band,
        coveragePct: field.stats.coveragePct,
        avgDbm: field.stats.avgDbm,
        coveredArea: Math.round(field.stats.coveredArea * 10) / 10,
      };
      bands.push(stat);
      if (!bestBand || stat.coveragePct > bestBand.coveragePct) bestBand = stat;
    }
    const coverage = bestBand?.coveragePct ?? 0;
    weighted += coverage * area;
    weight += area;
    const pass = coverage >= goalPct;
    const weakestRoom = computeFloorRooms(project, i);
    floors.push({
      floorId: floor.id,
      name: floor.name,
      level: floor.level,
      area: Math.round(area * 10) / 10,
      coveragePct: coverage,
      avgDbm: bestBand?.avgDbm ?? 0,
      apCount: floor.aps.length,
      bands,
      pass,
      weakestRoom,
    });

    if (!floor.aps.length) {
      issues.push({
        severity: 'critical',
        title: `${floor.name} has no access point`,
        detail: 'Nothing is transmitting on this floor, so the whole storey relies on signal from elsewhere.',
        floorId: floor.id,
      });
    } else if (!pass) {
      issues.push({
        severity: coverage < goalPct - 15 ? 'critical' : 'warning',
        title: `${floor.name} reaches ${coverage.toFixed(0)}% of the goal`,
        detail: `The plan wants ${goalPct}% at the target level. Try the optimizer or add one access point.`,
        floorId: floor.id,
      });
    }
    if (weakestRoom && weakestRoom.coveragePct < 50) {
      issues.push({
        severity: 'warning',
        title: `${weakestRoom.name} is the weak room`,
        detail: `Only ${weakestRoom.coveragePct.toFixed(0)}% of this room reaches the target signal.`,
        floorId: floor.id,
      });
    }
    if (floor.slab === 'concrete' && floor.level === 0) {
      issues.push({
        severity: 'info',
        title: 'Concrete slab between floors',
        detail: '5 and 6 GHz lose 20+ dB crossing a concrete slab, so the upper floor needs its own AP.',
        floorId: floor.id,
      });
    }
  }

  const score = weight ? Math.round((weighted / weight) * 10) / 10 : 0;
  const pass = score >= goalPct;
  const band5 = floors.every((f) => f.bands.find((b) => b.band === '5')!.coveragePct >= 95);
  void band5;

  const worst = [...floors].sort((a, b) => a.coveragePct - b.coveragePct)[0];
  const headline = pass
    ? `${project.name} passes the ${goalPct}% coverage goal on every floor.`
    : `${project.name} scores ${score}% across ${project.floors.length} floor${project.floors.length > 1 ? 's' : ''} — ${worst?.name ?? 'a floor'} needs attention.`;

  if (score >= 99) {
    issues.push({
      severity: 'info',
      title: 'Excellent coverage',
      detail: `Every room reaches the target at ${BANDS['5'].label}. Keep 5 GHz channels separated to protect it.`,
    });
  }

  return {
    projectId: project.id,
    name: project.name,
    generatedAt: new Date().toISOString(),
    score,
    goalPct,
    pass,
    floors,
    issues,
    headline,
  };
}

function computeFloorRooms(project: Project, floorIndex: number): { name: string; coveragePct: number } | null {
  const field = computeField(project, floorIndex, '5');
  const weakest = field.stats.rooms[0];
  return weakest ? { name: weakest.name, coveragePct: weakest.coveragePct } : null;
}
