import { Injectable, computed, effect, inject, signal } from '@angular/core';
import {
  DEFAULT_SETTINGS,
  auditProject,
  blankProject,
  floorArea,
  planChannels,
  sampleProject,
  type AccessPoint,
  type AutoBandResult,
  type Band,
  type CalibrationResult,
  type ChannelPlan,
  type Field,
  type Floor,
  type ModelCalibration,
  type NeighbourNetwork,
  type Opening,
  type OpeningKind,
  type OptimizeMode,
  type OptimizeResult,
  type Project,
  type ProjectAudit,
  type Room,
  type SurveyPoint,
  type Vec2,
  type ViewKind,
  type Wall,
  type WallMaterial,
} from './engine';
import { ApiService } from './api.service';
import { ComputeService } from './compute.service';

export type Tool = 'select' | 'room' | 'wall' | 'door' | 'window' | 'ap' | 'survey' | 'erase';
export type Theme = 'dark' | 'light';
export type Panel = 'design' | 'wifi' | 'optimize' | 'survey' | 'ops';
export type Selection =
  | { kind: 'ap'; id: string }
  | { kind: 'wall'; id: string }
  | { kind: 'room'; id: string }
  | { kind: 'survey'; id: string }
  | { kind: 'stairwell'; id: string }
  | null;

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'success' | 'error';
  action?: { label: string; run: () => void };
}

const STORAGE_KEY = 'signalforge.project.v2';
const THEME_KEY = 'signalforge.theme.v1';
const TOUR_KEY = 'signalforge.tour.seen.v1';

