import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ProjectStore } from '../../core/project.store';
import { IconComponent } from '../ui/icon.component';

@Component({
  selector: 'sf-optimize-panel',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="card accent">
      <div class="card-head"><span class="eyebrow">Coverage goal</span><span class="pill mint">{{ store.goalPct() }}%</span></div>
      <input type="range" min="80" max="100" step="1" [value]="store.goalPct()" [style.--fill.%]="(store.goalPct() - 80) * 5"
        (input)="store.goalPct.set(+$any($event.target).value)" aria-label="Coverage goal" />
      <div class="row between tiny muted mt-4"><span>80%</span><span>How much of every floor must reach {{ store.project().settings.targetDbm }} dBm</span><span>100%</span></div>
      <div class="row between mt-10">
        <span class="small muted">This floor now</span>
        <span class="row gap-6"><b class="num" style="font-size:16px">{{ currentPct() }}%</b>
          <span class="pill" [class.mint]="currentPct() >= store.goalPct()" [class.amber]="currentPct() < store.goalPct()">
            {{ currentPct() >= store.goalPct() ? 'meets goal' : 'gap ' + (store.goalPct() - currentPct()).toFixed(1) }}
          </span>
        </span>
      </div>
      <div class="meter mt-6"><i [style.width.%]="currentPct()"></i></div>
    </div>

    <div class="card">
      <div class="card-head"><span class="eyebrow">Placement optimizer</span><sf-icon name="target" /></div>
      <p class="tiny muted">Scores hundreds of positions using the same physics as the map, then refines the winner.</p>
      <div class="mode-grid mt-8">
        <button class="mode" [class.active]="mode() === 'best-spot'" (click)="mode.set('best-spot')">
          <sf-icon name="pin" /><b>Best spot</b><span>Move one AP to the ideal place</span>
        </button>
        <button class="mode" [class.active]="mode() === 'move-all'" (click)="mode.set('move-all')">
          <sf-icon name="move" /><b>Move all</b><span>Optimize every unlocked AP</span>
        </button>
        <button class="mode" [class.active]="mode() === 'add-one'" (click)="mode.set('add-one')">
          <sf-icon name="plus" /><b>Add one</b><span>Find the best spot for one more</span>
        </button>
        <button class="mode" [class.active]="mode() === 'how-many'" (click)="mode.set('how-many')">
          <sf-icon name="sparkles" /><b>How many?</b><span>Fewest APs to reach the goal</span>
        </button>
      </div>
      <label class="switch mt-10">
        <input type="checkbox" [checked]="cloud()" (change)="cloud.set($any($event.target).checked)" />
        <span class="track"></span> Run on the NestJS API (Redis-cached)
      </label>
      <button class="btn block primary mt-8" [disabled]="store.optimizeBusy()" (click)="store.optimize(mode(), { cloud: cloud() })">
        @if (store.optimizeBusy()) { <sf-icon name="refresh" class="spin" /> Optimizing… }
        @else { <sf-icon name="play" /> Run optimizer }
      </button>
      @if (store.optimizeBusy()) {
        <p class="tiny muted mt-6">Scoring candidates on {{ store.floor().name }} at {{ store.band() }} GHz…</p>
      }
    </div>

    @if (store.optimizeResult(); as result) {
      <div class="card accent">
        <div class="card-head"><span class="eyebrow">Preview</span><span class="pill violet">{{ result.mode }}</span></div>
        <div class="row between">
          <span class="small muted">Coverage</span>
          <span class="row gap-6">
            <b class="num" style="font-size:15px">{{ result.beforePct }}%</b>
            <sf-icon name="chevronRight" style="color: var(--muted)" />
            <b class="num" style="font-size:19px; color: var(--mint)">{{ result.afterPct }}%</b>
          </span>
        </div>
        <div class="meter mt-6"><i [style.width.%]="result.afterPct"></i></div>
        <p class="small mt-8" style="color: var(--ink-2)">{{ result.notes }}</p>
        @if (result.moves.length) {
          <div class="list mt-6">
            @for (move of result.moves; track move.apId) {
              <div class="list-row" style="cursor:default">
                <sf-icon name="move" style="color: var(--mint)" />
                <span class="name">{{ move.name }}<span class="sub">{{ move.from.x.toFixed(2) }}, {{ move.from.y.toFixed(2) }} → {{ move.to.x.toFixed(2) }}, {{ move.to.y.toFixed(2) }} m</span></span>
              </div>
            }
          </div>
        }
        @if (result.added.length) {
          <div class="list mt-6">
            @for (ap of result.added; track ap.id) {
              <div class="list-row" style="cursor:default">
                <sf-icon name="wifi" style="color: var(--mint)" />
                <span class="name">{{ ap.name }}<span class="sub">at {{ ap.x.toFixed(2) }}, {{ ap.y.toFixed(2) }} m · {{ ap.radios[0].band }} GHz</span></span>
              </div>
            }
          </div>
        }
        <div class="row gap-6 mt-10">
          <button class="btn primary grow" (click)="store.applyOptimize()"><sf-icon name="check" /> Apply</button>
          <button class="btn" (click)="store.optimizeResult.set(null)">Discard</button>
        </div>
        <p class="tiny muted mt-6">{{ result.candidates }} candidates · {{ result.elapsedMs }} ms</p>
      </div>
    }

    <div class="section-title">Audit</div>
    <div class="card">
      <div class="card-head"><span class="eyebrow">Plan health</span><sf-icon name="clipboard" /></div>
      <p class="tiny muted">Checks every floor and band, then can post the headline to Teams through Power Automate.</p>
      <label class="switch mt-8">
        <input type="checkbox" [checked]="notify()" (change)="notify.set($any($event.target).checked)" />
        <span class="track"></span> Notify the team when it fails
      </label>
      <div class="row gap-6 mt-8">
        <button class="btn grow" (click)="store.runAudit(notify())"><sf-icon name="clipboard" /> Run audit</button>
        <button class="btn" (click)="store.sweep()" title="Audit every saved plan through the API"><sf-icon name="stack" /></button>
      </div>
      @if (store.notificationState(); as state) {
        <p class="tiny mt-6" style="color: var(--muted)">{{ state }}</p>
      }
      @if (store.audit(); as audit) {
        <div class="row between mt-10">
          <span class="pill" [class.mint]="audit.pass" [class.red]="!audit.pass">{{ audit.pass ? 'PASS' : 'FAIL' }}</span>
          <b class="num" style="font-size:20px">{{ audit.score }}%</b>
        </div>
        <p class="small mt-6" style="color: var(--ink-2)">{{ audit.headline }}</p>
        <div class="col gap-4 mt-8">
          @for (floor of audit.floors; track floor.floorId) {
            <div class="row between small">
              <span class="muted">{{ floor.name }}</span>
              <span class="row gap-6"><span class="mono">{{ floor.coveragePct }}%</span><span class="tiny muted">{{ floor.apCount }} AP</span></span>
            </div>
          }
        </div>
        @if (audit.issues.length) {
          <div class="hr"></div>
          <div class="col gap-6">
            @for (issue of audit.issues; track issue.title) {
              <div class="issue" [class.critical]="issue.severity === 'critical'">
                <b>{{ issue.title }}</b>
                <span>{{ issue.detail }}</span>
              </div>
            }
          </div>
        }
      }
    </div>
  `,
  styles: [
    `
      :host { display: flex; flex-direction: column; gap: 12px; }
      .mode-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
      .mode {
        display: flex; flex-direction: column; align-items: flex-start; gap: 2px;
        padding: 9px; border-radius: 10px; border: 1px solid var(--line); background: var(--panel-2);
        color: var(--muted); text-align: left; transition: all 0.16s var(--ease);
      }
      .mode:hover { border-color: var(--line-strong); color: var(--ink-2); }
      .mode.active { border-color: rgba(47, 240, 168, 0.4); background: var(--mint-soft); color: var(--ink); }
      .mode.active sf-icon { color: var(--mint); }
      .mode b { font-size: 11.5px; font-weight: 600; }
      .mode span { font-size: 9.5px; color: var(--muted); line-height: 1.3; }
      .mode sf-icon { width: 15px; height: 15px; margin-bottom: 2px; }
      .issue { display: flex; flex-direction: column; gap: 1px; padding-left: 8px; border-left: 2px solid var(--amber); }
      .issue.critical { border-color: var(--red); }
      .issue b { font-size: 11px; font-weight: 600; }
      .issue span { font-size: 10.5px; color: var(--muted); }
    `,
  ],
})
export class OptimizePanelComponent {
  readonly store = inject(ProjectStore);
  readonly mode = signal<'best-spot' | 'move-all' | 'add-one' | 'how-many'>('best-spot');
  readonly cloud = signal(false);
  readonly notify = signal(false);
  readonly currentPct = computed(() => this.store.stats()?.coveragePct ?? 0);
}
