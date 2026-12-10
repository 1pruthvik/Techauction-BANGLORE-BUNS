import { Injectable, Logger, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { notifications } from '../common/metrics';
import type { ProjectAudit } from '@signalforge/engine';

export interface AlertFact {
  title: string;
  value: string;
}

export interface AlertEvent {
  event: 'audit.passed' | 'audit.failed' | 'test' | 'deploy' | 'plan.shared';
  title: string;
  message: string;
  facts?: AlertFact[];
  link?: string;
}

/**
 * Power Automate delivery.
 *
 * The flow is a "When an HTTP request is received" trigger; the API posts an Adaptive
 * Card so the same payload works for Teams, Outlook and Power Automate mobile.
 */
@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name);

  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}

  get configured(): boolean {
    return Boolean(this.config.get<string | null>('powerAutomateUrl')) && this.config.get<boolean>('powerAutomateEnabled') !== false;
  }

  async send(event: AlertEvent): Promise<{ delivered: boolean; reason: string }> {
    const url = this.config.get<string | null>('powerAutomateUrl');
    if (!url || !this.config.get<boolean>('powerAutomateEnabled')) {
      notifications.inc({ status: 'skipped' });
      return { delivered: false, reason: 'POWER_AUTOMATE_WEBHOOK_URL is not configured' };
    }
    const payload = this.buildPayload(event);
    let lastError = '';
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          notifications.inc({ status: 'delivered' });
          this.logger.log(`Power Automate accepted "${event.event}" (${res.status})`);
          return { delivered: true, reason: `HTTP ${res.status}` };
        }
        lastError = `HTTP ${res.status}`;
        if (res.status < 500 && res.status !== 429) break;
      } catch (err) {
        lastError = (err as Error).message;
      }
      await new Promise((r) => setTimeout(r, attempt * 400));
    }
    notifications.inc({ status: 'failed' });
    this.logger.warn(`Power Automate delivery failed: ${lastError}`);
    return { delivered: false, reason: lastError || 'delivery failed' };
  }

  async coverageReport(audit: ProjectAudit): Promise<{ delivered: boolean; reason: string }> {
    const failing = audit.floors.filter((f) => !f.pass);
    return this.send({
      event: audit.pass ? 'audit.passed' : 'audit.failed',
      title: audit.pass ? '✅ Coverage audit passed' : '⚠️ Coverage audit needs attention',
      message: audit.headline,
      facts: [
        { title: 'Plan', value: audit.name },
        { title: 'Score', value: `${audit.score}% (goal ${audit.goalPct}%)` },
        ...audit.floors.map((f) => ({ title: f.name, value: `${f.coveragePct}% · ${f.apCount} AP` })),
        ...(failing.length ? [{ title: 'Action', value: 'Open SignalForge → Optimize → Add one AP' }] : []),
      ],
      link: this.config.get<string>('publicAppUrl') ?? undefined,
    });
  }

  buildPayload(event: AlertEvent) {
    return {
      type: 'message',
      text: `${event.title} — ${event.message}`,
      attachments: [
        {
          contentType: 'application/vnd.microsoft.card.adaptive',
          contentUrl: null,
          content: {
            $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
            type: 'AdaptiveCard',
            version: '1.4',
            body: [
              { type: 'TextBlock', size: 'Large', weight: 'Bolder', text: event.title, wrap: true },
              { type: 'TextBlock', text: event.message, wrap: true, spacing: 'Small' },
              {
                type: 'FactSet',
                facts: (event.facts ?? []).map((f) => ({ title: f.title, value: f.value })),
              },
              { type: 'TextBlock', text: 'Sent by SignalForge · NestJS + AWS + Power Automate', isSubtle: true, size: 'Small', wrap: true },
            ],
            ...(event.link
              ? {
                  actions: [{ type: 'Action.OpenUrl', title: 'Open SignalForge', url: event.link }],
                }
              : {}),
          },
        },
      ],
      signalforge: {
        event: event.event,
        title: event.title,
        message: event.message,
        facts: event.facts ?? [],
        sentAt: new Date().toISOString(),
      },
    };
  }

  test(message = 'This is a test alert from SignalForge. If you can read this in Teams, the flow works.') {
    return this.send({
      event: 'test',
      title: '🔔 SignalForge test alert',
      message,
      facts: [
        { title: 'API', value: 'NestJS' },
        { title: 'Cache', value: 'Redis' },
        { title: 'Metrics', value: 'Prometheus' },
      ],
    });
  }
}