export const TARGET_CHOICES = [
  { dbm: -55, label: 'Excellent', hint: 'Gigabit-class everywhere' },
  { dbm: -62, label: 'Good', hint: '4K streaming in every room' },
  { dbm: -67, label: 'Fair', hint: 'Balanced default' },
  { dbm: -72, label: 'Weak', hint: 'Calls and browsing only' },
];

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 6)}`;
}

function readTheme(): Theme {
  try {
    const stored = localStorage.getItem(THEME_KEY) as Theme | null;
    if (stored === 'dark' || stored === 'light') return stored;
    return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function loadLocal(): Project | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const project = JSON.parse(raw) as Project;
    if (!project?.floors?.length) return null;
    return normalizeProject(project);
  } catch {
    return null;
  }
}

function normalizeProject(project: Project): Project {
  const calibration = { ...DEFAULT_SETTINGS.calibration, ...project.settings?.calibration };
  // The bundled duplex was seeded with the old free-space fade rate. Bring it
  // up to the shipped indoor default without touching plans people drew.
  const isDemo = project.floors?.some((f) => f.id === 'floor-ground') && project.floors?.some((f) => f.id === 'floor-upper');
  if (isDemo && calibration.pathLossExponent === 2) {
    calibration.pathLossExponent = DEFAULT_SETTINGS.calibration.pathLossExponent;
  }
  return {
    ...project,
    settings: {
      ...DEFAULT_SETTINGS,
      ...project.settings,
      calibration,
      steering: { ...DEFAULT_SETTINGS.steering, ...project.settings?.steering },
    },
    floors: project.floors.map((f) => ({
      ...f,
      stairwells: f.stairwells ?? [],
      survey: f.survey ?? [],
      aps: (f.aps ?? []).map((a) => ({ ...a, radios: a.radios ?? [] })),
      walls: (f.walls ?? []).map((w) => ({ ...w, openings: w.openings ?? [] })),
      rooms: f.rooms ?? [],
    })),
    neighbours: project.neighbours ?? [],
    cellSize: project.cellSize ?? 0.2,
  };
}

@Injectable({ providedIn: 'root' })
export class ProjectStore {
  private readonly api = inject(ApiService);
  private readonly computeWorker = inject(ComputeService);

  /* ------------------------------------------------------------- document */
  readonly project = signal<Project>(loadLocal() ?? sampleProject());
  readonly floorIndex = signal(0);
  readonly band = signal<Band>('5');
  readonly view = signal<ViewKind>('signal');
  readonly tool = signal<Tool>('select');
  readonly selection = signal<Selection>(null);
  readonly mode = signal<'2d' | '3d'>('2d');
  readonly theme = signal<Theme>(readTheme());
  readonly panel = signal<Panel>('design');
  readonly inspectorOpen = signal(typeof window === 'undefined' ? true : window.innerWidth > 1120);
  readonly sheetCollapsed = signal(false);

  /* -------------------------------------------------------------- overlays */
  readonly showRings = signal(true);
  readonly showLabels = signal(true);
  readonly showGrid = signal(true);
  readonly showSurvey = signal(true);
  readonly legendOpen = signal(true);
  /** AP range lobes: the real −67 dBm boundary, wall shadows included. */
  readonly showRanges = signal(true);
  /** Quality iso-contours on the plan and the 3D coverage surface. */
  readonly showContours = signal(true);
  /** Furnished 3D model + footprint hints on the plan. */
  readonly showFurniture = signal(true);
  /** Extruded coverage terrain in the 3D view. */
  readonly showSurface = signal(true);
  readonly explode = signal(0.25);
  readonly autoRotate = signal(false);

  /* --------------------------------------------------------------- compute */
  readonly fields = signal<Record<string, Field>>({});
  readonly autos = signal<Record<string, AutoBandResult>>({});
  readonly baselines = signal<Record<string, Field>>({});
  readonly computeMs = signal(0);
  readonly busy = signal(false);

  /* -------------------------------------------------------------- analysis */
  readonly optimizeResult = signal<OptimizeResult | null>(null);
  readonly optimizeBusy = signal(false);
  readonly channelPlan = signal<ChannelPlan | null>(null);
  readonly calibration = signal<CalibrationResult | null>(null);
  readonly audit = signal<ProjectAudit | null>(null);
  readonly goalPct = signal(95);
  readonly notificationState = signal<string | null>(null);

  /* -------------------------------------------------------------------- ux */
  readonly toasts = signal<Toast[]>([]);
  readonly hover = signal<Vec2 | null>(null);
  readonly syncState = signal<'local' | 'saving' | 'synced' | 'offline'>('local');
  readonly undoDepth = signal(0);
  readonly redoDepth = signal(0);
  readonly helpOpen = signal(false);
  readonly shareOpen = signal(false);
  readonly shareUrl = signal<string | null>(null);
  readonly shareBusy = signal(false);
  readonly exportTick = signal(0);
  readonly fitTick = signal(0);
  readonly focusPoint = signal<Vec2 | null>(null);
  readonly tourStep = signal<number | null>(null);
  readonly savedPlans = this.api.plans;
  readonly online = this.api.online;

  /* --------------------------------------------------------------- derived */
  readonly floor = computed(() => {
    const floors = this.project().floors;
    return floors[Math.min(this.floorIndex(), floors.length - 1)] ?? floors[0];
  });

  readonly field = computed(() => {
    const f = this.floor();
    return f ? this.fields()[`${f.id}:${this.band()}`] ?? null : null;
  });

  readonly auto = computed(() => {
    const f = this.floor();
    return f ? this.autos()[f.id] ?? null : null;
  });

  readonly baseline = computed(() => {
    const f = this.floor();
    return f ? this.baselines()[`${f.id}:${this.band()}`] ?? null : null;
  });

  readonly stats = computed(() => this.field()?.stats ?? null);

  readonly totalArea = computed(() => this.project().floors.reduce((sum, f) => sum + floorArea(f), 0));

  readonly selectedAp = computed<AccessPoint | null>(() => {
    const sel = this.selection();
    if (sel?.kind !== 'ap') return null;
    return this.project().floors.flatMap((f) => f.aps).find((a) => a.id === sel.id) ?? null;
  });

  readonly selectedWall = computed<Wall | null>(() => {
    const sel = this.selection();
    const floor = this.floor();
    if (sel?.kind !== 'wall' || !floor) return null;
    return floor.walls.find((w) => w.id === sel.id) ?? null;
  });

  readonly selectedRoom = computed<Room | null>(() => {
    const sel = this.selection();
    const floor = this.floor();
    if (sel?.kind !== 'room' || !floor) return null;
    return floor.rooms.find((r) => r.id === sel.id) ?? null;
  });

  readonly selectedSurvey = computed<SurveyPoint | null>(() => {
    const sel = this.selection();
    const floor = this.floor();
    if (sel?.kind !== 'survey' || !floor) return null;
    return floor.survey.find((s) => s.id === sel.id) ?? null;
  });

  readonly apCount = computed(() => this.project().floors.reduce((n, f) => n + f.aps.length, 0));

  readonly allAps = computed(() => this.project().floors.flatMap((f) => f.aps.map((ap) => ({ ap, floor: f }))));

  private past: Project[] = [];
  private future: Project[] = [];
  private dragBase: Project | null = null;
  private computeTimer: ReturnType<typeof setTimeout> | null = null;
  private computeSeq = 0;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private toastSeq = 0;
  private initialized = false;

  constructor() {
    effect(() => {
      const project = this.project();
      const index = this.floorIndex();
      const band = this.band();
      const view = this.view();
      this.queueCompute(project, index, band, view);
    });

    effect(() => {
      const project = this.project();
      this.persistLocal(project);
    });

    effect(() => {
      const theme = this.theme();
      document.documentElement.setAttribute('data-theme', theme);
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', theme === 'dark' ? '#070b11' : '#eef2f7');
      try {
        localStorage.setItem(THEME_KEY, theme);
      } catch {
        /* private mode */
      }
    });

    effect(() => {
      const online = this.api.online();
      if (!online) {
        if (this.syncState() === 'saving') this.syncState.set('offline');
        return;
      }
      this.scheduleSync();
    });
  }

  init(): void {
    if (this.initialized) return;
    this.initialized = true;
    this.api.start();
    void this.api.listProjects();
    void this.loadSharedFromUrl();
    const planMatch =
      location.hash.match(/#\/p\/([A-Za-z0-9_-]+)/) ?? location.search.match(/[?&]p=([A-Za-z0-9_-]+)/);
    if (planMatch) void this.openPlan(planMatch[1]);
    try {
      localStorage.setItem(TOUR_KEY, '1');
    } catch {
      /* ignore */
    }
  }

  /* ------------------------------------------------------------- compute */

  private queueCompute(project: Project, index: number, band: Band, view: ViewKind): void {
    if (this.computeTimer) clearTimeout(this.computeTimer);
    this.computeTimer = setTimeout(() => void this.runCompute(project, index, band, view), 80);
  }

  private async runCompute(project: Project, index: number, band: Band, view: ViewKind): Promise<void> {
    const floor = project.floors[index];
    if (!floor) return;
    const seq = ++this.computeSeq;
    this.busy.set(true);
    try {
      const result = await this.computeWorker.compute(project, index, band, {
        cellSize: project.cellSize,
        wantAuto: view === 'auto',
        wantBaseline: view === 'change',
      });
      if (seq !== this.computeSeq) return;
      this.fields.update((map) => ({ ...map, [`${floor.id}:${band}`]: result.field }));
      if (result.auto) this.autos.update((map) => ({ ...map, [floor.id]: result.auto! }));
      if (result.baseline) this.baselines.update((map) => ({ ...map, [`${floor.id}:${band}`]: result.baseline! }));
      this.computeMs.set(result.elapsedMs);
    } catch (err) {
      this.toast(`Coverage engine: ${(err as Error).message}`, 'error');
    } finally {
      if (seq === this.computeSeq) this.busy.set(false);
    }
  }

  recompute(): void {
    this.queueCompute(this.project(), this.floorIndex(), this.band(), this.view());
  }

  /* ------------------------------------------------------------ navigation */

  setFloor(index: number): void {
    if (index < 0 || index >= this.project().floors.length) return;
    this.floorIndex.set(index);
    this.selection.set(null);
    this.fitTick.update((n) => n + 1);
  }

  setBand(band: Band): void {
    this.band.set(band);
  }

  setView(view: ViewKind): void {
    this.view.set(view);
    if (view === 'change' && !this.project().baseline) this.captureBaseline();
  }

  setTool(tool: Tool): void {
    this.tool.set(tool);
    if (tool !== 'select') this.selection.set(null);
  }

  setMode(mode: '2d' | '3d'): void {
    this.mode.set(mode);
  }

  setTheme(theme: Theme): void {
    this.theme.set(theme);
  }

  toggleTheme(): void {
    this.theme.set(this.theme() === 'dark' ? 'light' : 'dark');
  }

  setPanel(panel: Panel): void {
    this.panel.set(panel);
    this.inspectorOpen.set(true);
    this.sheetCollapsed.set(false);
  }

  select(selection: Selection): void {
    this.selection.set(selection);
    if (selection?.kind === 'ap') this.panel.set('wifi');
  }

  focus(point: Vec2): void {
    this.focusPoint.set({ ...point });
  }

  /* -------------------------------------------------------------- editing */

  private commit(mutator: (draft: Project) => void): void {
    const current = this.project();
    const draft = structuredClone(current);
    mutator(draft);
    draft.updatedAt = new Date().toISOString();
    this.past.push(current);
    if (this.past.length > 80) this.past.shift();
    this.future = [];
    this.project.set(draft);
    this.publishHistory();
    this.scheduleSync();
  }

  beginDrag(): void {
    if (!this.dragBase) this.dragBase = this.project();
  }

  drag(mutator: (draft: Project) => void): void {
    const draft = structuredClone(this.project());
    mutator(draft);
    this.project.set(draft);
  }

  endDrag(changed = true): void {
    if (this.dragBase && changed) {
      this.past.push(this.dragBase);
      if (this.past.length > 80) this.past.shift();
      this.future = [];
      this.publishHistory();
      this.scheduleSync();
    }
    this.dragBase = null;
  }

  undo(): void {
    const previous = this.past.pop();
    if (!previous) return;
    this.future.push(this.project());
    this.project.set(previous);
    this.publishHistory();
    this.scheduleSync();
    this.toast('Undone', 'info');
  }

  redo(): void {
    const next = this.future.pop();
    if (!next) return;
    this.past.push(this.project());
    this.project.set(next);
    this.publishHistory();
    this.scheduleSync();
  }

  private publishHistory(): void {
    this.undoDepth.set(this.past.length);
    this.redoDepth.set(this.future.length);
  }

  setProjectName(name: string): void {
    const trimmed = name.trim();
    if (!trimmed || trimmed === this.project().name) return;
    this.commit((draft) => {
      draft.name = trimmed;
    });
  }

  setUnits(units: 'metric' | 'imperial'): void {
    this.commit((draft) => {
      draft.units = units;
    });
  }

  setRegion(region: 'US' | 'EU'): void {
    this.commit((draft) => {
      draft.region = region;
    });
  }

  setDfs(dfs: boolean): void {
    this.commit((draft) => {
      draft.dfs = dfs;
    });
  }

  setTarget(dbm: number): void {
    this.commit((draft) => {
      draft.settings.targetDbm = dbm;
    });
  }

  updateSettings(patch: Partial<Project['settings']>): void {
    this.commit((draft) => {
      draft.settings = { ...draft.settings, ...patch };
    });
  }

  updateFloor(id: string, patch: Partial<Floor>): void {
    this.commit((draft) => {
      const floor = draft.floors.find((f) => f.id === id);
      if (floor) Object.assign(floor, patch);
    });
  }

  addFloor(): void {
    const current = this.floor();
    const level = Math.max(...this.project().floors.map((f) => f.level)) + 1;
    const floor: Floor = {
      id: uid('floor'),
      name: `Floor ${level + 1}`,
      level,
      storeyHeight: current?.storeyHeight ?? 2.8,
      slab: 'concrete',
      walls: [],
      rooms: [],
      stairwells: [],
      aps: [],
      survey: [],
    };
    this.commit((draft) => {
      draft.floors.push(floor);
    });
    this.floorIndex.set(this.project().floors.length - 1);
    this.fitTick.update((n) => n + 1);
    this.toast(`Added ${floor.name}`, 'success');
  }

  duplicateFloor(): void {
    const source = this.floor();
    if (!source) return;
    const copy: Floor = structuredClone(source);
    copy.id = uid('floor');
    copy.name = `${source.name} copy`;
    copy.level = Math.max(...this.project().floors.map((f) => f.level)) + 1;
    copy.aps = copy.aps.map((a) => ({ ...a, id: uid('ap'), floorId: copy.id }));
    copy.survey = [];
    copy.walls = copy.walls.map((w) => ({ ...w, id: uid('w'), openings: w.openings.map((o) => ({ ...o, id: uid('o') })) }));
    copy.rooms = copy.rooms.map((r) => ({ ...r, id: uid('r') }));
    copy.stairwells = copy.stairwells.map((s) => ({ ...s, id: uid('st') }));
    this.commit((draft) => {
      draft.floors.push(copy);
    });
    this.floorIndex.set(this.project().floors.length - 1);
    this.fitTick.update((n) => n + 1);
  }

  removeFloor(index = this.floorIndex()): void {
    if (this.project().floors.length <= 1) {
      this.toast('A plan needs at least one floor', 'error');
      return;
    }
    this.commit((draft) => {
      draft.floors.splice(index, 1);
    });
    this.floorIndex.set(Math.max(0, Math.min(index, this.project().floors.length - 1)));
    this.fitTick.update((n) => n + 1);
  }

  /* ------------------------------------------------------------------- aps */

  addAp(x: number, y: number): AccessPoint | null {
    const floor = this.floor();
    if (!floor) return null;
    const ap: AccessPoint = {
      id: uid('ap'),
      name: `Access point ${this.apCount() + 1}`,
      kind: 'ap',
      floorId: floor.id,
      x,
      y,
      height: 1.4,
      radios: [
        { band: '2.4', channel: 6, width: 20, txPower: 20 },
        { band: '5', channel: 36, width: 80, txPower: 23 },
        { band: '6', channel: 37, width: 160, txPower: 18 },
      ],
    };
    this.commit((draft) => {
      draft.floors.find((f) => f.id === floor.id)?.aps.push(ap);
    });
    this.select({ kind: 'ap', id: ap.id });
    return ap;
  }

  updateAp(id: string, patch: Partial<AccessPoint>): void {
    this.commit((draft) => {
      for (const floor of draft.floors) {
        const ap = floor.aps.find((a) => a.id === id);
        if (ap) Object.assign(ap, patch);
      }
    });
  }

  moveAp(id: string, x: number, y: number): void {
    this.drag((draft) => {
      for (const floor of draft.floors) {
        const ap = floor.aps.find((a) => a.id === id);
        if (ap) {
          ap.x = x;
          ap.y = y;
        }
      }
    });
  }

  removeAp(id: string): void {
    this.commit((draft) => {
      for (const floor of draft.floors) floor.aps = floor.aps.filter((a) => a.id !== id);
    });
    this.selection.set(null);
  }

  updateRadio(apId: string, band: Band, patch: Partial<AccessPoint['radios'][number]>): void {
    this.commit((draft) => {
      const ap = draft.floors.flatMap((f) => f.aps).find((a) => a.id === apId);
      const radio = ap?.radios.find((r) => r.band === band);
      if (radio) Object.assign(radio, patch);
    });
  }

  toggleBand(apId: string, band: Band): void {
    this.commit((draft) => {
      const ap = draft.floors.flatMap((f) => f.aps).find((a) => a.id === apId);
      if (!ap) return;
      const has = ap.radios.some((r) => r.band === band);
      if (has) ap.radios = ap.radios.filter((r) => r.band !== band);
      else
        ap.radios.push({
          band,
          channel: band === '2.4' ? 6 : band === '5' ? 36 : 37,
          width: band === '2.4' ? 20 : band === '5' ? 80 : 160,
          txPower: band === '2.4' ? 20 : band === '5' ? 23 : 18,
        });
    });
  }

  /* ----------------------------------------------------------------- walls */

  addWall(a: Vec2, b: Vec2, material: WallMaterial = 'drywall'): void {
    const floor = this.floor();
    if (!floor) return;
    const wall: Wall = {
      id: uid('w'),
      a,
      b,
      material,
      thickness: material === 'brick' ? 0.24 : 0.12,
      height: floor.storeyHeight,
      openings: [],
    };
    this.commit((draft) => {
      draft.floors.find((f) => f.id === floor.id)?.walls.push(wall);
    });
  }

  updateWall(id: string, patch: Partial<Wall>): void {
    this.commit((draft) => {
      for (const floor of draft.floors) {
        const wall = floor.walls.find((w) => w.id === id);
        if (wall) Object.assign(wall, patch);
      }
    });
  }

  addOpening(wallId: string, kind: OpeningKind, offset: number, width = kind === 'window' ? 1.2 : 0.9): void {
    this.commit((draft) => {
      for (const floor of draft.floors) {
        const wall = floor.walls.find((w) => w.id === wallId);
        if (!wall) continue;
        const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
        const clamped = Math.max(0.05, Math.min(length - width - 0.05, offset));
        wall.openings.push({ id: uid('o'), kind, offset: clamped, width });
      }
    });
  }

  removeOpening(wallId: string, openingId: string): void {
    this.commit((draft) => {
      for (const floor of draft.floors) {
        const wall = floor.walls.find((w) => w.id === wallId);
        if (wall) wall.openings = wall.openings.filter((o) => o.id !== openingId);
      }
    });
  }

  /* ----------------------------------------------------------------- rooms */

  addRoom(points: Vec2[], name?: string): Room | null {
    const floor = this.floor();
    if (!floor || points.length < 3) return null;
    const room: Room = {
      id: uid('r'),
      name: name ?? `Room ${floor.rooms.length + 1}`,
      points,
    };
    this.commit((draft) => {
      draft.floors.find((f) => f.id === floor.id)?.rooms.push(room);
    });
    this.select({ kind: 'room', id: room.id });
    return room;
  }

  updateRoom(id: string, patch: Partial<Room>): void {
    this.commit((draft) => {
      for (const floor of draft.floors) {
        const room = floor.rooms.find((r) => r.id === id);
        if (room) Object.assign(room, patch);
      }
    });
  }

  addStairwell(points: Vec2[]): void {
    const floor = this.floor();
    if (!floor || points.length < 3) return;
    this.commit((draft) => {
      draft.floors.find((f) => f.id === floor.id)?.stairwells.push({ id: uid('st'), points });
    });
  }

  /* --------------------------------------------------------------- surveys */

  addSurvey(x: number, y: number, dbm: number, band: Band): SurveyPoint | null {
    const floor = this.floor();
    if (!floor) return null;
    const point: SurveyPoint = {
      id: uid('s'),
      name: `Spot ${floor.survey.length + 1}`,
      floorId: floor.id,
      x,
      y,
      dbm,
      band,
      width: 80,
    };
    this.commit((draft) => {
      draft.floors.find((f) => f.id === floor.id)?.survey.push(point);
    });
    this.select({ kind: 'survey', id: point.id });
    return point;
  }

  updateSurvey(id: string, patch: Partial<SurveyPoint>): void {
    this.commit((draft) => {
      for (const floor of draft.floors) {
        const survey = floor.survey.find((s) => s.id === id);
        if (survey) Object.assign(survey, patch);
      }
    });
  }

  removeSurvey(id: string): void {
    this.commit((draft) => {
      for (const floor of draft.floors) floor.survey = floor.survey.filter((s) => s.id !== id);
    });
    this.selection.set(null);
  }

  /* ------------------------------------------------------------ neighbours */

  addNeighbour(neighbour: Omit<NeighbourNetwork, 'id'>): void {
    this.commit((draft) => {
      draft.neighbours.push({ ...neighbour, id: uid('nb') });
    });
  }

  removeNeighbour(id: string): void {
    this.commit((draft) => {
      draft.neighbours = draft.neighbours.filter((n) => n.id !== id);
    });
  }

  /* --------------------------------------------------------------- delete */

  deleteSelection(): void {
    const sel = this.selection();
    if (!sel) return;
    if (sel.kind === 'ap') this.removeAp(sel.id);
    else if (sel.kind === 'survey') this.removeSurvey(sel.id);
    else
      this.commit((draft) => {
        const floor = draft.floors[this.floorIndex()];
        if (!floor) return;
        if (sel.kind === 'wall') floor.walls = floor.walls.filter((w) => w.id !== sel.id);
        if (sel.kind === 'room') floor.rooms = floor.rooms.filter((r) => r.id !== sel.id);
        if (sel.kind === 'stairwell') floor.stairwells = floor.stairwells.filter((s) => s.id !== sel.id);
      });
    this.selection.set(null);
  }

  /* --------------------------------------------------------------- analysis */

  async optimize(mode: OptimizeMode, options: { cloud?: boolean } = {}): Promise<void> {
    const project = this.project();
    const floorIndex = this.floorIndex();
    const band = this.band();
    this.optimizeBusy.set(true);
    this.optimizeResult.set(null);
    try {
      let result: OptimizeResult | null = null;
      if (options.cloud && this.api.online()) {
        result = await this.api.cloudOptimize(project, floorIndex, band, mode, this.goalPct());
      }
      if (!result) {
        const { optimize } = await import('./engine');
        result = optimize(project, { floorIndex, band, mode, goalPct: this.goalPct(), maxAdd: 4 });
      }
      this.optimizeResult.set(result);
      this.panel.set('optimize');
      this.toast(result.notes, result.afterPct > result.beforePct ? 'success' : 'info');
    } catch (err) {
      this.toast(`Optimizer failed: ${(err as Error).message}`, 'error');
    } finally {
      this.optimizeBusy.set(false);
    }
  }

  applyOptimize(): void {
    const result = this.optimizeResult();
    const floor = this.floor();
    if (!result || !floor) return;
    this.commit((draft) => {
      for (const move of result.moves) {
        for (const f of draft.floors) {
          const ap = f.aps.find((a) => a.id === move.apId);
          if (ap) {
            ap.x = move.to.x;
            ap.y = move.to.y;
          }
        }
      }
      const target = draft.floors.find((f) => f.id === floor.id);
      if (target) for (const ap of result.added) target.aps.push({ ...ap, floorId: target.id });
    });
    this.optimizeResult.set(null);
    this.toast('Placement applied — drag any AP to fine-tune it', 'success');
  }

  planChannels(): void {
    try {
      const plan = planChannels(this.project());
      this.channelPlan.set(plan);
      this.panel.set('wifi');
      this.toast(plan.note, plan.conflictsAfter === 0 ? 'success' : 'info');
    } catch (err) {
      this.toast(`Channel planner: ${(err as Error).message}`, 'error');
    }
  }

  applyChannels(): void {
    const plan = this.channelPlan();
    if (!plan) return;
    this.commit((draft) => {
      for (const p of plan.plans) {
        if (p.suggested === null) continue;
        const ap = draft.floors.flatMap((f) => f.aps).find((a) => a.id === p.apId);
        const radio = ap?.radios.find((r) => r.band === p.band);
        if (radio) {
          radio.channel = p.suggested;
          radio.width = p.suggestedWidth;
        }
      }
    });
    this.channelPlan.set(null);
    this.toast('Channels applied to every radio', 'success');
  }

  async runCalibration(): Promise<void> {
    const project = this.project();
    const readings = project.floors.flatMap((f) =>
      f.survey.map((s) => ({ floorId: f.id, x: s.x, y: s.y, band: s.band, dbm: s.dbm, name: s.name })),
    );
    if (!readings.length) {
      this.toast('Add a few survey readings first', 'error');
      return;
    }
    const { calibrate } = await import('./engine');
    const result = calibrate(project, readings);
    this.calibration.set(result);
    this.panel.set('survey');
    this.toast(result.summary, 'info');
  }

  applyCalibration(): void {
    const result = this.calibration();
    if (!result) return;
    this.commit((draft) => {
      draft.settings.calibration = { ...result.suggested };
    });
    this.toast('Model calibrated to your readings', 'success');
  }

  resetCalibration(): void {
    this.commit((draft) => {
      draft.settings.calibration = structuredClone(DEFAULT_SETTINGS.calibration);
    });
    this.calibration.set(null);
    this.toast('Model reset to published defaults', 'info');
  }

  captureBaseline(): void {
    const baselineAps = this.project().floors.flatMap((f) => f.aps.map((a) => structuredClone(a)));
    this.commit((draft) => {
      draft.baseline = {
        aps: baselineAps,
        label: 'Today — where the router stands',
        capturedAt: new Date().toISOString(),
      };
    });
    this.toast('Saved this layout as “today” for the change map', 'success');
  }

  async runAudit(notify = false): Promise<void> {
    const project = this.project();
    const goal = this.goalPct();
    try {
      const remote = this.api.online() ? await this.api.audit(project, goal, notify) : null;
      if (remote) {
        this.audit.set(remote.audit);
        if (notify) {
          this.notificationState.set(remote.notification?.delivered ? 'Sent to Power Automate' : remote.notification?.reason ?? 'Not sent');
        }
      } else {
        const { auditProject } = await import('./engine');
        this.audit.set(auditProject(project, goal));
      }
      this.panel.set('ops');
      this.toast(this.audit()?.headline ?? 'Audit complete', this.audit()?.pass ? 'success' : 'info');
    } catch (err) {
      this.toast(`Audit failed: ${(err as Error).message}`, 'error');
    }
  }

  async sweep(): Promise<void> {
    const res = await this.api.sweep(this.goalPct(), false);
    this.toast(res?.summary ?? 'Could not reach the API for a sweep', res ? 'success' : 'error');
    if (res) void this.api.listProjects();
  }

  async sendTestAlert(): Promise<void> {
    const res = await this.api.testAlert(`Test from ${this.project().name}`);
    this.notificationState.set(res?.delivered ? 'Delivered to Power Automate' : res?.reason ?? 'Failed');
    this.toast(res?.delivered ? 'Test alert delivered' : `Alert not delivered: ${res?.reason ?? 'unknown'}`, res?.delivered ? 'success' : 'error');
  }

  /* ------------------------------------------------------------ persistence */

  private persistLocal(project: Project): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
      } catch {
        /* quota */
      }
    }, 260);
  }

  private scheduleSync(): void {
    if (!this.api.online()) {
      this.syncState.set('offline');
      return;
    }
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncState.set('saving');
    this.syncTimer = setTimeout(() => void this.syncNow(), 1400);
  }

  async syncNow(): Promise<void> {
    const project = this.project();
    const saved = await this.api.saveProject(project);
    this.syncState.set(saved ? 'synced' : 'offline');
    if (saved) void this.api.listProjects();
  }

  async save(): Promise<void> {
    this.syncState.set('saving');
    const saved = await this.api.saveProject(this.project());
    this.syncState.set(saved ? 'synced' : 'offline');
    this.toast(
      saved ? 'Saved to your cloud workspace (Redis)' : 'Saved on this device — the API is unreachable',
      saved ? 'success' : 'info',
    );
    if (saved) void this.api.listProjects();
  }

  async openPlan(id: string): Promise<void> {
    const project = await this.api.loadProject(id);
    if (!project) {
      this.toast('Could not load that plan', 'error');
      return;
    }
    this.loadProject(normalizeProject(project));
    this.toast(`Opened “${project.name}”`, 'success');
  }

  loadProject(project: Project): void {
    this.past = [];
    this.future = [];
    this.publishHistory();
    this.project.set(normalizeProject(project));
    this.floorIndex.set(0);
    this.selection.set(null);
    this.optimizeResult.set(null);
    this.channelPlan.set(null);
    this.fitTick.update((n) => n + 1);
  }

  async deletePlan(id: string): Promise<void> {
    if (!confirm('Delete this saved plan? This cannot be undone.')) return;
    const ok = await this.api.deleteProject(id);
    this.toast(ok ? 'Plan deleted' : 'Delete failed', ok ? 'success' : 'error');
    if (ok) void this.api.listProjects();
  }

  async share(): Promise<void> {
    this.shareBusy.set(true);
    try {
      await this.syncNow();
      const link = await this.api.share(this.project().id);
      if (!link) {
        this.toast('Share needs the API — is it running?', 'error');
        return;
      }
      const url = `${location.origin}${location.pathname}#/s/${link.token}`;
      this.shareUrl.set(url);
      this.shareOpen.set(true);
      await navigator.clipboard?.writeText(url).catch(() => undefined);
      this.toast('Share link copied — valid for 30 days', 'success');
    } finally {
      this.shareBusy.set(false);
    }
  }

  private async loadSharedFromUrl(): Promise<void> {
    const match = location.hash.match(/#\/s\/([A-Za-z0-9_-]+)/) ?? location.search.match(/[?&]share=([A-Za-z0-9_-]+)/);
    if (!match) return;
    const project = await this.api.shared(match[1]);
    if (project) {
      this.loadProject(project);
      this.toast(`Opened shared plan “${project.name}”`, 'success');
    } else {
      this.toast('That share link has expired', 'error');
    }
  }

  exportJson(): void {
    const blob = new Blob([JSON.stringify(this.project(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${this.project().name.replace(/[^\w-]+/g, '-').toLowerCase()}.signalforge.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    this.toast('Plan exported as JSON', 'success');
  }

  async importJson(file: File): Promise<void> {
    try {
      const text = await file.text();
      const project = JSON.parse(text) as Project;
      if (!project.floors?.length) throw new Error('No floors in file');
      this.loadProject(project);
      this.toast(`Imported “${project.name}”`, 'success');
    } catch (err) {
      this.toast(`Import failed: ${(err as Error).message}`, 'error');
    }
  }

  exportPng(): void {
    this.exportTick.update((n) => n + 1);
  }

  newProject(): void {
    if (!confirm('Start a new blank plan? The current plan stays saved in your library.')) return;
    this.loadProject(blankProject('New home'));
    this.toast('Blank plan ready — draw a room to begin', 'info');
  }

  loadSample(): void {
    this.loadProject(sampleProject());
    this.toast('Demo duplex loaded', 'success');
  }

  /* ------------------------------------------------------------------ misc */

  toast(text: string, kind: Toast['kind'] = 'info', action?: Toast['action']): void {
    const id = ++this.toastSeq;
    this.toasts.update((list) => [...list.slice(-2), { id, text, kind, action }]);
    setTimeout(() => this.dismissToast(id), kind === 'error' ? 6500 : 4200);
  }

  dismissToast(id: number): void {
    this.toasts.update((list) => list.filter((t) => t.id !== id));
  }

  nextTourStep(): void {
    const step = this.tourStep();
    if (step === null) return;
    if (step >= TOUR.length - 1) this.tourStep.set(null);
    else this.tourStep.set(step + 1);
  }

  closeTour(): void {
    this.tourStep.set(null);
    try {
      localStorage.setItem(TOUR_KEY, '1');
    } catch {
      /* ignore */
    }
  }

  startTour(): void {
    this.helpOpen.set(false);
    this.tourStep.set(0);
  }
}

export const TOUR: Array<{ title: string; body: string; hint: string }> = [
  {
    title: 'Welcome to SignalForge',
    body: 'Draw your home to scale, drop in a router, and see where the Wi-Fi actually reaches — on 2.4, 5 and 6 GHz, in 2D and 3D.',
    hint: 'This is a real two-storey demo plan. Everything you change recomputes in under a second.',
  },
  {
    title: 'Pick a floor, then a band',
    body: 'Use the floor chips above the map to move between storeys, and the band pills to compare 2.4, 5 and 6 GHz. 2.4 reaches furthest; 6 is fastest but stops at walls.',
    hint: 'Try the Auto band view: it shows the band a phone would actually pick in each spot.',
  },
  {
    title: 'Move the router',
    body: 'Select the router and drag it. The heatmap follows live, and the coverage bar at the bottom tells you how much of the floor reaches your target.',
    hint: 'Locked access points (the padlock) never move when the optimizer runs.',
  },
  {
    title: 'Let the optimizer do it',
    body: 'The Optimise tab finds the best spot, adds one more AP, or works out how many you need to hit a goal. Preview first, then apply in one undo step.',
    hint: 'It scores hundreds of positions a few centimetres apart, using the same physics as the map.',
  },
  {
    title: 'Check it in 3D',
    body: 'Switch to 3D to see every floor stacked, pull them apart, and watch signal leak through stairwells and slabs. Orbit, zoom, and click an AP to edit it.',
    hint: 'Press 3 at any time, or drag the Explode slider.',
  },
  {
    title: 'Prove it with a walk-around',
    body: 'Add survey readings where you stood with your phone, then calibrate. The model bends to your walls, and the Ops tab can post the audit to Teams through Power Automate.',
    hint: 'Only a handful of readings are needed — the fit stays inside published limits.',
  },
];
