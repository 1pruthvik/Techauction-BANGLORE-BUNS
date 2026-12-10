import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, HostListener, computed, inject, signal } from '@angular/core';
import { BANDS, QUALITY_BANDS, type ViewKind } from '../../core/engine';
import { ProjectStore, TOUR } from '../../core/project.store';
import { legendFor, type Legend } from '../../core/paint';
import { FloorCanvasComponent } from '../canvas/floor-canvas.component';
import { Scene3dComponent } from '../scene/scene3d.component';
import { DesignPanelComponent } from '../panels/design-panel.component';
import { WifiPanelComponent } from '../panels/wifi-panel.component';
import { OptimizePanelComponent } from '../panels/optimize-panel.component';
import { SurveyPanelComponent } from '../panels/survey-panel.component';
import { OpsPanelComponent } from '../panels/ops-panel.component';
import { IconComponent } from '../ui/icon.component';

interface ViewTab {
  key: ViewKind;
  label: string;
  hint: string;
}

const VIEWS: ViewTab[] = [
  { key: 'signal', label: 'Signal', hint: 'Predicted strength from the strongest access point' },
  { key: 'auto', label: 'Auto band', hint: 'The band a steering phone would pick here' },
  { key: 'speed', label: 'Speed', hint: 'Estimated throughput, capped by your internet plan' },
  { key: 'roaming', label: 'Roaming', hint: 'Which access point a device would join' },
  { key: 'overlap', label: 'Overlap', hint: 'How many APs compete in each spot' },
  { key: 'interference', label: 'Interference', hint: 'Signal to interference plus noise (SINR)' },
  { key: 'change', label: 'Change', hint: 'What this layout gains against the baseline' },
];

