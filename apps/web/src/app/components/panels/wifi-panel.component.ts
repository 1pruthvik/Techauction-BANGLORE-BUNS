import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { BANDS, channelsFor, needsDfs, rangeArea, type Band, type ChannelWidth } from '../../core/engine';
import { ProjectStore, TARGET_CHOICES } from '../../core/project.store';
import { IconComponent } from '../ui/icon.component';

@Component({
  selector: 'sf-wifi-panel',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="card">
      <div class="card-head"><span class="eyebrow">Target signal</span><span class="pill mint">{{ store.project().settings.targetDbm }} dBm</span></div>
      <p class="tiny muted mb-6">The level every summary is measured against. −67 dBm is a good everyday target.</p>
      <input type="range" min="-80" max="-50" step="1" [value]="store.project().settings.targetDbm"
        [style.--fill.%]="fillPct()" (input)="store.setTarget(+$any($event.target).value)" aria-label="Coverage target" />
      <div class="row wrap gap-4 mt-6">
        @for (choice of targets; track choice.dbm) {
          <button class="pill" [class.mint]="store.project().settings.targetDbm === choice.dbm" (click)="store.setTarget(choice.dbm)" [title]="choice.hint">
            {{ choice.label }} · {{ choice.dbm }}
          </button>
        }
      </div>
    </div>

    <div class="card">
      <div class="card-head"><span class="eyebrow">Bands in this plan</span><sf-icon name="wifi" /></div>
      <div class="list">
        @for (b of bandList; track b.band) {
          <button class="list-row" [class.selected]="store.band() === b.band" (click)="store.setBand(b.band)">
            <span class="swatch" [style.background]="b.color"></span>
            <span class="name">{{ b.label }}<span class="sub">{{ b.blurb }}</span></span>
            <span class="tiny mono muted">{{ apCount(b.band) }} radios</span>
          </button>
        }
      </div>
      <div class="kv mt-6"><span class="k">Path loss at 1 m</span><span class="v mono">{{ bandMeta().pl1m }} dB</span></div>
      <div class="kv"><span class="k">Default EIRP</span><span class="v mono">{{ bandMeta().defaultEirp }} dBm</span></div>
      <div class="kv"><span class="k">Noise floor · 20 MHz</span><span class="v mono">{{ bandMeta().noise20 }} dBm</span></div>
    </div>

    <div class="section-title">Access points</div>
    <div class="card tight">
      <div class="list">
        @for (entry of store.allAps(); track entry.ap.id) {
          <button class="list-row" [class.selected]="store.selection()?.kind === 'ap' && store.selection()?.id === entry.ap.id"
            (click)="pick(entry.ap.id, entry.floor.id)">
            <span class="swatch" [style.background]="apColor(entry.ap.id)"></span>
            <span class="name truncate">{{ entry.ap.name }}<span class="sub">{{ entry.floor.name }} · {{ entry.ap.kind }}</span></span>
            <span class="tiny mono muted">{{ bandsOf(entry.ap.id) }}</span>
          </button>
        } @empty {
          <p class="small muted" style="padding:10px">No access points yet. Press <kbd>A</kbd> and click the map.</p>
        }
      </div>
    </div>

    @if (store.selectedAp(); as ap) {
      <div class="card accent">
        <div class="card-head"><span class="eyebrow">{{ ap.name }}</span>
          <button class="icon-btn sm" (click)="store.updateAp(ap.id, { locked: !ap.locked })" [title]="ap.locked ? 'Unlock for optimizer' : 'Lock position'">
            <sf-icon [name]="ap.locked ? 'lock' : 'unlock'" />
          </button>
        </div>
        <div class="row wrap gap-4 mb-8">
          @for (b of bandList; track b.band) {
            <button class="pill" [class.mint]="hasBand(ap.id, b.band)" (click)="store.toggleBand(ap.id, b.band)">
              <span class="dot"></span>{{ b.short }}
            </button>
          }
        </div>
        @for (radio of ap.radios; track radio.band) {
          <div class="radio-card">
            <div class="row between">
              <span class="row gap-6"><span class="swatch" [style.background]="bandColor(radio.band)"></span><b style="font-size:11.5px">{{ bandName(radio.band) }}</b></span>
              <span class="tiny mono muted">{{ radio.txPower }} dBm</span>
            </div>
            <div class="grid2 mt-6">
              <div class="field"><label>Channel</label>
                <select class="select" [value]="radio.channel ?? 'auto'" (change)="setChannel(ap.id, radio.band, $any($event.target).value)">
                  <option value="auto">Auto</option>
                  @for (ch of channels(radio.band, radio.width); track ch) {
                    <option [value]="ch">{{ ch }}{{ isDfs(radio.band, ch, radio.width) ? ' · DFS' : '' }}</option>
                  }
                </select>
              </div>
              <div class="field"><label>Width</label>
                <select class="select" [value]="radio.width" (change)="setWidth(ap.id, radio.band, +$any($event.target).value)">
                  @for (w of widthsFor(radio.band); track w) {
                    <option [value]="w">{{ w }} MHz</option>
                  }
                </select>
              </div>
            </div>
            <div class="field mt-6">
              <label>Transmit power · EIRP {{ radio.txPower }} dBm</label>
              <input type="range" min="-10" max="30" step="1" [value]="radio.txPower" [style.--fill.%]="powerFill(radio.txPower, radio.band)"
                (input)="store.updateRadio(ap.id, radio.band, { txPower: +$any($event.target).value })" />
            </div>
            @if (radioIssue(radio.band, radio.channel, radio.width); as issue) {
              <p class="tiny mt-4" style="color: var(--amber)">{{ issue }}</p>
            }
          </div>
        }
        <p class="tiny muted mt-8">An AP on Auto is treated as using a free channel, so the interference view ignores it.</p>

        @if (rangeOf(ap.id); as range) {
          <div class="range-readout">
            <div class="row between">
              <span class="eyebrow">Range at {{ store.project().settings.targetDbm }} dBm</span>
              <span class="tiny mono" style="color: var(--mint)">{{ range.area }} m²</span>
            </div>
            <div class="kv"><span class="k">Equivalent radius</span><span class="v mono">{{ range.radius }} m</span></div>
            <div class="kv"><span class="k">Share of this floor</span><span class="v mono">{{ range.share }}%</span></div>
            <p class="tiny muted">Wall-aware envelope, not a circle — it is the same polygon drawn on the plan.</p>
          </div>
        }
      </div>
    }

    <div class="section-title">Channels</div>
    <div class="card">
      <div class="card-head"><span class="eyebrow">Channel planner</span><sf-icon name="activity" /></div>
      <p class="tiny muted">Finds a channel and width for every radio so APs that hear each other don’t share spectrum.</p>
      <button class="btn block primary mt-8" (click)="store.planChannels()"><sf-icon name="sparkles" /> Plan channels</button>
      @if (store.channelPlan(); as plan) {
        <p class="small mt-8" style="color: var(--ink-2)">{{ plan.note }}</p>
        <div class="row between mt-4 tiny muted"><span>Conflicts</span><span class="mono">{{ plan.conflictsBefore }} → {{ plan.conflictsAfter }}</span></div>
        <div class="list mt-6">
          @for (p of plan.plans; track p.apId + p.band) {
            <div class="list-row" style="cursor:default">
              <span class="swatch" [style.background]="bandColor(p.band)"></span>
              <span class="name">{{ p.apName }}<span class="sub">{{ p.band }} GHz · {{ p.width }} → {{ p.suggestedWidth }} MHz · ch {{ p.current ?? 'auto' }} → {{ p.suggested ?? '—' }}</span></span>
            </div>
          }
        </div>
        <button class="btn block primary mt-8" (click)="store.applyChannels()"><sf-icon name="check" /> Apply all channels</button>
      }
    </div>

    <div class="section-title">Neighbours</div>
    <div class="card">
      <p class="tiny muted mb-8">Background networks from other flats. They only affect the interference view.</p>
      @for (nb of store.project().neighbours; track nb.id) {
        <div class="kv">
          <span class="k">{{ nb.ssid }} · {{ nb.band }} GHz · ch {{ nb.channel }}</span>
          <span class="row gap-6"><span class="v mono">{{ nb.dbm }} dBm</span>
            <button class="icon-btn sm" (click)="store.removeNeighbour(nb.id)"><sf-icon name="x" /></button>
          </span>
        </div>
      } @empty {
        <p class="tiny muted">No neighbouring networks recorded.</p>
      }
      <div class="neighbour-form mt-8">
        <input class="input" placeholder="SSID (e.g. Airtel_5G)" [value]="nbSsid()" (input)="nbSsid.set($any($event.target).value)" />
        <div class="row gap-4 mt-4">
          <select class="select" [value]="nbBand()" (change)="setNbBand($any($event.target).value)">
            <option value="2.4">2.4 GHz</option><option value="5">5 GHz</option><option value="6">6 GHz</option>
          </select>
          <input class="input" type="number" min="1" max="233" [value]="nbChannel()" (input)="nbChannel.set(+$any($event.target).value)" title="Channel" />
          <input class="input" type="number" min="-100" max="-40" [value]="nbDbm()" (input)="nbDbm.set(+$any($event.target).value)" title="Signal dBm" />
        </div>
        <button class="btn block mt-6" (click)="addNeighbour()"><sf-icon name="plus" /> Add neighbour</button>
      </div>
    </div>
  `,
  styles: [
    `
      :host { display: flex; flex-direction: column; gap: 12px; }
      .radio-card { border: 1px solid var(--line); border-radius: 10px; padding: 9px; background: var(--panel-2); }
      .radio-card + .radio-card { margin-top: 8px; }
      .range-readout { margin-top: 10px; padding-top: 9px; border-top: 1px solid var(--line); }
      .range-readout .kv { padding: 2px 0; }
      .range-readout .eyebrow { color: var(--mint); }
      .neighbour-form { border-top: 1px solid var(--line); padding-top: 10px; }
      .list-row .sub { display: block; }
    `,
  ],
})
export class WifiPanelComponent {
  readonly store = inject(ProjectStore);
  readonly targets = TARGET_CHOICES;
  readonly bandList = Object.values(BANDS);

  readonly nbSsid = signal('Neighbour 5G');
  readonly nbBand = signal<Band>('5');
  readonly nbChannel = signal(44);
  readonly nbDbm = signal(-80);

  readonly bandMeta = computed(() => BANDS[this.store.band()]);

  fillPct(): number {
    const v = this.store.project().settings.targetDbm;
    return ((v + 80) / 30) * 100;
  }

  rangeOf(id: string): { area: string; radius: string; share: string } | null {
    const field = this.store.field();
    const floor = this.store.floor();
    if (!field || !floor?.aps.some((ap) => ap.id === id)) return null;
    const index = field.apIds.indexOf(id);
    if (index < 0) return null;
    const area = rangeArea(field, index, this.store.project().settings.targetDbm);
    const total = field.stats?.area || 1;
    return {
      area: area.toFixed(1),
      radius: Math.sqrt(area / Math.PI).toFixed(1),
      share: ((area / total) * 100).toFixed(0),
    };
  }

  powerFill(value: number, band: Band): number {
    const max = BANDS[band].defaultEirp + 7;
    return ((value + 10) / (max + 10)) * 100;
  }

  bandName(band: Band): string {
    return BANDS[band].label;
  }

  bandColor(band: Band): string {
    return BANDS[band].color;
  }

  apCount(band: Band): number {
    return this.store.allAps().filter((e) => e.ap.radios.some((r) => r.band === band)).length;
  }

  bandsOf(apId: string): string {
    const ap = this.store.allAps().find((e) => e.ap.id === apId)?.ap;
    return ap?.radios.map((r) => BANDS[r.band].short).join(' · ') ?? '—';
  }

  apColor(apId: string): string {
    const index = this.store.allAps().findIndex((e) => e.ap.id === apId);
    return ['#2ff0a8', '#6aa9ff', '#b48bff', '#ffd166', '#ff8a3d', '#5ee6ff'][index % 6];
  }

  hasBand(apId: string, band: Band): boolean {
    return Boolean(this.store.allAps().find((e) => e.ap.id === apId)?.ap.radios.some((r) => r.band === band));
  }

  channels(band: Band, width: ChannelWidth): number[] {
    return channelsFor(this.store.project().region, band, width, this.store.project().dfs);
  }

  widthsFor(band: Band): ChannelWidth[] {
    return band === '2.4' ? [20, 40] : [20, 40, 80, 160];
  }

  isDfs(band: Band, channel: number, width: ChannelWidth): boolean {
    return needsDfs(this.store.project().region, band, channel, width);
  }

  radioIssue(band: Band, channel: number | null, width: ChannelWidth): string | null {
    if (channel === null) return null;
    const allowed = this.channels(band, width);
    if (!allowed.includes(channel)) return `Channel ${channel} is not available at ${width} MHz in this region — pick another or widen the allowed set.`;
    if (this.isDfs(band, channel, width) && !this.store.project().dfs) return 'This is a DFS channel and DFS is off for this plan.';
    return null;
  }

  setChannel(apId: string, band: Band, raw: string): void {
    this.store.updateRadio(apId, band, { channel: raw === 'auto' ? null : Number(raw) });
  }

  setWidth(apId: string, band: Band, width: number): void {
    this.store.updateRadio(apId, band, { width: width as ChannelWidth });
  }

  pick(apId: string, floorId: string): void {
    const index = this.store.project().floors.findIndex((f) => f.id === floorId);
    if (index >= 0 && index !== this.store.floorIndex()) this.store.setFloor(index);
    this.store.select({ kind: 'ap', id: apId });
  }

  setNbBand(value: string): void {
    this.nbBand.set(value as Band);
    this.nbChannel.set(value === '2.4' ? 6 : value === '5' ? 44 : 37);
  }

  addNeighbour(): void {
    this.store.addNeighbour({
      ssid: this.nbSsid() || 'Neighbour',
      band: this.nbBand(),
      channel: this.nbChannel(),
      width: this.nbBand() === '2.4' ? 20 : 80,
      dbm: this.nbDbm(),
    });
    this.store.toast('Neighbour added to the interference model', 'success');
  }
}
