import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { BANDS, QUALITY_BANDS, qualityOf } from '../../core/engine';
import { ProjectStore } from '../../core/project.store';
import { IconComponent } from '../ui/icon.component';

@Component({
  selector: 'sf-survey-panel',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="card accent">
      <div class="card-head"><span class="eyebrow">Walk-around survey</span><span class="pill mint">{{ readings().length }} spots</span></div>
      <p class="tiny muted">
        Stand where you care about, read the signal your phone reports, and add the spot. The model is graded against
        every reading — and can be bent to fit your walls.
      </p>
      <div class="row gap-6 mt-8">
        <button class="btn primary grow" (click)="store.setTool('survey')"><sf-icon name="pin" /> Add a reading</button>
        <button class="btn" (click)="copyHint()" title="Copy the one-line command for your laptop"><sf-icon name="copy" /></button>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><span class="eyebrow">Readings · {{ BANDS[store.band()].label }}</span><sf-icon name="chart" /></div>
      <div class="list">
        @for (point of spots(); track point.id) {
          <div class="list-row" [class.selected]="store.selection()?.kind === 'survey' && store.selection()?.id === point.id">
            <button class="swatch-btn" [style.background]="color(point.dbm)" (click)="pick(point.id, point.x, point.y)" title="Show on map"></button>
            <span class="name" (click)="pick(point.id, point.x, point.y)" style="cursor:pointer">
              {{ point.name }}
              <span class="sub">{{ point.band }} GHz · predicted {{ predicted(point) }} dBm</span>
            </span>
            <span class="err" [class.ok]="Math.abs(error(point)) <= 3" [class.warn]="Math.abs(error(point)) > 3">
              {{ error(point) > 0 ? '+' : '' }}{{ error(point) }} dB
            </span>
          </div>
        } @empty {
          <p class="small muted" style="padding:8px 4px">No readings on this floor yet.</p>
        }
      </div>
      @if (selected(); as spot) {
        <div class="grid2 mt-10">
          <div class="field"><label>Measured dBm</label>
            <input class="input" type="number" min="-100" max="-20" [value]="spot.dbm" (change)="setDbm(spot.id, +$any($event.target).value)" />
          </div>
          <div class="field"><label>Band</label>
            <select class="select" [value]="spot.band" (change)="store.updateSurvey(spot.id, { band: $any($event.target).value })">
              <option value="2.4">2.4 GHz</option><option value="5">5 GHz</option><option value="6">6 GHz</option>
            </select>
          </div>
        </div>
        <button class="btn danger block mt-6" (click)="store.deleteSelection()"><sf-icon name="trash" /> Remove reading</button>
      }
      <div class="hr"></div>
      <div class="row between small"><span class="muted">Model error (this band)</span><b class="mono">{{ rmse() }} dB RMSE</b></div>
      <div class="row between small"><span class="muted">Outliers over 8 dB</span><b class="mono">{{ outliers() }}</b></div>
    </div>

    <div class="section-title">Calibration</div>
    <div class="card">
      <div class="card-head"><span class="eyebrow">Fit the model to your home</span><sf-icon name="settings" /></div>
      <p class="tiny muted">
        Fits fade rate, wall loss multiplier and a per-band offset, kept inside published limits. Two or three readings per
        band are enough to start.
      </p>
      <button class="btn block mt-8" (click)="store.runCalibration()"><sf-icon name="sparkles" /> Calibrate now</button>
      @if (store.calibration(); as cal) {
        <p class="small mt-8" style="color: var(--ink-2)">{{ cal.summary }}</p>
        <div class="calib-row">
          <span class="muted tiny">Error</span>
          <span class="mono">{{ cal.before.rmse }} dB → <b style="color: var(--mint)">{{ cal.after.rmse }} dB</b></span>
        </div>
        @for (band of cal.bands; track band.band) {
          <div class="calib-band">
            <div class="row between"><b style="font-size:11px">{{ band.band }} GHz</b><span class="tiny muted">{{ band.samples }} readings</span></div>
            <div class="row between tiny mono muted mt-2">
              <span>fade n {{ band.pathLossExponent }}</span>
              <span>walls ×{{ band.wallFactor }}</span>
              <span>offset {{ band.offset > 0 ? '+' : '' }}{{ band.offset }} dB</span>
            </div>
            <div class="row between tiny mt-2"><span class="muted">error</span><span class="mono">{{ band.rmseBefore }} → {{ band.rmseAfter }} dB</span></div>
          </div>
        }
        @for (warning of cal.warnings; track warning) {
          <p class="tiny mt-6" style="color: var(--amber)">{{ warning }}</p>
        }
        <div class="row gap-6 mt-8">
          <button class="btn primary grow" (click)="store.applyCalibration()"><sf-icon name="check" /> Apply</button>
          <button class="btn" (click)="store.resetCalibration()">Reset</button>
        </div>
      }
      <div class="hr"></div>
      <div class="kv"><span class="k">Current fade exponent</span><span class="v mono">{{ store.project().settings.calibration.pathLossExponent }}</span></div>
      <div class="kv"><span class="k">Wall loss multiplier</span><span class="v mono">×{{ store.project().settings.calibration.wallFactor }}</span></div>
      <div class="kv"><span class="k">Band offsets</span><span class="v mono">{{ offsets() }}</span></div>
    </div>

    <div class="card">
      <div class="card-head"><span class="eyebrow">Get a reading</span><sf-icon name="clipboard" /></div>
      <div class="col gap-6">
        <p class="tiny muted">On Windows, paste this into PowerShell and read <code>Signal</code>:</p>
        <code class="cmd">netsh wlan show interfaces</code>
        <p class="tiny muted">macOS:</p>
        <code class="cmd">system_profiler SPAirPortDataType</code>
        <p class="tiny muted">Android: Wi-Fi Analyzer or WiFiman shows dBm per network.</p>
      </div>
    </div>
  `,
  styles: [
    `
      :host { display: flex; flex-direction: column; gap: 12px; }
      .swatch-btn { width: 12px; height: 12px; border-radius: 4px; border: 0; flex: none; }
      .err { font-size: 10px; font-variant-numeric: tabular-nums; padding: 2px 6px; border-radius: 99px; border: 1px solid var(--line); color: var(--muted); }
      .err.ok { color: var(--mint); border-color: rgba(47, 240, 168, 0.3); background: var(--mint-soft); }
      .err.warn { color: var(--amber); border-color: rgba(255, 209, 102, 0.3); background: rgba(255, 209, 102, 0.08); }
      .calib-band { border: 1px solid var(--line); border-radius: 9px; padding: 7px 8px; margin-top: 6px; background: var(--panel-2); }
      .calib-row { display: flex; justify-content: space-between; align-items: center; margin-top: 8px; font-size: 11px; }
      .cmd { display: block; padding: 7px 9px; border-radius: 8px; background: rgba(0, 0, 0, 0.28); border: 1px solid var(--line); font-size: 10.5px; color: var(--mint); overflow-x: auto; }
      .list-row .sub { display: block; }
    `,
  ],
})
export class SurveyPanelComponent {
  readonly store = inject(ProjectStore);
  readonly BANDS = BANDS;
  readonly Math = Math;

  readonly readings = computed(() => this.store.project().floors.flatMap((f) => f.survey));
  readonly spots = computed(() => this.store.floor()?.survey ?? []);
  readonly selected = computed(() => this.store.selectedSurvey());

  color(dbm: number): string {
    return QUALITY_BANDS.find((b) => b.key === qualityOf(dbm))?.color ?? '#ff5d73';
  }

  predicted(point: { x: number; y: number; band: string }): number | string {
    const field = this.store.field();
    if (!field) return '—';
    const col = Math.floor((point.x - field.x0) / field.cell);
    const row = Math.floor((point.y - field.y0) / field.cell);
    if (col < 0 || row < 0 || col >= field.cols || row >= field.rows) return '—';
    const value = field.best[row * field.cols + col];
    return value < -900 ? '—' : Math.round(value);
  }

  error(point: { x: number; y: number; dbm: number }): number {
    const predicted = this.predicted(point as never);
    return typeof predicted === 'number' ? Math.round(predicted - point.dbm) : 0;
  }

  rmse(): string {
    const values = this.spots()
      .filter((p) => p.band === this.store.band())
      .map((p) => this.error(p))
      .filter((v) => v !== 0);
    if (!values.length) return '0.0';
    return Math.sqrt(values.reduce((s, v) => s + v * v, 0) / values.length).toFixed(1);
  }

  outliers(): number {
    return this.spots().filter((p) => Math.abs(this.error(p)) > 8).length;
  }

  offsets(): string {
    const offsets = this.store.project().settings.calibration.offsets;
    return `${offsets['2.4']} / ${offsets['5']} / ${offsets['6']} dB`;
  }

  pick(id: string, x: number, y: number): void {
    this.store.select({ kind: 'survey', id });
    this.store.focus({ x, y });
  }

  setDbm(id: string, dbm: number): void {
    this.store.updateSurvey(id, { dbm });
  }

  copyHint(): void {
    void navigator.clipboard?.writeText('netsh wlan show interfaces').catch(() => undefined);
    this.store.toast('Command copied — look for the Signal line', 'success');
  }
}