@Component({
  selector: 'sf-studio',
  standalone: true,
  imports: [
    DecimalPipe,
    IconComponent,
    FloorCanvasComponent,
    Scene3dComponent,
    DesignPanelComponent,
    WifiPanelComponent,
    OptimizePanelComponent,
    SurveyPanelComponent,
    OpsPanelComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="app">
      <header class="topbar">
        <button class="brand" (click)="store.helpOpen.set(true)" aria-label="About SignalForge">
          <span class="mark">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M4 18c0-4.4 3.6-8 8-8s8 3.6 8 8" stroke="url(#sfg)" stroke-width="2.1" stroke-linecap="round" />
              <circle cx="12" cy="18" r="2.2" fill="url(#sfg)" />
              <defs>
                <linearGradient id="sfg" x1="4" y1="10" x2="20" y2="18" gradientUnits="userSpaceOnUse">
                  <stop stop-color="#2ff0a8" /><stop offset="1" stop-color="#6aa9ff" />
                </linearGradient>
              </defs>
            </svg>
          </span>
          <span class="brand-text"><b>SignalForge</b><small>Wi-Fi coverage studio</small></span>
        </button>

        <div class="project-name">
          <input [value]="store.project().name" (change)="rename($event)" aria-label="Plan name" spellcheck="false" />
          <span class="pill sync" [class.mint]="store.syncState() === 'synced'" [class.amber]="store.syncState() === 'saving'" [class.red]="store.syncState() === 'offline'"
            [title]="syncTitle()">
            <span class="dot"></span>{{ syncLabel() }}
          </span>
        </div>

        <span class="spacer"></span>

        <div class="seg bands band-seg desktop-only" role="group" aria-label="Band">
          @for (b of bandList; track b.band) {
            <button [class.active]="store.band() === b.band" (click)="store.setBand(b.band)" [title]="b.blurb">{{ b.label }}</button>
          }
        </div>

        <div class="top-actions">
          <button class="icon-btn" (click)="store.undo()" [disabled]="store.undoDepth() === 0" title="Undo (⌘Z)" aria-label="Undo"><sf-icon name="undo" /></button>
          <button class="icon-btn redo-btn" (click)="store.redo()" [disabled]="store.redoDepth() === 0" title="Redo (⇧⌘Z)" aria-label="Redo"><sf-icon name="redo" /></button>
          <div class="seg mode-seg" role="group" aria-label="View mode">
            <button [class.active]="store.mode() === '2d'" (click)="store.setMode('2d')" title="2D plan (2)">2D</button>
            <button [class.active]="store.mode() === '3d'" (click)="store.setMode('3d')" title="3D studio (3)">3D</button>
          </div>
          <button class="icon-btn theme-btn" (click)="store.toggleTheme()" [title]="store.theme() === 'dark' ? 'Light theme' : 'Dark theme'" aria-label="Toggle theme">
            <sf-icon [name]="store.theme() === 'dark' ? 'sun' : 'moon'" />
          </button>
          <button class="icon-btn help-btn" (click)="store.helpOpen.set(true)" title="Help & shortcuts (?)" aria-label="Help"><sf-icon name="help" /></button>
          <button class="btn primary share-btn" (click)="store.share()" [disabled]="store.shareBusy()">
            <sf-icon name="share" /><span class="desktop-only">Share</span>
          </button>
          <button class="icon-btn inspector-toggle" [class.active]="store.inspectorOpen()" (click)="togglePanel()" title="Show or hide the panel" aria-label="Toggle panel" aria-controls="studio-inspector">
            <sf-icon name="menu" />
          </button>
        </div>
      </header>

      <div class="body">
        <button class="drawer-scrim" [class.show]="store.inspectorOpen()" (click)="store.inspectorOpen.set(false)"
          aria-label="Close the panel"></button>

        <nav class="rail" aria-label="Tools">
          @for (tool of tools; track tool.key) {
            <button class="rail-btn" [class.active]="store.tool() === tool.key" (click)="store.setTool(tool.key)" [attr.aria-pressed]="store.tool() === tool.key" [attr.aria-label]="tool.label + ' (' + tool.hint + ')'" [title]="tool.label + ' · ' + tool.hint">
              <sf-icon [name]="tool.icon" />
              <span class="rail-tip">{{ tool.label }}<kbd>{{ tool.hint }}</kbd></span>
            </button>
            @if (tool.key === 'window') {
              <span class="rail-sep"></span>
            }
          }
          <span class="spacer"></span>
          <button class="rail-btn" (click)="store.fitTick.update(inc)" title="Fit to floor (F)" aria-label="Fit floor plan to the screen"><sf-icon name="maximize" /></button>
          <button class="rail-btn grid-btn" [class.active]="store.showGrid()" (click)="store.showGrid.set(!store.showGrid())" title="Grid (G)" aria-label="Toggle the metre grid" [attr.aria-pressed]="store.showGrid()"><sf-icon name="grid" /></button>
        </nav>

        <main class="stage" [class.mode-3d]="store.mode() === '3d'">
          @if (store.mode() === '2d') {
            <sf-floor-canvas />
          } @else {
            @defer (when store.mode() === '3d') {
              <sf-scene3d />
            } @placeholder {
              <div class="scene-boot">
                <div class="ring"></div>
                <span>Building the 3D floor stack…</span>
              </div>
            }
          }

          <div class="stage-hud top">
            @if (floors().length > 1) {
              <div class="hud-cluster floor-tabs">
                @for (floor of floors(); track floor.id; let i = $index) {
                  <button class="tab" [class.active]="i === store.floorIndex()" (click)="store.setFloor(i)">
                    {{ floor.name }}
                  </button>
                }
                <button class="tab" (click)="store.addFloor()" title="Add floor"><sf-icon name="plus" /></button>
              </div>
            }
            <div class="hud-cluster view-tabs">
              @for (view of views; track view.key) {
                <button class="tab" [class.active]="store.view() === view.key" [class.accent]="store.view() === view.key" (click)="store.setView(view.key)" [title]="view.hint">
                  {{ view.label }}
                </button>
              }
            </div>
            <span class="spacer"></span>
            <div class="hud-cluster live-hud" [title]="store.busy() ? 'Recomputing' : 'Live'">
              <span class="dot-live" [style.opacity]="store.busy() ? 0.35 : 1"></span>
              <span class="tiny muted">{{ store.busy() ? 'solving' : 'live' }}</span>
              <span class="tiny mono" style="color: var(--ink-2)">{{ store.computeMs() }} ms</span>
            </div>
          </div>

          @if (emptyState()) {
            <div class="empty-state">
              <div class="empty-card">
                <div class="empty-icon"><sf-icon name="compass" /></div>
                <h2>Start with a room</h2>
                <p>Draw the outline of your home to scale — every metre becomes a coverage cell.</p>
                <div class="row gap-6">
                  <button class="btn primary" (click)="store.setTool('room')"><sf-icon name="square" /> Draw a room</button>
                  <button class="btn" (click)="store.loadSample()">Open the demo duplex</button>
                </div>
                <p class="tiny muted">or press <kbd>R</kbd> and drag on the map</p>
              </div>
            </div>
          }

          @if (legend(); as legend) {
            @if (store.legendOpen()) {
              <aside class="legend" aria-label="Legend">
                <div class="row between">
                  <h4>{{ legend.title }}</h4>
                  <button class="icon-btn sm" (click)="store.legendOpen.set(false)" aria-label="Hide legend"><sf-icon name="x" /></button>
                </div>
                @for (entry of legend.entries; track entry.label) {
                  <div class="legend-row">
                    <span class="sw" [style.background]="entry.color"></span>
                    <span>{{ entry.label }}</span>
                    <span class="val">{{ entry.hint }}</span>
                  </div>
                }
                @if (legend.note) { <p class="tiny muted mt-6">{{ legend.note }}</p> }
                <div class="legend-foot">
                  <span>{{ bandLabel() }}</span>
                  <span>·</span>
                  <span>{{ store.stats()?.coveragePct ?? 0 }}% at target</span>
                </div>
                <div class="legend-toggles" role="group" aria-label="Map layers">
                  <button class="chip" [attr.aria-pressed]="store.showRanges()" (click)="store.showRanges.set(!store.showRanges())" title="AP range envelopes at the target signal">Range</button>
                  <button class="chip" [attr.aria-pressed]="store.showContours()" (click)="store.showContours.set(!store.showContours())" title="Signal iso-contours">Contours</button>
                  <button class="chip" [attr.aria-pressed]="store.showFurniture()" (click)="store.showFurniture.set(!store.showFurniture())" title="Furniture footprints">Furniture</button>
                </div>
              </aside>
            } @else {
              <button class="legend-toggle btn" (click)="store.legendOpen.set(true)"><sf-icon name="layers" /> Legend</button>
            }
          }

          <div class="stage-hud bottom">
            <span class="spacer"></span>
            <div class="coverage-strip">
              <div class="row between" style="width:100%">
                <span class="eyebrow">{{ store.floor().name }} · {{ bandLabel() }}</span>
                <span class="row gap-6">
                  <b class="num" style="font-size:15px">{{ store.stats()?.coveragePct ?? 0 }}%</b>
                  <span class="tiny muted">of {{ store.stats()?.area ?? 0 }} m²</span>
                </span>
              </div>
              <div class="coverage-bar mt-6">
                @for (q of qualities(); track q.key) {
                  <span [class]="q.key" [style.width.%]="q.pct" [title]="q.label + ': ' + q.pct + '%'"></span>
                }
              </div>
            </div>
          </div>
        </main>

        <aside id="studio-inspector" class="inspector" [class.open]="store.inspectorOpen()" [class.collapsed]="store.sheetCollapsed()">
          <button class="sheet-handle" (click)="toggleSheet()"
            (pointerdown)="onSheetDown($event)" (pointermove)="onSheetMove($event)" (pointerup)="onSheetUp($event)"
            [attr.aria-expanded]="!store.sheetCollapsed()" aria-label="Expand or collapse the panel">
            <i></i>
            <sf-icon name="chevronDown" [class.flip]="store.sheetCollapsed()" />
          </button>
          <div class="inspector-tabs" role="tablist">
            @for (tab of tabs; track tab.key) {
              <button class="inspector-tab" [class.active]="store.panel() === tab.key" (click)="store.setPanel(tab.key)" role="tab" [attr.aria-selected]="store.panel() === tab.key">
                <sf-icon [name]="tab.icon" />
                {{ tab.label }}
              </button>
            }
          </div>
          <div class="inspector-scroll scroll">
            @switch (store.panel()) {
              @case ('design') { <sf-design-panel /> }
              @case ('wifi') { <sf-wifi-panel /> }
              @case ('optimize') { <sf-optimize-panel /> }
              @case ('survey') { <sf-survey-panel /> }
              @case ('ops') { <sf-ops-panel /> }
            }
          </div>
        </aside>
      </div>

      <footer class="statusbar">
        <span class="mono status-hover"><sf-icon name="move" style="width:11px;height:11px;vertical-align:-1px" />
          {{ hoverText() }}</span>
        <span class="sep"></span>
        <span><b>{{ store.totalArea() | number: '1.1-1' }}</b> m² total</span>
        <span class="sep"></span>
        <span class="desktop-only"><b>{{ store.apCount() }}</b> APs · <b>{{ store.project().floors.length }}</b> floors</span>
        <span class="sep desktop-only"></span>
        <span class="desktop-only">{{ calibrationLabel() }}</span>
        <span class="spacer"></span>
        <button class="mobile-only status-band" (click)="cycleBand()" [attr.aria-label]="'Switch band, currently ' + bandLabel()">
          <sf-icon name="wifi" />{{ bandLabel() }} · {{ coveragePct() }}%
        </button>
        <span class="desktop-only">{{ store.theme() === 'dark' ? 'Dark' : 'Light' }} · {{ store.view() }}</span>
        <span class="sep desktop-only"></span>
        <button class="link-btn" (click)="store.helpOpen.set(true)"><kbd>?</kbd> shortcuts</button>
      </footer>
    </div>

    <div class="toasts" role="status" aria-live="polite">
      @for (toast of store.toasts(); track toast.id) {
        <div class="toast" [class]="toast.kind">
          <sf-icon [name]="toast.kind === 'error' ? 'alert' : toast.kind === 'success' ? 'check' : 'sparkles'" />
          <span class="grow">{{ toast.text }}</span>
          <button class="icon-btn sm" (click)="store.dismissToast(toast.id)" aria-label="Dismiss"><sf-icon name="x" /></button>
        </div>
      }
    </div>

    @if (store.helpOpen()) {
      <div class="dialog-backdrop" (click)="store.helpOpen.set(false)">
        <div class="dialog" (click)="$event.stopPropagation()" role="dialog" aria-modal="true" aria-label="Help">
          <div class="row between mb-8">
            <div>
              <h3>SignalForge</h3>
              <p class="small muted">Local-first Wi-Fi coverage planning with a real propagation model.</p>
            </div>
            <button class="icon-btn" (click)="store.helpOpen.set(false)" aria-label="Close"><sf-icon name="x" /></button>
          </div>
          <div class="grid2">
            <div>
              <div class="eyebrow mb-6">Tools</div>
              @for (tool of tools; track tool.key) {
                <div class="key-row"><span>{{ tool.label }}</span><kbd>{{ tool.hint }}</kbd></div>
              }
              <div class="key-row"><span>Fit to floor</span><kbd>F</kbd></div>
              <div class="key-row"><span>3D / 2D</span><kbd>3</kbd> <kbd>2</kbd></div>
            </div>
            <div>
              <div class="eyebrow mb-6">Everywhere</div>
              <div class="key-row"><span>Undo</span><kbd>⌘Z</kbd></div>
              <div class="key-row"><span>Redo</span><kbd>⇧⌘Z</kbd></div>
              <div class="key-row"><span>Save to cloud</span><kbd>⌘S</kbd></div>
              <div class="key-row"><span>Delete selection</span><kbd>Del</kbd></div>
              <div class="key-row"><span>Bands</span><kbd>1</kbd> <kbd>5</kbd> <kbd>6</kbd></div>
              <div class="key-row"><span>Grid · labels · rings</span><kbd>G</kbd> <kbd>L</kbd> <kbd>O</kbd></div>
            </div>
          </div>
          <div class="hr"></div>
          <div class="row between">
            <p class="tiny muted" style="max-width: 300px">
              Prediction follows ITU-R P.2040 material losses. It ignores reflections, so corners look darker than reality.
            </p>
            <div class="row gap-6">
              <button class="btn" (click)="store.startTour()">Take the tour</button>
              <button class="btn primary" (click)="store.helpOpen.set(false)">Got it</button>
            </div>
          </div>
        </div>
      </div>
    }

    @if (store.shareOpen()) {
      <div class="dialog-backdrop" (click)="store.shareOpen.set(false)">
        <div class="dialog" style="width:min(480px,100%)" (click)="$event.stopPropagation()" role="dialog" aria-modal="true" aria-label="Share">
          <div class="row between mb-8">
            <div><h3>Share this plan</h3><p class="small muted">A read-only link, stored in Redis for 30 days.</p></div>
            <button class="icon-btn" (click)="store.shareOpen.set(false)"><sf-icon name="x" /></button>
          </div>
          <div class="share-box">
            <input class="input" [value]="store.shareUrl()" readonly aria-label="Share URL" />
            <button class="btn primary" (click)="copyShare()"><sf-icon name="copy" /> Copy</button>
          </div>
          <p class="tiny muted mt-8">Anyone with the link can open and explore the plan, but not edit your original.</p>
          <div class="row gap-6 mt-10">
            <a class="btn grow" [href]="store.shareUrl()" target="_blank" rel="noopener"><sf-icon name="external" /> Open link</a>
            <button class="btn" (click)="store.shareOpen.set(false)">Done</button>
          </div>
        </div>
      </div>
    }

    @if (tourStep() !== null) {
      <div class="tour-backdrop">
        <div class="tour-card" role="dialog" aria-modal="true" aria-label="Guided tour">
          <div class="row between">
            <span class="eyebrow">Guided tour · {{ tourStep()! + 1 }} / {{ tour.length }}</span>
            <button class="icon-btn sm" (click)="store.closeTour()" aria-label="Close tour"><sf-icon name="x" /></button>
          </div>
          <h3 class="mt-6">{{ tour[tourStep() ?? 0].title }}</h3>
          <p class="small mt-4" style="color: var(--ink-2)">{{ tour[tourStep() ?? 0].body }}</p>
          <p class="tiny muted mt-6">{{ tour[tourStep() ?? 0].hint }}</p>
          <div class="row between mt-10">
            <div class="dots">
              @for (dot of tour; track $index) {
                <i [class.active]="$index === tourStep()"></i>
              }
            </div>
            <div class="row gap-6">
              <button class="btn ghost" (click)="store.closeTour()">Skip</button>
              <button class="btn primary" (click)="store.nextTourStep()">{{ tourStep() === tour.length - 1 ? 'Start planning' : 'Next' }}</button>
            </div>
          </div>
        </div>
      </div>
    }
  `,
  styles: [
    `
      :host { display: block; }
      .brand-text { display: block; }
      .sync .dot { background: currentColor; }
      .sync.mint { color: var(--mint); }
      .sync.amber { color: var(--amber); }
      .sync.red { color: var(--red); }
      .live-hud { gap: 7px; padding: 5px 9px; }
      .coverage-strip {
        display: flex; flex-direction: column; gap: 4px; width: min(300px, 42vw);
        padding: 9px 11px; border-radius: 12px; background: var(--panel);
        border: 1px solid var(--line); backdrop-filter: blur(16px); box-shadow: var(--shadow);
      }
      .coverage-strip .coverage-bar { height: 5px; }
      .legend-foot { display: flex; gap: 6px; margin-top: 7px; padding-top: 6px; border-top: 1px solid var(--line); font-size: 9.5px; color: var(--muted); }
      .legend .row.between h4 { margin: 0; }
      .empty-state { position: absolute; inset: 0; display: grid; place-items: center; z-index: 5; pointer-events: none; padding: 20px; }
      .empty-card {
        pointer-events: auto; width: min(380px, 100%); text-align: center; padding: 22px;
        border-radius: 18px; border: 1px solid var(--line-strong);
        background: rgba(12, 19, 27, 0.9); backdrop-filter: blur(18px); box-shadow: var(--shadow-lg);
      }
      [data-theme='light'] .empty-card { background: rgba(255, 255, 255, 0.94); }
      .empty-icon {
        width: 48px; height: 48px; margin: 0 auto 10px; border-radius: 14px; display: grid; place-items: center;
        background: var(--mint-soft); border: 1px solid rgba(47, 240, 168, 0.3); color: var(--mint);
      }
      .empty-icon sf-icon { width: 24px; height: 24px; }
      .empty-card h2 { font-size: 17px; margin-bottom: 6px; }
      .empty-card p { font-size: 12px; color: var(--muted); margin-bottom: 12px; }
      .empty-card .row { justify-content: center; margin-bottom: 8px; }
      .key-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 3px 0; font-size: 11.5px; color: var(--ink-2); }
      .share-box { display: flex; gap: 6px; }
      .share-box .input { font-family: var(--mono); font-size: 11px; }
      .tour-backdrop {
        position: fixed; inset: 0; z-index: 85; background: rgba(3, 6, 10, 0.32); backdrop-filter: blur(2px);
        display: flex; align-items: flex-end; justify-content: flex-start; padding: 24px; pointer-events: none;
      }
      .tour-card {
        pointer-events: auto; width: min(400px, 100%); padding: 16px; border-radius: 16px;
        border: 1px solid rgba(47, 240, 168, 0.3); background: rgba(10, 17, 24, 0.96);
        box-shadow: var(--shadow-lg); animation: card-in 0.3s var(--ease) both;
      }
      [data-theme='light'] .tour-card { background: rgba(255, 255, 255, 0.98); }
      .tour-card h3 { font-size: 15px; }
      .dots { display: flex; gap: 4px; }
      .dots i { width: 5px; height: 5px; border-radius: 50%; background: var(--line-strong); }
      .dots i.active { background: var(--mint); box-shadow: 0 0 8px var(--mint); }
      .link-btn { background: none; border: 0; color: var(--muted); font-size: 10.5px; display: flex; align-items: center; gap: 5px; padding: 0; }
      .link-btn:hover { color: var(--ink); }
      .scene-boot {
        position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center;
        justify-content: center; gap: 14px; color: var(--muted); font-size: 12px;
        background: radial-gradient(600px 300px at 50% 40%, rgba(47, 240, 168, 0.08), transparent 70%);
      }
      .scene-boot .ring {
        width: 34px; height: 34px; border-radius: 50%;
        border: 2px solid var(--line-strong); border-top-color: var(--mint);
        animation: sf-spin 0.9s linear infinite;
      }
      @keyframes sf-spin { to { transform: rotate(360deg); } }
      .sheet-handle { border: 0; background: none; color: var(--muted); touch-action: none; }
      .sheet-handle sf-icon { width: 14px; height: 14px; transition: transform 0.2s var(--ease); }
      .sheet-handle sf-icon.flip { transform: rotate(180deg); }
      .status-band {
        display: inline-flex; align-items: center; gap: 5px; background: none; border: 0;
        color: var(--muted); font-size: inherit; padding: 0; font-variant-numeric: tabular-nums;
      }
      .status-band sf-icon { width: 12px; height: 12px; }
      .status-band:hover { color: var(--ink); }
      @media (max-width: 900px) {
        .brand-text { display: none; }
        .share-btn { padding: 0 9px; }
        .coverage-strip { display: none; }
        .stage-hud.top { align-items: center; }
        .tour-backdrop { align-items: flex-end; padding: 12px; }
      }
      @media (max-width: 860px) {
        .empty-card { padding: 16px; }
        .empty-card h2 { font-size: 15px; margin-bottom: 4px; }
        .empty-card p { display: none; }
        .empty-icon { width: 40px; height: 40px; margin-bottom: 8px; }
        .empty-icon sf-icon { width: 20px; height: 20px; }
      }
      @media (max-width: 700px) {
        .live-hud { display: none; }
      }
    `,
  ],
})
export class StudioComponent {
  readonly store = inject(ProjectStore);
  readonly bandList = Object.values(BANDS);
  readonly tour = TOUR;
  readonly views = VIEWS;
  readonly tools = [
    { key: 'select' as const, label: 'Select & move', icon: 'cursor', hint: 'V' },
    { key: 'room' as const, label: 'Room', icon: 'square', hint: 'R' },
    { key: 'wall' as const, label: 'Wall run', icon: 'wall', hint: 'W' },
    { key: 'door' as const, label: 'Door', icon: 'door', hint: 'D' },
    { key: 'window' as const, label: 'Window', icon: 'window', hint: 'N' },
    { key: 'ap' as const, label: 'Access point', icon: 'wifi', hint: 'A' },
    { key: 'survey' as const, label: 'Survey spot', icon: 'pin', hint: 'S' },
    { key: 'erase' as const, label: 'Erase', icon: 'trash', hint: 'E' },
  ];

  readonly tabs = [
    { key: 'design' as const, label: 'Design', icon: 'square' },
    { key: 'wifi' as const, label: 'Wi-Fi', icon: 'wifi' },
    { key: 'optimize' as const, label: 'Optimise', icon: 'target' },
    { key: 'survey' as const, label: 'Survey', icon: 'pin' },
    { key: 'ops' as const, label: 'Ops', icon: 'activity' },
  ];

  readonly qualityList = QUALITY_BANDS;
  readonly inc = (n: number) => n + 1;
  readonly tourStep = computed(() => this.store.tourStep());
  readonly calibrationLabel = computed(() => {
    const cal = this.store.project().settings.calibration;
    return cal.fittedAt ? `calibrated · ${cal.readings ?? 0} readings` : 'published model';
  });

  readonly floors = computed(() => this.store.project().floors);
  readonly coveragePct = computed(() => this.store.stats()?.coveragePct ?? 0);
  readonly bandLabel = computed(() => BANDS[this.store.band()].label);
  readonly qualities = computed(() => {
    const stats = this.store.stats();
    return QUALITY_BANDS.map((q) => ({ ...q, pct: stats?.byQuality[q.key] ?? 0 }));
  });
  readonly emptyState = computed(() => {
    const floor = this.store.floor();
    return Boolean(floor && floor.rooms.length === 0 && floor.walls.length === 0 && floor.aps.length === 0);
  });
  readonly hoverText = computed(() => {
    const p = this.store.hover();
    return p ? `x ${p.x.toFixed(2)} · y ${p.y.toFixed(2)} m` : 'move the pointer over the plan';
  });
  readonly legend = computed<Legend | null>(() => {
    const field = this.store.field();
    if (!field) return null;
    return legendFor({
      field,
      project: this.store.project(),
      view: this.store.view(),
      auto: this.store.auto(),
      baseline: this.store.baseline(),
    });
  });
  readonly syncLabel = computed(() => {
    switch (this.store.syncState()) {
      case 'saving': return 'saving…';
      case 'synced': return 'synced';
      case 'offline': return 'local only';
      default: return 'draft';
    }
  });
  readonly syncTitle = computed(() => {
    switch (this.store.syncState()) {
      case 'synced': return 'Saved in Redis — available on every device';
      case 'saving': return 'Saving to the NestJS API…';
      case 'offline': return 'The API is unreachable, so this plan lives in your browser';
      default: return 'Changes are saved on this device';
    }
  });

  constructor() {
    this.store.init();
  }

  @HostListener('window:keydown', ['$event'])
  onKeydown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    const typing = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
    const mod = event.metaKey || event.ctrlKey;

    if (event.key === 'Escape') {
      this.store.helpOpen.set(false);
      this.store.shareOpen.set(false);
      this.store.tourStep.set(null);
      return;
    }
    if (typing) {
      if (mod && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void this.store.save();
      }
      return;
    }
    if (mod && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      event.shiftKey ? this.store.redo() : this.store.undo();
      return;
    }
    if (mod && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      this.store.redo();
      return;
    }
    if (mod && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void this.store.save();
      return;
    }
    if (mod) return;

    switch (event.key.toLowerCase()) {
      case 'v': this.store.setTool('select'); break;
      case 'r': this.store.setTool('room'); break;
      case 'w': this.store.setTool('wall'); break;
      case 'd': this.store.setTool('door'); break;
      case 'n': this.store.setTool('window'); break;
      case 'a': this.store.setTool('ap'); break;
      case 's': this.store.setTool('survey'); break;
      case 'e': this.store.setTool('erase'); break;
      case 'g': this.store.showGrid.set(!this.store.showGrid()); break;
      case 'l': this.store.showLabels.set(!this.store.showLabels()); break;
      case 'o': this.store.showRings.set(!this.store.showRings()); break;
      case 'f': this.store.fitTick.update(this.inc); break;
      case '2': this.store.setMode('2d'); break;
      case '3': this.store.setMode('3d'); break;
      case '1': this.store.setBand('2.4'); break;
      case '5': this.store.setBand('5'); break;
      case '6': this.store.setBand('6'); break;
      case 'delete':
      case 'backspace':
        this.store.deleteSelection();
        break;
      case '?':
        this.store.helpOpen.set(true);
        break;
      case 'p':
        this.store.exportPng();
        break;
      default:
        break;
    }
  }

  private sheetDragY: number | null = null;
  private sheetMoved = false;

  onSheetDown(event: PointerEvent): void {
    this.sheetDragY = event.clientY;
    this.sheetMoved = false;
  }

  onSheetMove(event: PointerEvent): void {
    if (this.sheetDragY !== null && Math.abs(event.clientY - this.sheetDragY) > 12) this.sheetMoved = true;
  }

  onSheetUp(event: PointerEvent): void {
    if (this.sheetDragY === null) return;
    const dy = event.clientY - this.sheetDragY;
    this.sheetDragY = null;
    if (!this.sheetMoved) return;
    if (dy > 28) this.store.sheetCollapsed.set(true);
    else if (dy < -28) this.store.sheetCollapsed.set(false);
  }

  toggleSheet(): void {
    if (this.sheetMoved) {
      this.sheetMoved = false;
      return;
    }
    this.store.sheetCollapsed.set(!this.store.sheetCollapsed());
  }

  togglePanel(): void {
    this.store.inspectorOpen.set(!this.store.inspectorOpen());
  }

  cycleBand(): void {
    const order = this.bandList.map((b) => b.band);
    const next = order[(order.indexOf(this.store.band()) + 1) % order.length];
    this.store.setBand(next);
  }

  rename(event: Event): void {
    this.store.setProjectName((event.target as HTMLInputElement).value);
  }

  copyShare(): void {
    const url = this.store.shareUrl();
    if (!url) return;
    void navigator.clipboard?.writeText(url).catch(() => undefined);
    this.store.toast('Link copied', 'success');
  }
}
