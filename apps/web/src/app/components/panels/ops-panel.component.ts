import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ProjectStore } from '../../core/project.store';
import { ApiService } from '../../core/api.service';
import { IconComponent } from '../ui/icon.component';

interface StackItem {
  name: string;
  role: string;
  state: 'on' | 'warn' | 'off';
  detail: string;
}

@Component({
  selector: 'sf-ops-panel',
  standalone: true,
  imports: [IconComponent, DecimalPipe, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="card accent">
      <div class="card-head"><span class="eyebrow">Stack health</span>
        <span class="pill" [class.mint]="api.online()" [class.red]="!api.online()">
          <span class="dot"></span>{{ api.online() ? 'API online' : 'offline — local engine' }}
        </span>
      </div>
      <div class="col gap-2">
        @for (item of stack(); track item.name) {
          <div class="stack-row">
            <span class="led" [class.on]="item.state === 'on'" [class.warn]="item.state === 'warn'" [class.off]="item.state === 'off'"></span>
            <span class="stack-name">{{ item.name }}<span class="sub">{{ item.role }}</span></span>
            <span class="stack-detail mono">{{ item.detail }}</span>
          </div>
        }
      </div>
      <p class="tiny muted mt-8">
        The editor keeps working offline — the shared engine runs in a Web Worker. Redis, Prometheus and Power Automate
        light up when the NestJS API is reachable.
      </p>
    </div>

    <div class="card">
      <div class="card-head"><span class="eyebrow">API runtime</span><sf-icon name="server" /></div>
      @if (api.status(); as status) {
        <div class="kv"><span class="k">Version</span><span class="v mono">{{ status.version }} · {{ status.environment }}</span></div>
        <div class="kv"><span class="k">Region</span><span class="v mono">{{ status.region }}</span></div>
        <div class="kv"><span class="k">Uptime</span><span class="v mono">{{ status.uptimeSeconds | number: '1.0-0' }} s</span></div>
        <div class="kv"><span class="k">Redis</span><span class="v mono">{{ status.redis.mode }}{{ status.redis.connected ? ' · connected' : ' · fallback' }}</span></div>
        <div class="kv"><span class="k">Redis URL</span><span class="v mono">{{ status.redis.error ? 'error' : 'ok' }}</span></div>
      } @else {
        <p class="small muted">Start the API with <code>npm run dev:api</code>. The editor stays fully usable without it.</p>
      }
      <div class="kv"><span class="k">Workspace</span><span class="v mono">{{ api.workspace() }}</span></div>
      <div class="row gap-6 mt-8">
        <button class="btn grow" (click)="save()"><sf-icon name="cloud" /> Save to cloud</button>
        <button class="btn" (click)="store.share()" [disabled]="store.shareBusy()"><sf-icon name="share" /></button>
      </div>
    </div>

    <div class="section-title">Prometheus</div>
    <div class="card">
      <div class="card-head"><span class="eyebrow">Live metrics</span><a class="tiny" href="/api/metrics" target="_blank" rel="noopener">/api/metrics ↗</a></div>
      @if (api.ops(); as ops) {
        <div class="metrics">
          <div class="metric"><span>Coverage runs</span><b>{{ ops.coverage.runs }}</b></div>
          <div class="metric"><span>Cache hit rate</span><b>{{ ops.cache.hitRate }}%</b></div>
          <div class="metric"><span>Avg compute</span><b>{{ ops.coverage.avgMs }}<small>ms</small></b></div>
          <div class="metric"><span>Optimizer runs</span><b>{{ ops.optimizer.runs }}</b></div>
          <div class="metric"><span>Alerts sent</span><b>{{ ops.alerts.delivered }}</b></div>
          <div class="metric"><span>Heap</span><b>{{ ops.memory.heapMb }}<small>MB</small></b></div>
        </div>
        <div class="kv mt-8"><span class="k">HTTP requests</span><span class="v mono">{{ ops.http.requests }} · avg {{ ops.http.avgMs }} ms</span></div>
        <div class="kv"><span class="k">Grid cells evaluated</span><span class="v mono">{{ ops.coverage.cells | number }}</span></div>
        <div class="kv"><span class="k">Saved plans</span><span class="v mono">{{ ops.projects }}</span></div>
        <p class="tiny muted mt-6">Scraped every 15 s by the Prometheus service in <code>ops/</code>; Grafana dashboard included.</p>
      } @else {
        <p class="small muted">Metrics appear here once the API is reachable.</p>
      }
    </div>

    <div class="card">
      <div class="card-head"><span class="eyebrow">Power Automate</span><sf-icon name="zap" /></div>
      <p class="tiny muted">
        Posts an Adaptive Card to a Teams channel through a Power Automate flow. The API retries three times and exposes
        counters on <code>/api/metrics</code>.
      </p>
      <div class="row between mt-8 small">
        <span class="muted">Webhook</span>
        <span class="pill" [class.mint]="api.alertConfig()?.configured" [class.amber]="!api.alertConfig()?.configured">
          {{ api.alertConfig()?.configured ? 'configured' : 'not configured' }}
        </span>
      </div>
      <div class="row gap-6 mt-8">
        <button class="btn grow" (click)="store.sendTestAlert()"><sf-icon name="zap" /> Send test alert</button>
        <button class="btn" (click)="store.runAudit(true)" title="Audit and notify"><sf-icon name="clipboard" /></button>
      </div>
      @if (store.notificationState(); as state) {
        <p class="tiny mt-6" style="color: var(--muted)">{{ state }}</p>
      }
    </div>

    <div class="section-title">Workspace</div>
    <div class="card">
      <div class="card-head"><span class="eyebrow">Saved plans</span>
        <button class="icon-btn sm" (click)="refresh()" title="Refresh"><sf-icon name="refresh" /></button>
      </div>
      <div class="list">
        @for (plan of store.savedPlans(); track plan.id) {
          <div class="list-row" [class.selected]="plan.id === store.project().id">
            <button class="name" style="background:none;border:0;padding:0;text-align:left" (click)="open(plan.id)">
              <span style="display:block">{{ plan.name }}</span>
              <span class="sub">{{ plan.floors }} floors · {{ plan.apCount }} AP · {{ plan.areaM2 }} m² · {{ plan.updatedAt | date: 'd MMM HH:mm' }}</span>
            </button>
            <button class="icon-btn sm" (click)="remove(plan.id)" title="Delete"><sf-icon name="trash" /></button>
          </div>
        } @empty {
          <p class="small muted" style="padding:8px 4px">No cloud plans yet — press Save to cloud.</p>
        }
      </div>
      <div class="hr"></div>
      <div class="row gap-6">
        <button class="btn grow" (click)="store.exportJson()"><sf-icon name="download" /> JSON</button>
        <button class="btn grow" (click)="store.exportPng()"><sf-icon name="download" /> PNG</button>
        <label class="btn" style="cursor:pointer">
          <sf-icon name="upload" /> Import
          <input type="file" accept=".json,application/json" hidden (change)="importFile($event)" />
        </label>
      </div>
      <div class="row gap-6 mt-6">
        <button class="btn grow" (click)="store.loadSample()">Load demo</button>
        <button class="btn grow" (click)="store.newProject()">New blank plan</button>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><span class="eyebrow">Studio</span><sf-icon name="settings" /></div>
      <div class="row between">
        <span class="small muted">Theme</span>
        <div class="seg" role="group" aria-label="Theme">
          <button [class.active]="store.theme() === 'dark'" (click)="store.theme.set('dark')">Dark</button>
          <button [class.active]="store.theme() === 'light'" (click)="store.theme.set('light')">Light</button>
        </div>
      </div>
      <div class="row between mt-8">
        <span class="small muted">Guided tour</span>
        <button class="btn sm" (click)="store.startTour()"><sf-icon name="compass" /> Replay</button>
      </div>
      <div class="row between mt-6">
        <span class="small muted">Keyboard shortcuts</span>
        <button class="btn sm" (click)="store.helpOpen.set(true)">Open <kbd>?</kbd></button>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><span class="eyebrow">Infrastructure</span><sf-icon name="box" /></div>
      <p class="tiny muted">
        Terraform provisions VPC, ECS Fargate, ElastiCache Redis, S3 + CloudFront, ALB, CloudWatch alarms and the
        Power Automate relay. Grafana and Prometheus run from <code>docker compose</code>.
      </p>
      <div class="row gap-6 mt-8">
        <a class="btn grow" href="/api/docs" target="_blank" rel="noopener"><sf-icon name="external" /> API docs</a>
        <a class="btn grow" href="/api/metrics" target="_blank" rel="noopener"><sf-icon name="activity" /> Metrics</a>
      </div>
    </div>
  `,
  styles: [
    `
      :host { display: flex; flex-direction: column; gap: 12px; }
      .stack-row { display: flex; align-items: center; gap: 8px; padding: 4px 0; }
      .led { width: 6px; height: 6px; border-radius: 50%; background: var(--muted-2); flex: none; }
      .led.on { background: var(--mint); box-shadow: 0 0 8px rgba(47, 240, 168, 0.8); }
      .led.warn { background: var(--amber); box-shadow: 0 0 8px rgba(255, 209, 102, 0.6); }
      .led.off { background: var(--red); }
      .stack-name { flex: 1; font-size: 11.5px; font-weight: 550; }
      .stack-name .sub { display: block; font-size: 9.5px; color: var(--muted); font-weight: 400; }
      .stack-detail { font-size: 9.5px; color: var(--muted); max-width: 120px; text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .metrics { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
      .metric { background: var(--panel-2); border: 1px solid var(--line); border-radius: 9px; padding: 7px 8px; }
      .metric span { display: block; font-size: 9px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
      .metric b { font-size: 15px; font-weight: 650; font-variant-numeric: tabular-nums; }
      .metric small { font-size: 9px; color: var(--muted); margin-left: 2px; }
      .list-row .sub { display: block; }
    `,
  ],
})
export class OpsPanelComponent {
  readonly store = inject(ProjectStore);
  readonly api = inject(ApiService);
  readonly refreshing = signal(false);

  readonly stack = computed<StackItem[]>(() => {
    const status = this.api.status();
    const ops = this.api.ops();
    const alert = this.api.alertConfig();
    return [
      { name: 'Angular 20', role: 'SPA · signals · standalone', state: 'on', detail: 'running' },
      { name: 'Three.js', role: '3D floor stack + heat textures', state: 'on', detail: 'WebGL 2' },
      { name: 'NestJS 11', role: 'Coverage API + audit', state: this.api.online() ? 'on' : 'off', detail: status ? `v${status.version}` : 'offline' },
      { name: 'Redis 7', role: 'Plan store + raster cache', state: status?.redis.mode === 'redis' ? 'on' : 'warn', detail: status?.redis.mode ?? '—' },
      { name: 'Prometheus', role: 'Metrics + alert rules', state: ops ? 'on' : 'warn', detail: ops ? `${ops.cache.hitRate}% cache hit` : 'scrape pending' },
      { name: 'Power Automate', role: 'Teams Adaptive Cards', state: alert?.configured ? 'on' : 'warn', detail: alert?.configured ? 'webhook live' : 'not configured' },
      { name: 'AWS', role: 'ECS · ElastiCache · S3 · CloudFront', state: status && status.region !== 'local' ? 'on' : 'warn', detail: status?.region ?? 'local' },
      { name: 'Terraform', role: 'Infrastructure as code', state: 'on', detail: 'infra/terraform' },
    ];
  });

  save(): void {
    void this.store.save();
  }

  refresh(): void {
    this.refreshing.set(true);
    void this.api.listProjects().finally(() => this.refreshing.set(false));
  }

  open(id: string): void {
    void this.store.openPlan(id);
  }

  remove(id: string): void {
    void this.store.deletePlan(id);
  }

  importFile(event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (file) void this.store.importJson(file);
    (event.target as HTMLInputElement).value = '';
  }
}
