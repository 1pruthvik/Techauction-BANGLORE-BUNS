import { Injectable, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { auditProject, type Project } from '@signalforge/engine';
import { AlertsService } from '../alerts/alerts.service';
import { ProjectsService } from '../projects/projects.service';
import { auditsRun } from '../common/metrics';

@Injectable()
export class AuditsService {
  constructor(
    @Inject(AlertsService) private readonly alerts: AlertsService,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  run(project: Project, goalPct: number, notify: boolean) {
    const audit = auditProject(project, goalPct);
    auditsRun.inc({ result: audit.pass ? 'pass' : 'fail' });
    return { audit, notification: notify ? this.alerts.coverageReport(audit) : null };
  }

  /** Scheduled Power Automate flow target: audit every saved plan in a workspace. */
  async sweep(workspace: string, goalPct: number, notify: boolean) {
    const summaries = await this.projects.list(workspace);
    const results = [];
    for (const summary of summaries) {
      const project = await this.projects.get(workspace, summary.id);
      const { audit } = this.run(project, goalPct, false);
      let notification: { delivered: boolean; reason: string } | null = null;
      if (notify && !audit.pass) notification = await this.alerts.coverageReport(audit);
      results.push({ id: summary.id, name: summary.name, score: audit.score, pass: audit.pass, headline: audit.headline, notification });
    }
    const passed = results.filter((r) => r.pass).length;
    return {
      workspace,
      goalPct,
      auditedAt: new Date().toISOString(),
      total: results.length,
      passed,
      failed: results.length - passed,
      results,
      summary: `${passed}/${results.length} plans pass the ${goalPct}% goal.`,
      defaultGoal: this.config.get<number>('auditGoalPct'),
    };
  }
}
