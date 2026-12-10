import { DecimalPipe, DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { BANDS, QUALITY_BANDS, WALL_MATERIAL_LIST } from '../../core/engine';
import { ProjectStore } from '../../core/project.store';
import { IconComponent } from '../ui/icon.component';

@Component({
  selector: 'sf-design-panel',
  standalone: true,
  imports: [IconComponent, DecimalPipe, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="card accent">
      <div class="card-head">
        <span class="eyebrow">Coverage · {{ bandLabel() }}</span>
        <span class="pill" [class.mint]="passing()" [class.amber]="!passing()">
          <span class="dot"></span>{{ passing() ? 'On target' : 'Below target' }}
        </span>
      </div>
      <div class="stat-big">
        <b>{{ stats()?.coveragePct ?? 0 }}<small>%</small></b>
        <span>of {{ area() }} covered</span>
      </div>
      <div class="coverage-bar mt-8">
        @for (q of qualities(); track q.key) {
          <span [class]="q.key" [style.width.%]="q.pct" [title]="q.label + ': ' + q.pct + '%'"></span>
        }
      </div>
      <div class="row between mt-8 tiny muted">
        <span>Target {{ target() }} dBm</span>
        <span class="num">{{ stats()?.coveredArea ?? 0 }} of {{ stats()?.area ?? 0 }} m²</span>
      </div>
      <div class="grid2 mt-10">
        <div class="mini-stat">
          <span class="k">Average</span>
          <b class="num">{{ stats()?.avgDbm ?? '—' }}<small>dBm</small></b>
        </div>
        <div class="mini-stat">
          <span class="k">Weakest room</span>
          <b class="truncate" style="font-size:12px">{{ weakestRoom() ? weakestRoom()!.name : '—' }}</b>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><span class="eyebrow">Rooms</span><span class="tiny muted">{{ rooms().length }}</span></div>
      <div class="list">
        @for (room of rooms(); track room.roomId) {
          <button class="list-row" (click)="focusRoom(room.roomId)">
            <span class="name truncate">{{ room.name }}</span>
            <span class="tiny muted num">{{ room.area }} m²</span>
            <span class="pct-chip" [class.good]="room.coveragePct >= 90" [class.fair]="room.coveragePct >= 65 && room.coveragePct < 90" [class.bad]="room.coveragePct < 65">
              {{ room.coveragePct | number: '1.0-0' }}%
            </span>
          </button>
        } @empty {
          <p class="small muted" style="padding: 8px 4px">Draw a room with the Room tool to see per-room coverage.</p>
        }
      </div>
    </div>

    <div class="section-title">Plan</div>
    <div class="card">
      <div class="grid2">
        <div class="field">
          <label>Units</label>
          <div class="seg">
            <button [class.active]="store.project().units === 'metric'" (click)="store.setUnits('metric')">Metric</button>
            <button [class.active]="store.project().units === 'imperial'" (click)="store.setUnits('imperial')">Imperial</button>
          </div>
        </div>
        <div class="field">
          <label>Channels</label>
          <div class="seg">
            <button [class.active]="store.project().region === 'US'" (click)="store.setRegion('US')">US</button>
            <button [class.active]="store.project().region === 'EU'" (click)="store.setRegion('EU')">EU</button>
          </div>
        </div>
      </div>
      <label class="switch mt-10">
        <input type="checkbox" [checked]="store.project().dfs" (change)="store.setDfs($any($event.target).checked)" />
        <span class="track"></span> Allow DFS channels (5 GHz)
      </label>
    </div>

    <div class="card">
      <div class="card-head"><span class="eyebrow">Floors</span>
        <button class="icon-btn sm" title="Add floor" (click)="store.addFloor()"><sf-icon name="plus" /></button>
        <button class="icon-btn sm" title="Duplicate floor" (click)="store.duplicateFloor()"><sf-icon name="copy" /></button>
      </div>
      <div class="list">
        @for (floor of store.project().floors; track floor.id; let i = $index) {
          <div class="list-row" [class.selected]="i === store.floorIndex()">
            <button class="name truncate" style="background:none;border:0;padding:0;text-align:left" (click)="store.setFloor(i)">
              <span style="display:block">{{ floor.name }}</span>
              <span class="sub">Level {{ floor.level }} · {{ floor.rooms.length }} rooms · {{ floor.aps.length }} AP</span>
            </button>
            @if (store.project().floors.length > 1) {
              <button class="icon-btn sm" title="Remove floor" (click)="store.removeFloor(i)"><sf-icon name="trash" /></button>
            }
          </div>
        }
      </div>
      @if (floor(); as f) {
        <div class="grid2 mt-10">
          <div class="field">
            <label>Storey height (m)</label>
            <input class="input" type="number" min="2" max="6" step="0.1" [value]="f.storeyHeight"
              (change)="store.updateFloor(f.id, { storeyHeight: +$any($event.target).value })" />
          </div>
          <div class="field">
            <label>Floor build-up</label>
            <select class="select" [value]="f.slab" (change)="store.updateFloor(f.id, { slab: $any($event.target).value })">
              <option value="concrete">Concrete slab · 20 dB</option>
              <option value="timber">Timber joists · 3 dB</option>
              <option value="none">Open void · 0 dB</option>
            </select>
          </div>
        </div>
      }
    </div>

    @if (store.selection(); as sel) {
      <div class="section-title">Inspector</div>

      @if (store.selectedRoom(); as room) {
        <div class="card">
          <div class="card-head"><span class="eyebrow">Room</span><button class="icon-btn sm" (click)="store.deleteSelection()"><sf-icon name="trash" /></button></div>
          <div class="field"><label>Name</label>
            <input class="input" [value]="room.name" (change)="store.updateRoom(room.id, { name: $any($event.target).value })" />
          </div>
          <div class="kv mt-6"><span class="k">Area</span><span class="v">{{ roomArea(room.points) }} m²</span></div>
          <div class="kv"><span class="k">Coverage</span><span class="v">{{ roomCoverage(room.id) }}%</span></div>
        </div>
      }

      @if (store.selectedWall(); as wall) {
        <div class="card">
          <div class="card-head"><span class="eyebrow">Wall</span><button class="icon-btn sm" (click)="store.deleteSelection()"><sf-icon name="trash" /></button></div>
          <div class="field"><label>Material</label>
            <select class="select" [value]="wall.material" (change)="store.updateWall(wall.id, { material: $any($event.target).value })">
              @for (m of materials; track m.key) {
                <option [value]="m.key">{{ m.label }} · {{ m.loss['5'] }} dB</option>
              }
            </select>
          </div>
          <p class="tiny muted mt-6">{{ materialNote() }}</p>
          <div class="grid2 mt-8">
            <div class="field"><label>Thickness (m)</label>
              <input class="input" type="number" step="0.01" min="0.02" max="0.6" [value]="wall.thickness" (change)="store.updateWall(wall.id, { thickness: +$any($event.target).value })" />
            </div>
            <div class="field"><label>Height (m)</label>
              <input class="input" type="number" step="0.1" min="1" max="6" [value]="wall.height" (change)="store.updateWall(wall.id, { height: +$any($event.target).value })" />
            </div>
          </div>
          <div class="row between mt-10 mb-6"><span class="eyebrow">Openings</span>
            <div class="row gap-4">
              <button class="btn sm" (click)="store.addOpening(wall.id, 'door', wallLength() / 2 - 0.45)">+ Door</button>
              <button class="btn sm" (click)="store.addOpening(wall.id, 'window', wallLength() / 2 - 0.7)">+ Window</button>
            </div>
          </div>
          @for (o of wall.openings; track o.id) {
            <div class="kv">
              <span class="k" style="text-transform:capitalize">{{ o.kind }} · {{ o.width }} m at {{ o.offset.toFixed(2) }} m</span>
              <button class="icon-btn sm" (click)="store.removeOpening(wall.id, o.id)"><sf-icon name="x" /></button>
            </div>
          } @empty {
            <p class="tiny muted">No openings. A doorway is free; a window adds glass loss.</p>
          }
        </div>
      }

      @if (store.selectedAp(); as ap) {
        <div class="card">
          <div class="card-head"><span class="eyebrow">Access point</span>
            <button class="icon-btn sm" [class.active]="ap.locked" (click)="store.updateAp(ap.id, { locked: !ap.locked })" [title]="ap.locked ? 'Unlock' : 'Lock position'">
              <sf-icon [name]="ap.locked ? 'lock' : 'unlock'" />
            </button>
            <button class="icon-btn sm" (click)="store.deleteSelection()"><sf-icon name="trash" /></button>
          </div>
          <div class="field"><label>Name</label>
            <input class="input" [value]="ap.name" (change)="store.updateAp(ap.id, { name: $any($event.target).value })" />
          </div>
          <div class="grid2 mt-8">
            <div class="field"><label>Kind</label>
              <select class="select" [value]="ap.kind" (change)="store.updateAp(ap.id, { kind: $any($event.target).value })">
                <option value="router">Router</option>
                <option value="ap">Wired AP</option>
                <option value="mesh">Mesh node</option>
                <option value="repeater">Repeater</option>
              </select>
            </div>
            <div class="field"><label>Height (m)</label>
              <input class="input" type="number" step="0.1" min="0.3" max="4" [value]="ap.height" (change)="store.updateAp(ap.id, { height: +$any($event.target).value })" />
            </div>
          </div>
          <div class="kv mt-6"><span class="k">Position</span><span class="v">{{ ap.x.toFixed(2) }}, {{ ap.y.toFixed(2) }} m</span></div>
          <div class="row wrap gap-4 mt-6">
            @for (b of bands; track b.band) {
              <button class="pill" [class.mint]="hasBand(ap.id, b.band)" (click)="store.toggleBand(ap.id, b.band)">
                <span class="dot"></span>{{ b.label }}
              </button>
            }
          </div>
          <p class="tiny muted mt-8">Radios, channels and transmit power live in the Wi-Fi tab.</p>
        </div>
      }

      @if (store.selectedSurvey(); as spot) {
        <div class="card">
          <div class="card-head"><span class="eyebrow">Survey reading</span><button class="icon-btn sm" (click)="store.deleteSelection()"><sf-icon name="trash" /></button></div>
          <div class="field"><label>Name</label><input class="input" [value]="spot.name" (change)="store.updateSurvey(spot.id, { name: $any($event.target).value })" /></div>
          <div class="grid2 mt-8">
            <div class="field"><label>Band</label>
              <select class="select" [value]="spot.band" (change)="store.updateSurvey(spot.id, { band: $any($event.target).value })">
                <option value="2.4">2.4 GHz</option><option value="5">5 GHz</option><option value="6">6 GHz</option>
              </select>
            </div>
            <div class="field"><label>Measured (dBm)</label>
              <input class="input" type="number" min="-100" max="-20" [value]="spot.dbm" (change)="store.updateSurvey(spot.id, { dbm: +$any($event.target).value })" />
            </div>
          </div>
        </div>
      }
    } @else {
      <div class="card">
        <div class="card-head"><span class="eyebrow">Build the plan</span><sf-icon name="ruler" /></div>
        <div class="col gap-6">
          <div class="hint-row"><span class="hint-key">R</span> Drag a rectangle to add a room</div>
          <div class="hint-row"><span class="hint-key">W</span> Click corners, Enter to finish walls</div>
          <div class="hint-row"><span class="hint-key">A</span> Place an access point</div>
          <div class="hint-row"><span class="hint-key">S</span> Add a survey spot</div>
        </div>
        <div class="hr"></div>
        <div class="row between"><span class="eyebrow">Materials</span><span class="tiny muted">2.4 / 5 / 6 GHz</span></div>
        <div class="col gap-2 mt-6">
          @for (m of materials; track m.key) {
            <div class="row between tiny">
              <span class="row gap-6"><i class="swatch" [style.background]="m.color"></i>{{ m.label }}</span>
              <span class="mono muted">{{ m.loss['2.4'] }} · {{ m.loss['5'] }} · {{ m.loss['6'] }} dB</span>
            </div>
          }
        </div>
      </div>

      <div class="card">
        <div class="card-head"><span class="eyebrow">Baseline</span><sf-icon name="stack" /></div>
        <p class="tiny muted">Snapshot today's layout, then edit freely and use the Change view to see exactly what you gain.</p>
        <div class="row gap-6 mt-8">
          <button class="btn grow" (click)="store.captureBaseline()"><sf-icon name="copy" /> Capture today</button>
          <button class="btn" (click)="store.setView('change')">Change view</button>
        </div>
        @if (store.project().baseline; as base) {
          <div class="kv mt-6"><span class="k">Baseline</span><span class="v">{{ base.aps.length }} AP · {{ base.capturedAt | date: 'd MMM, HH:mm' }}</span></div>
        }
      </div>
    }

    <div class="card">
      <div class="card-head"><span class="eyebrow">View layers</span><sf-icon name="eye" /></div>
      <div class="col gap-6">
        <label class="switch"><input type="checkbox" [checked]="store.showRings()" (change)="store.showRings.set($any($event.target).checked)" /><span class="track"></span> AP reach rings and halos</label>
        <label class="switch"><input type="checkbox" [checked]="store.showLabels()" (change)="store.showLabels.set($any($event.target).checked)" /><span class="track"></span> Names, areas and rooms</label>
        <label class="switch"><input type="checkbox" [checked]="store.showSurvey()" (change)="store.showSurvey.set($any($event.target).checked)" /><span class="track"></span> Survey pins</label>
        <label class="switch"><input type="checkbox" [checked]="store.showGrid()" (change)="store.showGrid.set($any($event.target).checked)" /><span class="track"></span> Metre grid</label>
      </div>
    </div>
  `,
  styles: [
    `
      :host { display: flex; flex-direction: column; gap: 12px; }
      .mini-stat { background: var(--panel-2); border: 1px solid var(--line); border-radius: 10px; padding: 8px 9px; display: flex; flex-direction: column; gap: 2px; }
      .mini-stat .k { font-size: 9.5px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.08em; }
      .mini-stat b { font-size: 16px; font-weight: 650; }
      .mini-stat small { font-size: 9.5px; color: var(--muted); margin-left: 3px; font-weight: 500; }
      .stat-big small { font-size: 14px; color: var(--muted); margin-left: 2px; }
      .pct-chip { font-size: 10px; padding: 2px 6px; border-radius: 99px; font-variant-numeric: tabular-nums; color: var(--muted); background: var(--panel-2); border: 1px solid var(--line); }
      .pct-chip.good { color: var(--mint); border-color: rgba(47, 240, 168, 0.3); background: var(--mint-soft); }
      .pct-chip.fair { color: var(--amber); border-color: rgba(255, 209, 102, 0.3); background: rgba(255, 209, 102, 0.1); }
      .pct-chip.bad { color: var(--red); border-color: rgba(255, 93, 115, 0.3); background: rgba(255, 93, 115, 0.1); }
      .hint-row { display: flex; align-items: center; gap: 8px; font-size: 11.5px; color: var(--ink-2); }
      .hint-key { width: 20px; height: 20px; border-radius: 6px; border: 1px solid var(--line-strong); background: var(--panel-2); display: grid; place-items: center; font-size: 9.5px; font-weight: 700; color: var(--muted); }
    `,
  ],
})
export class DesignPanelComponent {
  readonly store = inject(ProjectStore);
  readonly materials = WALL_MATERIAL_LIST;
  readonly bands = Object.values(BANDS);

  readonly bandLabel = computed(() => BANDS[this.store.band()].label);
  readonly target = computed(() => this.store.project().settings.targetDbm);
  readonly stats = computed(() => this.store.stats());
  readonly area = computed(() => this.stats()?.area ?? 0);
  readonly rooms = computed(() => this.store.stats()?.rooms ?? []);
  readonly passing = computed(() => (this.stats()?.coveragePct ?? 0) >= 90);
  readonly floor = computed(() => this.store.floor());
  readonly weakestRoom = computed(() => this.rooms()[0] ?? null);
  readonly qualities = computed(() => {
    const stats = this.stats();
    return QUALITY_BANDS.map((q) => ({ ...q, pct: stats?.byQuality[q.key] ?? 0 }));
  });
  readonly materialNote = computed(() => {
    const wall = this.store.selectedWall();
    if (!wall) return '';
    return WALL_MATERIAL_LIST.find((m) => m.key === wall.material)?.note ?? '';
  });

  coverageLabel(value: number): string {
    return value >= 90 ? 'Good' : value >= 70 ? 'Fair' : 'Weak';
  }

  hasBand(apId: string, band: string): boolean {
    const ap = this.store.allAps().find((entry) => entry.ap.id === apId)?.ap;
    return Boolean(ap?.radios.some((r) => r.band === band));
  }

  roomArea(points: { x: number; y: number }[]): string {
    let s = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      s += a.x * b.y - b.x * a.y;
    }
    return (Math.abs(s) / 2).toFixed(1);
  }

  roomCoverage(id: string): number {
    return this.rooms().find((r) => r.roomId === id)?.coveragePct ?? 0;
  }

  wallLength(): number {
    const wall = this.store.selectedWall();
    return wall ? Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) : 3;
  }

  focusRoom(roomId: string): void {
    const room = this.floor()?.rooms.find((r) => r.id === roomId);
    if (!room) return;
    const c = room.points.reduce((acc, p) => ({ x: acc.x + p.x / room.points.length, y: acc.y + p.y / room.points.length }), { x: 0, y: 0 });
    this.store.select({ kind: 'room', id: roomId });
    this.store.focus(c);
  }

}
