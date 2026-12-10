import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  ViewChild,
  effect,
  inject,
  signal,
} from '@angular/core';
import {
  BANDS,
  QUALITY_BANDS,
  WALL_MATERIALS,
  pointInPolygon,
  qualityOf,
  wallPieces,
  type AccessPoint,
  type Band,
  type Field,
  type Floor,
  type SurveyPoint,
  type Vec2,
  type ViewKind,
  type Wall,
} from '../../core/engine';
import { ProjectStore, type Selection } from '../../core/project.store';
import { AP_PALETTE, legendFor, paintField, type PaintedField } from '../../core/paint';
import { coverageOutline, isoSegments, loopsPath, rangeArea, rangeOutline } from '../../core/engine';
import { furnishFloor, type FurniturePiece } from '../../core/furnish';
import { IconComponent } from '../ui/icon.component';

interface Camera {
  cx: number;
  cy: number;
  zoom: number;
}

interface Hit {
  kind: 'ap' | 'wall' | 'room' | 'survey';
  id: string;
  distance: number;
}

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const MIN_ZOOM = 6;
const MAX_ZOOM = 260;

@Component({
  selector: 'sf-floor-canvas',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <canvas #canvas class="map" [style.cursor]="cursor()" (pointerdown)="onPointerDown($event)" (pointermove)="onPointerMove($event)"
      (pointerup)="onPointerUp($event)" (pointercancel)="onPointerUp($event)" (pointerleave)="onPointerLeave()"
      (wheel)="onWheel($event)" (dblclick)="onDoubleClick($event)" (contextmenu)="$event.preventDefault()"></canvas>

    <div class="zoom-controls">
      <button class="icon-btn sm" (click)="zoomBy(1.25)" title="Zoom in" aria-label="Zoom in"><sf-icon name="plus" /></button>
      <button class="icon-btn sm" (click)="zoomBy(0.8)" title="Zoom out" aria-label="Zoom out"><sf-icon name="minus" /></button>
      <button class="icon-btn sm" (click)="fit()" title="Fit the floor (F)" aria-label="Fit to floor"><sf-icon name="maximize" /></button>
    </div>

    @if (toolHint(); as hint) {
      <div class="tool-hint">
        <span class="dot"></span>{{ hint }}
        <kbd>Esc</kbd>
      </div>
    }
  `,
  styles: [
    `
      :host { position: absolute; inset: 0; display: block; overflow: hidden; touch-action: none; }
      .map { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
      .zoom-controls {
        position: absolute; right: 14px; bottom: 78px; z-index: 5;
        display: flex; flex-direction: column; gap: 2px; padding: 4px;
        background: var(--panel); border: 1px solid var(--line); border-radius: 11px;
        backdrop-filter: blur(14px); box-shadow: var(--shadow);
      }
      .tool-hint {
        position: absolute; left: 50%; bottom: 58px; transform: translateX(-50%);
        display: flex; align-items: center; gap: 8px;
        padding: 7px 11px; border-radius: 10px; border: 1px solid rgba(47, 240, 168, 0.28);
        background: rgba(10, 26, 22, 0.9); color: var(--ink); font-size: 11.5px;
        box-shadow: var(--shadow); z-index: 6; pointer-events: none; white-space: nowrap;
      }
      .tool-hint .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--mint); box-shadow: 0 0 10px var(--mint); }
      .tool-hint kbd { margin-left: 2px; }
      @media (max-width: 860px) {
        .zoom-controls { bottom: 10px; top: auto; right: 8px; }
        .zoom-controls .icon-btn { width: 34px; height: 34px; }
        .tool-hint {
          top: 58px; bottom: auto; left: 50%; transform: translateX(-50%);
          font-size: 10.5px; max-width: calc(100% - 24px); white-space: normal; text-align: center;
        }
      }
      @media (max-width: 860px) and (max-height: 560px) {
        .zoom-controls { right: 8px; }
        .tool-hint { top: 50px; }
      }
    `,
  ],
})
export class FloorCanvasComponent implements AfterViewInit, OnDestroy {
  private readonly store = inject(ProjectStore);
  @ViewChild('canvas', { static: true }) canvasRef!: ElementRef<HTMLCanvasElement>;

  private ctx!: CanvasRenderingContext2D;
  private dpr = 1;
  private width = 1;
  private height = 1;
  private cam: Camera = { cx: 6, cy: 4.5, zoom: 60 };
  private raf = 0;
  private painted: PaintedField | null = null;
  private paintedKey = '';
  private needsFit = true;
  private resizeObserver: ResizeObserver | null = null;
  private pointers = new Map<number, { x: number; y: number }>();
  private pinchStart: {
    distance: number;
    zoom: number;
    cx: number;
    cy: number;
    focal: Vec2;
    mid: { x: number; y: number };
  } | null = null;

  private drag:
    | { kind: 'pan'; start: { x: number; y: number }; cx: number; cy: number; moved: boolean }
    | { kind: 'ap'; id: string; moved: boolean; offset: Vec2 }
    | { kind: 'room'; start: Vec2; current: Vec2 }
    | { kind: 'wall-end'; wallId: string; end: 'a' | 'b' }
    | null = null;

  private drawingWall: Vec2[] = [];
  private wallCursor: Vec2 | null = null;

  readonly cursor = signal('default');
  readonly toolHint = signal<string | null>(null);

  constructor() {
    effect(() => {
      // Dependencies: anything that changes the picture.
      this.store.project();
      this.store.field();
      this.store.view();
      this.store.auto();
      this.store.baseline();
      this.store.selection();
      this.store.floor();
      this.store.showRings();
      this.store.showLabels();
      this.store.showGrid();
      this.store.showSurvey();
      this.store.showRanges();
      this.store.showContours();
      this.store.showFurniture();
      this.store.tool();
      this.store.theme();
      this.store.legendOpen();
      this.scheduleRender();
      this.updateCursor();
    });

    effect(() => {
      const tick = this.store.fitTick();
      if (tick >= 0) {
        this.needsFit = true;
        this.scheduleRender();
      }
    });

    effect(() => {
      const point = this.store.focusPoint();
      if (!point) return;
      const floor = this.store.floor();
      if (!floor) return;
      this.cam.cx = point.x;
      this.cam.cy = point.y;
      this.scheduleRender();
    });

    effect(() => {
      const tick = this.store.exportTick();
      if (tick > 0) setTimeout(() => this.exportPng(), 40);
    });

    effect(() => {
      const tool = this.store.tool();
      this.drawingWall = [];
      this.wallCursor = null;
      const hints: Record<string, string> = {
        room: 'Drag a rectangle to add a room',
        wall: 'Click corners · double-click or Enter to finish the wall run',
        door: 'Click a wall to cut a doorway',
        window: 'Click a wall to add a window',
        ap: 'Click to place an access point',
        survey: 'Click where you measured — then edit the dBm value in the Survey tab',
        erase: 'Click a wall, room, AP or pin to delete it',
      };
      this.toolHint.set(hints[tool] ?? null);
      this.scheduleRender();
      this.updateCursor();
    });
  }

  ngAfterViewInit(): void {
    const canvas = this.canvasRef.nativeElement;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    this.ctx = ctx;
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
    setTimeout(() => this.fit(), 30);
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    cancelAnimationFrame(this.raf);
  }

  @HostListener('window:keydown', ['$event'])
  onKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      this.drawingWall = [];
      this.wallCursor = null;
      this.drag = null;
      this.scheduleRender();
    }
    if (event.key === 'Enter' && this.drawingWall.length >= 2) {
      this.finishWallRun();
      event.preventDefault();
    }
  }

  /* ------------------------------------------------------------------ view */

  private resize(): void {
    const canvas = this.canvasRef.nativeElement;
    const rect = canvas.getBoundingClientRect();
    this.dpr = Math.min(2.5, window.devicePixelRatio || 1);
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    canvas.width = Math.round(this.width * this.dpr);
    canvas.height = Math.round(this.height * this.dpr);
    if (this.needsFit) this.fit();
    else this.scheduleRender();
  }

  fit(): void {
    const floor = this.store.floor();
    if (!floor || !this.width) return;
    const b = this.boundsOf(floor);
    if (!Number.isFinite(b.minX)) return;
    const bw = Math.max(1, b.maxX - b.minX);
    const bh = Math.max(1, b.maxY - b.minY);
    this.cam = {
      cx: (b.minX + b.maxX) / 2,
      cy: (b.minY + b.maxY) / 2,
      zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.min(this.width / bw, this.height / bh) * 0.82)),
    };
    this.needsFit = false;
    this.scheduleRender();
  }

  zoomBy(factor: number): void {
    this.cam.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.cam.zoom * factor));
    this.scheduleRender();
  }

  private boundsOf(floor: Floor): { minX: number; minY: number; maxX: number; maxY: number } {
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    const add = (x: number, y: number) => {
      b.minX = Math.min(b.minX, x);
      b.minY = Math.min(b.minY, y);
      b.maxX = Math.max(b.maxX, x);
      b.maxY = Math.max(b.maxY, y);
    };
    for (const room of floor.rooms) for (const p of room.points) add(p.x, p.y);
    for (const wall of floor.walls) {
      add(wall.a.x, wall.a.y);
      add(wall.b.x, wall.b.y);
    }
    for (const ap of floor.aps) add(ap.x, ap.y);
    if (!Number.isFinite(b.minX)) {
      return { minX: 0, minY: 0, maxX: 12, maxY: 9 };
    }
    return b;
  }

  private toWorld(sx: number, sy: number): Vec2 {
    return {
      x: this.cam.cx + (sx - this.width / 2) / this.cam.zoom,
      y: this.cam.cy + (sy - this.height / 2) / this.cam.zoom,
    };
  }

  private toScreen(p: Vec2): { x: number; y: number } {
    return {
      x: (p.x - this.cam.cx) * this.cam.zoom + this.width / 2,
      y: (p.y - this.cam.cy) * this.cam.zoom + this.height / 2,
    };
  }

  /* -------------------------------------------------------------- painting */

  private scheduleRender(): void {
    if (!this.ctx) return;
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.render());
  }

  private render(): void {
    const canvas = this.canvasRef.nativeElement;
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    const floor = this.store.floor();
    if (!floor) return;
    const project = this.store.project();
    const field = this.store.field();
    const view = this.store.view();

    if (this.store.showGrid()) this.drawGrid();
    this.drawRooms(floor);
    if (field) this.drawHeatmap(field, view);
    if (this.store.showRanges() && field) this.drawRanges(floor, field);
    if (this.store.showContours() && field) this.drawContours(field);
    if (this.store.showFurniture()) this.drawFurniture(floor);
    this.drawStairwells(floor);
    this.drawWalls(floor);
    if (this.store.showLabels()) this.drawRoomLabels(floor, field);
    if (this.store.showRings()) this.drawAps(floor, field);
    else this.drawAps(floor, null, false);
    if (this.store.showSurvey()) this.drawSurvey(floor, field);
    this.drawDrawPreview();
    this.drawScaleBar();
  }

  private drawGrid(): void {
    const ctx = this.ctx;
    const zoom = this.cam.zoom;
    const step = zoom > 90 ? 0.5 : zoom > 38 ? 1 : 2;
    const bounds = this.viewWorldBounds();
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = this.store.theme() === 'dark' ? 'rgba(255,255,255,0.038)' : 'rgba(9,20,32,0.055)';
    ctx.beginPath();
    for (let x = Math.floor(bounds.minX / step) * step; x <= bounds.maxX; x += step) {
      const sx = this.toScreen({ x, y: 0 }).x;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, this.height);
    }
    for (let y = Math.floor(bounds.minY / step) * step; y <= bounds.maxY; y += step) {
      const sy = this.toScreen({ x: 0, y }).y;
      ctx.moveTo(0, sy);
      ctx.lineTo(this.width, sy);
    }
    ctx.stroke();
    ctx.restore();
  }

  private viewWorldBounds() {
    const tl = this.toWorld(0, 0);
    const br = this.toWorld(this.width, this.height);
    return { minX: tl.x, minY: tl.y, maxX: br.x, maxY: br.y };
  }

  private drawRooms(floor: Floor): void {
    const ctx = this.ctx;
    ctx.save();
    floor.rooms.forEach((room, index) => {
      const selected = this.store.selection()?.kind === 'room' && this.store.selection()?.id === room.id;
      ctx.beginPath();
      room.points.forEach((p, i) => {
        const s = this.toScreen(p);
        if (i === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      ctx.closePath();
      ctx.fillStyle = room.color
        ? hexAlpha(room.color, selected ? 0.2 : 0.09)
        : `rgba(142,173,210,${selected ? 0.16 : 0.05})`;
      ctx.fill();
      ctx.strokeStyle = selected ? 'rgba(47,240,168,0.65)' : 'rgba(255,255,255,0.06)';
      ctx.lineWidth = selected ? 1.6 : 1;
      if (selected) ctx.setLineDash([5, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      void index;
    });
    ctx.restore();
  }

  private drawRoomLabels(floor: Floor, field: Field | null): void {
    const ctx = this.ctx;
    const zoom = this.cam.zoom;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const room of floor.rooms) {
      const c = centroid(room.points);
      const s = this.toScreen(c);
      if (s.x < -40 || s.x > this.width + 40 || s.y < -20 || s.y > this.height + 20) continue;
      const stat = field?.stats.rooms.find((r) => r.roomId === room.id);
      const area = Math.abs(polygonAreaSigned(room.points));
      const showArea = zoom > 26 && area > 1.2;
      ctx.font = `600 ${zoom > 44 ? 11 : 10}px ${getComputedStyle(document.body).fontFamily}`;
      ctx.fillStyle = this.store.theme() === 'dark' ? 'rgba(233,242,250,0.82)' : 'rgba(12,23,33,0.82)';
      ctx.shadowColor = this.store.theme() === 'dark' ? 'rgba(0,0,0,0.85)' : 'rgba(255,255,255,0.9)';
      ctx.shadowBlur = 6;
      ctx.fillText(room.name, s.x, s.y - (showArea ? 6 : 0));
      if (showArea) {
        ctx.font = `500 9.5px ${getComputedStyle(document.body).fontFamily}`;
        ctx.fillStyle = this.store.theme() === 'dark' ? 'rgba(132,151,169,0.9)' : 'rgba(92,112,132,0.95)';
        ctx.fillText(`${area.toFixed(1)} m²${stat ? ` · ${Math.round(stat.coveragePct)}%` : ''}`, s.x, s.y + 7);
      }
      ctx.shadowBlur = 0;
    }
    ctx.restore();
  }

  private drawHeatmap(field: Field, view: ViewKind): void {
    const key = `${field.floorId}:${field.band}:${view}:${fieldVersion(field)}`;
    if (key !== this.paintedKey) {
      this.painted = paintField(
        {
          field,
          project: this.store.project(),
          view,
          auto: this.store.auto(),
          baseline: this.store.baseline(),
        },
        1,
      );
      this.paintedKey = key;
    }
    if (!this.painted) return;
    const p = this.painted;
    const ctx = this.ctx;
    const tl = this.toScreen({ x: p.x0, y: p.y0 });
    const w = p.cols * p.cell * this.cam.zoom;
    const h = p.rows * p.cell * this.cam.zoom;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.globalAlpha = 0.96;
    ctx.drawImage(p.canvas, tl.x, tl.y, w, h);
    ctx.restore();
  }

  /**
   * Quality iso-contours. These are the same thresholds as the legend, traced
   * through the solver raster, so the lines bend around walls exactly where
   * the prediction does.
   */
  private drawContours(field: Field): void {
    const ctx = this.ctx;
    const project = this.store.project();
    const target = project.settings.targetDbm;
    const dark = this.store.theme() === 'dark';
    const levels = QUALITY_BANDS.map((band) => band.min)
      .filter((level) => level < target && level > -90)
      .sort((a, b) => a - b);

    ctx.save();
    ctx.lineJoin = 'round';
    for (const level of levels) {
      const segments = isoSegments(field, level);
      if (!segments.length) continue;
      const quality = QUALITY_BANDS.find((band) => band.min === level);
      ctx.beginPath();
      for (const segment of segments) {
        const a = this.toScreen(segment.a);
        const b = this.toScreen(segment.b);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.strokeStyle = hexAlpha(quality?.color ?? '#8497a9', dark ? 0.34 : 0.42);
      ctx.lineWidth = 1;
      ctx.setLineDash([]);
      ctx.stroke();
    }

    const edge = coverageOutline(field, target);
    if (edge.length) {
      const path = loopsPath(edge, (p) => this.toScreen(p));
      ctx.setLineDash([]);
      ctx.strokeStyle = dark ? 'rgba(3, 9, 13, 0.55)' : 'rgba(255, 255, 255, 0.65)';
      ctx.lineWidth = 3.4;
      ctx.stroke(path);
      ctx.strokeStyle = dark ? 'rgba(47, 240, 168, 0.82)' : 'rgba(10, 160, 109, 0.85)';
      ctx.lineWidth = 1.6;
      ctx.stroke(path);

      if (this.store.showLabels() && this.cam.zoom > 34) {
        const loop = edge[0];
        let top = loop.points[0];
        for (const p of loop.points) if (p.y < top.y) top = p;
        const s = this.toScreen(top);
        if (s.x > 10 && s.x < this.width - 10 && s.y > 24 && s.y < this.height - 10) {
          const label = `usable edge · ${target} dBm`;
          ctx.font = `600 9px ${getComputedStyle(document.body).fontFamily}`;
          const w = ctx.measureText(label).width + 14;
          roundRect(ctx, s.x - w / 2, s.y - 20, w, 16, 8);
          ctx.fillStyle = dark ? 'rgba(5, 12, 17, 0.88)' : 'rgba(255, 255, 255, 0.92)';
          ctx.fill();
          ctx.strokeStyle = dark ? 'rgba(47, 240, 168, 0.4)' : 'rgba(10, 160, 109, 0.35)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = dark ? 'rgba(47, 240, 168, 0.95)' : 'rgba(10, 160, 109, 0.95)';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, s.x, s.y - 12);
        }
      }
    }
    ctx.restore();
  }

  /** Per-AP usable range at the target, drawn as the real wall-aware envelope. */
  private drawRanges(floor: Floor, field: Field): void {
    const ctx = this.ctx;
    const target = this.store.project().settings.targetDbm;
    const selectedId = this.store.selection()?.kind === 'ap' ? this.store.selection()?.id : null;
    const dark = this.store.theme() === 'dark';

    floor.aps.forEach((ap) => {
      const index = field.apIds.indexOf(ap.id);
      if (index < 0) return;
      const loops = rangeOutline(field, index, target);
      if (!loops.length) return;
      const color = AP_PALETTE[index % AP_PALETTE.length];
      const selected = ap.id === selectedId;
      const path = loopsPath(loops, (p) => this.toScreen(p));

      ctx.save();
      ctx.fillStyle = hexAlpha(color, selected ? 0.13 : 0.065);
      ctx.fill(path, 'evenodd');
      ctx.strokeStyle = hexAlpha(color, selected ? 0.9 : 0.42);
      ctx.lineWidth = selected ? 1.7 : 1.1;
      ctx.setLineDash(selected ? [] : [6, 5]);
      ctx.stroke(path);
      ctx.restore();

      if (!this.store.showLabels() || this.cam.zoom < 30) return;
      const loop = loops[0];
      const radius = Math.sqrt(rangeArea(field, index, target) / Math.PI);
      if (!(radius > 0.4)) return;
      let top = loop.points[0];
      for (const p of loop.points) if (p.y < top.y) top = p;
      const s = this.toScreen(top);
      if (s.x < 20 || s.x > this.width - 20 || s.y < 30 || s.y > this.height - 20) return;
      const label = `${ap.name.split(' ')[0]} · ${radius.toFixed(1)} m`;
      ctx.save();
      ctx.font = `600 9px ${getComputedStyle(document.body).fontFamily}`;
      const w = ctx.measureText(label).width + 12;
      roundRect(ctx, s.x - w / 2, s.y - 17, w, 15, 7.5);
      ctx.fillStyle = dark ? 'rgba(5, 12, 17, 0.85)' : 'rgba(255, 255, 255, 0.92)';
      ctx.fill();
      ctx.strokeStyle = hexAlpha(color, 0.45);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = hexAlpha(color, 0.98);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, s.x, s.y - 9.5);
      ctx.restore();
    });
  }

  /** Furniture footprints: enough to read the room, never enough to hide signal. */
  private drawFurniture(floor: Floor): void {
    if (this.cam.zoom < 15) return;
    const ctx = this.ctx;
    const zoom = this.cam.zoom;
    const dark = this.store.theme() === 'dark';
    const pieces = furnitureFor(floor);
    ctx.save();
    for (const piece of pieces) {
      const s = this.toScreen(piece);
      if (s.x < -60 || s.x > this.width + 60 || s.y < -60 || s.y > this.height + 60) continue;
      const w = piece.w * zoom;
      const d = piece.d * zoom;
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(piece.rot);
      if (piece.kind === 'rug') {
        roundRect(ctx, -w / 2, -d / 2, w, d, 2);
        ctx.fillStyle = dark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(12, 23, 33, 0.045)';
        ctx.fill();
        ctx.restore();
        continue;
      }
      roundRect(ctx, -w / 2, -d / 2, w, d, Math.min(4, Math.min(w, d) * 0.24));
      ctx.fillStyle = dark ? 'rgba(214, 232, 248, 0.06)' : 'rgba(22, 42, 62, 0.06)';
      ctx.fill();
      ctx.strokeStyle = dark ? 'rgba(214, 232, 248, 0.18)' : 'rgba(22, 42, 62, 0.2)';
      ctx.lineWidth = 1;
      ctx.stroke();
      if (Math.min(w, d) > 9) {
        ctx.beginPath();
        ctx.moveTo(-w / 2 + 3, d / 2 - 3.5);
        ctx.lineTo(w / 2 - 3, d / 2 - 3.5);
        ctx.strokeStyle = dark ? 'rgba(214, 232, 248, 0.1)' : 'rgba(22, 42, 62, 0.12)';
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  private drawWalls(floor: Floor): void {
    const ctx = this.ctx;
    const zoom = this.cam.zoom;
    const dark = this.store.theme() === 'dark';
    ctx.save();
    for (const wall of floor.walls) {
      const selected = this.store.selection()?.kind === 'wall' && this.store.selection()?.id === wall.id;
      const meta = WALL_MATERIALS[wall.material];
      const thickness = Math.max(1.6, wall.thickness * zoom);
      const a = this.toScreen(wall.a);
      const b = this.toScreen(wall.b);

      ctx.lineCap = 'butt';
      ctx.strokeStyle = dark ? 'rgba(0,0,0,0.5)' : 'rgba(30,50,70,0.18)';
      ctx.lineWidth = thickness + 2.4;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      ctx.strokeStyle = meta?.color ?? '#9aa7b5';
      ctx.lineWidth = thickness;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      if (selected) {
        ctx.strokeStyle = 'rgba(47,240,168,0.95)';
        ctx.lineWidth = thickness + 3;
        ctx.globalAlpha = 0.5;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.globalAlpha = 1;
        const mid = this.toScreen({ x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 });
        const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
        this.label(`${length.toFixed(2)} m · ${meta?.label ?? ''}`, mid.x, mid.y - 14, '#2ff0a8');
      }

      // Openings: erase the wall stroke, then draw the joinery.
      for (const piece of wallPieces(wall)) {
        if (piece.solid) continue;
        const op = piece.opening!;
        const pa = this.toScreen(piece.a);
        const pb = this.toScreen(piece.b);
        ctx.strokeStyle = op.kind === 'window' ? '#7fd4e8' : op.kind === 'arch' ? '#2ff0a8' : '#b98252';
        ctx.lineWidth = Math.max(2.2, thickness * 0.72);
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();

        if (op.kind === 'door' && zoom > 26) {
          const dir = Math.atan2(pb.y - pa.y, pb.x - pa.x);
          const r = Math.hypot(pb.x - pa.x, pb.y - pa.y);
          ctx.strokeStyle = dark ? 'rgba(255,255,255,0.22)' : 'rgba(30,50,70,0.3)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(pa.x, pa.y, r, dir - Math.PI / 2, dir);
          ctx.stroke();
        }
        if (op.kind === 'window' && zoom > 20) {
          ctx.strokeStyle = 'rgba(127,212,232,0.5)';
          ctx.lineWidth = Math.max(1.4, thickness * 0.4);
          const nx = -(pb.y - pa.y);
          const ny = pb.x - pa.x;
          const len = Math.hypot(nx, ny) || 1;
          const off = Math.max(2, thickness * 0.48);
          ctx.beginPath();
          ctx.moveTo(pa.x + (nx / len) * off, pa.y + (ny / len) * off);
          ctx.lineTo(pb.x + (nx / len) * off, pb.y + (ny / len) * off);
          ctx.stroke();
        }
      }
    }

    // Vertex handles for the selected wall.
    const sel = this.store.selection();
    if (sel?.kind === 'wall') {
      const wall = floor.walls.find((w) => w.id === sel.id);
      if (wall) {
        for (const p of [wall.a, wall.b]) {
          const s = this.toScreen(p);
          ctx.beginPath();
          ctx.arc(s.x, s.y, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = '#0b1118';
          ctx.fill();
          ctx.strokeStyle = '#2ff0a8';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  private drawStairwells(floor: Floor): void {
    const ctx = this.ctx;
    ctx.save();
    for (const stair of floor.stairwells) {
      const selected = this.store.selection()?.kind === 'stairwell' && this.store.selection()?.id === stair.id;
      ctx.beginPath();
      stair.points.forEach((p, i) => {
        const s = this.toScreen(p);
        if (i === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(90,107,125,0.28)';
      ctx.fill();
      ctx.strokeStyle = selected ? 'rgba(47,240,168,0.8)' : 'rgba(255,255,255,0.18)';
      ctx.lineWidth = selected ? 1.6 : 1;
      ctx.stroke();
      ctx.save();
      ctx.clip();
      ctx.strokeStyle = 'rgba(255,255,255,0.1)';
      const bounds = this.viewWorldBounds();
      const step = 12;
      for (let x = this.toScreen({ x: bounds.minX, y: 0 }).x; x < this.width + this.height; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x - this.height, this.height);
        ctx.stroke();
      }
      ctx.restore();
      const c = centroid(stair.points);
      const s = this.toScreen(c);
      ctx.font = `600 9px ${getComputedStyle(document.body).fontFamily}`;
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.textAlign = 'center';
      ctx.fillText('STAIRWELL', s.x, s.y);
    }
    ctx.restore();
  }

  private drawAps(floor: Floor, field: Field | null, rings = true): void {
    const ctx = this.ctx;
    const zoom = this.cam.zoom;
    const selectedId = this.store.selection()?.kind === 'ap' ? this.store.selection()?.id : null;
    const target = this.store.project().settings.targetDbm;

    floor.aps.forEach((ap, index) => {
      const s = this.toScreen(ap);
      const color = AP_PALETTE[index % AP_PALETTE.length];
      const selected = ap.id === selectedId;
      const dark = this.store.theme() === 'dark';

      if (rings) {
        const reach = field && !this.store.showRanges() ? reachRadius(field, ap, target) : null;
        if (reach && reach > 0.6) {
          ctx.save();
          ctx.strokeStyle = color;
          ctx.globalAlpha = 0.22;
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 6]);
          ctx.beginPath();
          ctx.arc(s.x, s.y, reach * zoom, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
          if (zoom > 30) {
            const labelPos = this.toScreen({ x: ap.x + reach * 0.72, y: ap.y - reach * 0.72 });
            ctx.save();
            ctx.font = `500 9px ${getComputedStyle(document.body).fontFamily}`;
            ctx.fillStyle = hexAlpha(color, 0.85);
            ctx.fillText(`≈ ${reach.toFixed(1)} m at ${target} dBm`, labelPos.x, labelPos.y);
            ctx.restore();
          }
        }
        const gradient = ctx.createRadialGradient(s.x, s.y, 2, s.x, s.y, Math.max(26, zoom * 3.4));
        gradient.addColorStop(0, hexAlpha(color, 0.34));
        gradient.addColorStop(1, hexAlpha(color, 0));
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(s.x, s.y, Math.max(26, zoom * 3.4), 0, Math.PI * 2);
        ctx.fill();
      }

      if (selected) {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(s.x, s.y, 15, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = 16;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 6.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(s.x, s.y, 6.4, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = dark ? '#05130d' : '#05130d';
      ctx.beginPath();
      ctx.arc(s.x, s.y, 1.8, 0, Math.PI * 2);
      ctx.fill();

      if (this.store.showLabels()) {
        const name = ap.name.length > 22 ? `${ap.name.slice(0, 21)}…` : ap.name;
        ctx.font = `600 9.5px ${getComputedStyle(document.body).fontFamily}`;
        const w = ctx.measureText(name).width;
        roundRect(ctx, s.x - w / 2 - 5, s.y + 10, w + 10, 15, 5);
        ctx.fillStyle = dark ? 'rgba(9,14,20,0.86)' : 'rgba(255,255,255,0.92)';
        ctx.fill();
        ctx.strokeStyle = hexAlpha(color, 0.35);
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = hexAlpha(color, 0.95);
        ctx.textAlign = 'center';
        ctx.fillText(name, s.x, s.y + 20);
        if (ap.locked) {
          ctx.fillStyle = dark ? 'rgba(255,255,255,0.5)' : 'rgba(12,23,33,0.6)';
          ctx.font = '9px sans-serif';
          ctx.fillText('locked', s.x, s.y + 35);
        }
      }
    });
  }

  private drawSurvey(floor: Floor, field: Field | null): void {
    const ctx = this.ctx;
    const selectedId = this.store.selection()?.kind === 'survey' ? this.store.selection()?.id : null;
    for (const point of floor.survey) {
      const s = this.toScreen(point);
      const q = QUALITY_BANDS.find((b) => b.key === qualityOf(point.dbm));
      const predicted = field ? this.predictFor(field, point) : null;
      const selected = point.id === selectedId;
      const color = q?.color ?? '#ff5d73';
      const active = point.band === this.store.band();

      ctx.save();
      ctx.globalAlpha = active ? 1 : 0.42;
      ctx.beginPath();
      ctx.arc(s.x, s.y, selected ? 7 : 5.4, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(s.x, s.y, 1.6, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();

      if (this.store.showLabels()) {
        const text = `${Math.round(point.dbm)}`;
        ctx.font = `600 9px ${getComputedStyle(document.body).fontFamily}`;
        const w = ctx.measureText(text).width + 10;
        roundRect(ctx, s.x - w / 2, s.y + 8, w, 13, 4);
        ctx.fillStyle = 'rgba(9,14,20,0.8)';
        ctx.fill();
        ctx.fillStyle = color;
        ctx.textAlign = 'center';
        ctx.fillText(text, s.x, s.y + 17);

        if (predicted !== null) {
          const error = Math.round(predicted - point.dbm);
          if (Math.abs(error) >= 3) {
            ctx.fillStyle = Math.abs(error) > 8 ? '#ff8a3d' : '#ffd166';
            ctx.font = `600 8.5px ${getComputedStyle(document.body).fontFamily}`;
            ctx.textAlign = 'left';
            ctx.fillText(`${error > 0 ? '+' : ''}${error} dB`, s.x + 9, s.y - 7);
          }
        }
      }
      ctx.restore();
    }
  }

  private predictFor(field: Field, point: SurveyPoint): number | null {
    const col = Math.floor((point.x - field.x0) / field.cell);
    const row = Math.floor((point.y - field.y0) / field.cell);
    if (col < 0 || row < 0 || col >= field.cols || row >= field.rows) return null;
    const value = field.best[row * field.cols + col];
    return value <= -900 ? null : value;
  }

  private drawDrawPreview(): void {
    const ctx = this.ctx;
    if (this.drag?.kind === 'room') {
      const a = this.toScreen(this.drag.start);
      const b = this.toScreen(this.drag.current);
      ctx.save();
      ctx.fillStyle = 'rgba(47,240,168,0.1)';
      ctx.strokeStyle = 'rgba(47,240,168,0.8)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 4]);
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const w = Math.abs(b.x - a.x);
      const h = Math.abs(b.y - a.y);
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);
      const widthM = Math.abs(this.drag.current.x - this.drag.start.x);
      const heightM = Math.abs(this.drag.current.y - this.drag.start.y);
      this.label(`${widthM.toFixed(2)} × ${heightM.toFixed(2)} m · ${(widthM * heightM).toFixed(1)} m²`, x + w / 2, y - 10, '#2ff0a8');
      ctx.restore();
    }

    if (this.drawingWall.length) {
      ctx.save();
      ctx.strokeStyle = 'rgba(47,240,168,0.9)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      this.drawingWall.forEach((p, i) => {
        const s = this.toScreen(p);
        if (i === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      if (this.wallCursor) {
        const s = this.toScreen(this.wallCursor);
        ctx.lineTo(s.x, s.y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      for (const p of this.drawingWall) {
        const s = this.toScreen(p);
        ctx.beginPath();
        ctx.arc(s.x, s.y, 3.4, 0, Math.PI * 2);
        ctx.fillStyle = '#2ff0a8';
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawScaleBar(): void {
    const ctx = this.ctx;
    const candidates = [0.5, 1, 2, 5, 10, 20];
    const targetPx = 92;
    let metres = candidates[0];
    for (const c of candidates) {
      if (c * this.cam.zoom <= targetPx) metres = c;
    }
    const px = metres * this.cam.zoom;
    const x = this.width - px - 22;
    const y = this.height - 22;
    const dark = this.store.theme() === 'dark';
    ctx.save();
    ctx.strokeStyle = dark ? 'rgba(233,242,250,0.7)' : 'rgba(12,23,33,0.7)';
    ctx.fillStyle = ctx.strokeStyle as string;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y - 4);
    ctx.lineTo(x, y);
    ctx.lineTo(x + px, y);
    ctx.lineTo(x + px, y - 4);
    ctx.stroke();
    ctx.font = `500 9.5px ${getComputedStyle(document.body).fontFamily}`;
    ctx.textAlign = 'center';
    ctx.fillText(metres >= 1 ? `${metres} m` : `${metres * 100} cm`, x + px / 2, y - 7);
    ctx.restore();
  }

  private label(text: string, x: number, y: number, color: string): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = `600 9.5px ${getComputedStyle(document.body).fontFamily}`;
    const w = ctx.measureText(text).width;
    roundRect(ctx, x - w / 2 - 6, y - 11, w + 12, 16, 5);
    ctx.fillStyle = 'rgba(6,12,18,0.88)';
    ctx.fill();
    ctx.strokeStyle = hexAlpha(color, 0.4);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  /* -------------------------------------------------------------- interaction */

  private updateCursor(): void {
    const tool = this.store.tool();
    this.cursor.set(
      tool === 'select' ? (this.drag?.kind === 'pan' ? 'grabbing' : 'default') : tool === 'erase' ? 'not-allowed' : 'crosshair',
    );
  }

  private localPoint(event: PointerEvent | WheelEvent | MouseEvent): { x: number; y: number } {
    const rect = this.canvasRef.nativeElement.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private hitTest(world: Vec2, screen: { x: number; y: number }): Hit | null {
    const floor = this.store.floor();
    if (!floor) return null;
    let best: Hit | null = null;
    for (const ap of floor.aps) {
      const s = this.toScreen(ap);
      const d = Math.hypot(s.x - screen.x, s.y - screen.y);
      if (d < 15 && (!best || d < best.distance)) best = { kind: 'ap', id: ap.id, distance: d };
    }
    for (const point of floor.survey) {
      const s = this.toScreen(point);
      const d = Math.hypot(s.x - screen.x, s.y - screen.y);
      if (d < 12 && (!best || d < best.distance)) best = { kind: 'survey', id: point.id, distance: d };
    }
    for (const wall of floor.walls) {
      const d = pointSegDistance(world, wall.a, wall.b) * this.cam.zoom;
      if (d < 9 && (!best || d < best.distance)) best = { kind: 'wall', id: wall.id, distance: d };
    }
    for (const room of floor.rooms) {
      if (pointInPolygon(world, room.points) && !best) best = { kind: 'room', id: room.id, distance: 1000 };
    }
    return best;
  }

  onPointerDown(event: PointerEvent): void {
    if (event.button === 2) return;
    const local = this.localPoint(event);
    const world = this.toWorld(local.x, local.y);
    this.pointers.set(event.pointerId, local);
    (event.target as HTMLElement).setPointerCapture?.(event.pointerId);

    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const mid = this.toWorld((a.x + b.x) / 2, (a.y + b.y) / 2);
      this.pinchStart = {
        distance: Math.hypot(a.x - b.x, a.y - b.y),
        zoom: this.cam.zoom,
        cx: this.cam.cx,
        cy: this.cam.cy,
        focal: mid,
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      };
      return;
    }

    const tool = this.store.tool();
    const snapped = this.snap(world, event);

    if (tool === 'select') {
      const hit = this.hitTest(world, local);
      if (hit) {
        this.store.select({ kind: hit.kind, id: hit.id } as Selection);
        if (hit.kind === 'ap') {
          const ap = this.store.floor()!.aps.find((a) => a.id === hit.id)!;
          if (!ap.locked) {
            this.store.beginDrag();
            this.drag = { kind: 'ap', id: ap.id, moved: false, offset: { x: ap.x - world.x, y: ap.y - world.y } };
          }
        }
        if (hit.kind === 'wall' && this.cam.zoom > 40) {
          const wall = this.store.floor()!.walls.find((w) => w.id === hit.id)!;
          const da = Math.hypot(wall.a.x - world.x, wall.a.y - world.y);
          const db = Math.hypot(wall.b.x - world.x, wall.b.y - world.y);
          if (Math.min(da, db) * this.cam.zoom < 12) this.drag = { kind: 'wall-end', wallId: wall.id, end: da < db ? 'a' : 'b' };
        }
        this.scheduleRender();
        return;
      }
      this.drag = { kind: 'pan', start: local, cx: this.cam.cx, cy: this.cam.cy, moved: false };
      this.updateCursor();
      return;
    }

    if (tool === 'room') {
      this.drag = { kind: 'room', start: snapped, current: snapped };
      return;
    }

    if (tool === 'wall') {
      if (this.drawingWall.length >= 1) {
        const last = this.drawingWall[this.drawingWall.length - 1];
        if (Math.hypot(last.x - snapped.x, last.y - snapped.y) > 0.05) this.drawingWall.push(snapped);
      } else {
        this.drawingWall.push(snapped);
      }
      this.wallCursor = snapped;
      this.scheduleRender();
      return;
    }

    if (tool === 'door' || tool === 'window') {
      const hit = this.hitTest(world, local);
      if (hit?.kind === 'wall') {
        const wall = this.store.floor()!.walls.find((w) => w.id === hit.id)!;
        const t = projectParam(wall, world);
        const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
        const width = tool === 'window' ? 1.4 : 0.9;
        this.store.addOpening(wall.id, tool === 'window' ? 'window' : 'door', t * length - width / 2, width);
        this.store.select({ kind: 'wall', id: wall.id });
      } else {
        this.store.toast('Click directly on a wall to cut an opening', 'info');
      }
      return;
    }

    if (tool === 'ap') {
      this.store.addAp(snapped.x, snapped.y);
      return;
    }

    if (tool === 'survey') {
      const band = this.store.band();
      const field = this.store.field();
      const col = field ? Math.floor((snapped.x - field.x0) / field.cell) : -1;
      const row = field ? Math.floor((snapped.y - field.y0) / field.cell) : -1;
      let predicted = -67;
      if (field && col >= 0 && row >= 0 && col < field.cols && row < field.rows) {
        const v = field.best[row * field.cols + col];
        if (v > -900) predicted = Math.round(v);
      }
      this.store.addSurvey(snapped.x, snapped.y, predicted, band);
      this.store.toast('Spot added with the predicted value — replace it with your phone’s reading', 'success');
      return;
    }

    if (tool === 'erase') {
      const hit = this.hitTest(world, local);
      if (hit) {
        this.store.select({ kind: hit.kind, id: hit.id } as Selection);
        this.store.deleteSelection();
      }
    }
  }

  onPointerMove(event: PointerEvent): void {
    const local = this.localPoint(event);
    this.pointers.set(event.pointerId, local);
    const world = this.toWorld(local.x, local.y);
    this.store.hover.set(world);

    if (this.pointers.size === 2 && this.pinchStart) {
      const [a, b] = [...this.pointers.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const factor = distance / (this.pinchStart.distance || 1);
      this.cam.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.pinchStart.zoom * factor));
      // Keep the midpoint of the gesture anchored, and let two fingers pan too.
      const midScreen = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      this.cam.cx = this.pinchStart.focal.x - (midScreen.x - this.width / 2) / this.cam.zoom;
      this.cam.cy = this.pinchStart.focal.y - (midScreen.y - this.height / 2) / this.cam.zoom;
      this.scheduleRender();
      return;
    }

    const snapped = this.snap(world, event);
    if (this.store.tool() === 'wall' && this.drawingWall.length) {
      this.wallCursor = snapped;
      this.scheduleRender();
    }

    const drag = this.drag;
    if (!drag) return;
    if (drag.kind === 'pan') {
      const dx = (local.x - drag.start.x) / this.cam.zoom;
      const dy = (local.y - drag.start.y) / this.cam.zoom;
      if (Math.abs(local.x - drag.start.x) + Math.abs(local.y - drag.start.y) > 2) drag.moved = true;
      this.cam.cx = drag.cx - dx;
      this.cam.cy = drag.cy - dy;
      this.scheduleRender();
    } else if (drag.kind === 'ap') {
      drag.moved = true;
      const x = round(snapped.x + drag.offset.x, 2);
      const y = round(snapped.y + drag.offset.y, 2);
      this.store.moveAp(drag.id, x, y);
    } else if (drag.kind === 'room') {
      drag.current = snapped;
      this.scheduleRender();
    } else if (drag.kind === 'wall-end') {
      this.store.drag((draft) => {
        const wall = draft.floors[this.store.floorIndex()]?.walls.find((w) => w.id === drag.wallId);
        if (wall) wall[drag.end] = snapped;
      });
    }
  }

  onPointerUp(event: PointerEvent): void {
    this.pointers.delete(event.pointerId);
    if (this.pointers.size < 2) this.pinchStart = null;

    const drag = this.drag;
    this.drag = null;
    if (!drag) {
      this.updateCursor();
      return;
    }

    if (drag.kind === 'ap') {
      this.store.endDrag(drag.moved);
    } else if (drag.kind === 'wall-end') {
      this.store.endDrag(true);
    } else if (drag.kind === 'room') {
      const x0 = Math.min(drag.start.x, drag.current.x);
      const y0 = Math.min(drag.start.y, drag.current.y);
      const w = Math.abs(drag.current.x - drag.start.x);
      const h = Math.abs(drag.current.y - drag.start.y);
      if (w > 0.4 && h > 0.4) {
        this.store.addRoom([
          { x: x0, y: y0 },
          { x: x0 + w, y: y0 },
          { x: x0 + w, y: y0 + h },
          { x: x0, y: y0 + h },
        ]);
      }
    }
    this.updateCursor();
    this.scheduleRender();
  }

  onPointerLeave(): void {
    this.store.hover.set(null);
  }

  onDoubleClick(event: MouseEvent): void {
    if (this.store.tool() === 'wall' && this.drawingWall.length >= 2) {
      event.preventDefault();
      this.finishWallRun();
    }
  }

  onWheel(event: WheelEvent): void {
    event.preventDefault();
    const local = this.localPoint(event);
    const before = this.toWorld(local.x, local.y);
    const factor = Math.exp(-event.deltaY * 0.0016);
    this.cam.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.cam.zoom * factor));
    const after = this.toWorld(local.x, local.y);
    this.cam.cx += before.x - after.x;
    this.cam.cy += before.y - after.y;
    this.scheduleRender();
  }

  private finishWallRun(): void {
    for (let i = 0; i < this.drawingWall.length - 1; i++) {
      this.store.addWall(this.drawingWall[i], this.drawingWall[i + 1]);
    }
    this.drawingWall = [];
    this.wallCursor = null;
    this.scheduleRender();
  }

  private snap(p: Vec2, event: { shiftKey?: boolean }): Vec2 {
    const grid = event.shiftKey ? 0.25 : 0.05;
    return { x: Math.round(p.x / grid) * grid, y: Math.round(p.y / grid) * grid };
  }

  /* ----------------------------------------------------------------- export */

  exportPng(): void {
    const floor = this.store.floor();
    const field = this.store.field();
    if (!floor) return;
    const project = this.store.project();
    const scale = 2;
    const bounds = this.boundsOf(floor);
    const pad = 1.2;
    const widthM = bounds.maxX - bounds.minX + pad * 2;
    const heightM = bounds.maxY - bounds.minY + pad * 2;
    const pxPerM = Math.min(160, Math.max(50, 1400 / widthM));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(widthM * pxPerM);
    canvas.height = Math.round(heightM * pxPerM + 120);
    const ctx = canvas.getContext('2d')!;

    const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height);
    gradient.addColorStop(0, '#0a1118');
    gradient.addColorStop(1, '#070b11');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const ox = pad * pxPerM - bounds.minX * pxPerM;
    const oy = pad * pxPerM - bounds.minY * pxPerM;
    const worldTo = (p: Vec2) => ({ x: p.x * pxPerM + ox, y: p.y * pxPerM + oy });

    // Heatmap
    if (field) {
      const painted = paintField(
        { field, project, view: this.store.view(), auto: this.store.auto(), baseline: this.store.baseline() },
        2,
      );
      const tl = worldTo({ x: painted.x0, y: painted.y0 });
      ctx.globalAlpha = 0.95;
      ctx.drawImage(painted.canvas, tl.x, tl.y, painted.cols * painted.cell * pxPerM, painted.rows * painted.cell * pxPerM);
      ctx.globalAlpha = 1;
    }

    const target = project.settings.targetDbm;

    // Per-AP usable range + quality contours, so an exported plan carries the
    // same story as the live canvas.
    if (field && this.store.showRanges()) {
      floor.aps.forEach((ap) => {
        const index = field.apIds.indexOf(ap.id);
        if (index < 0) return;
        const loops = rangeOutline(field, index, target);
        if (!loops.length) return;
        const color = AP_PALETTE[index % AP_PALETTE.length];
        const path = loopsPath(loops, worldTo);
        ctx.fillStyle = hexAlpha(color, 0.07);
        ctx.fill(path, 'evenodd');
        ctx.strokeStyle = hexAlpha(color, 0.45);
        ctx.lineWidth = 1.1;
        ctx.setLineDash([6, 5]);
        ctx.stroke(path);
        ctx.setLineDash([]);
      });
    }
    if (field && this.store.showContours()) {
      for (const level of QUALITY_BANDS.map((b) => b.min).filter((v) => v < target && v > -90)) {
        const segments = isoSegments(field, level);
        if (!segments.length) continue;
        const q = QUALITY_BANDS.find((b) => b.min === level);
        ctx.strokeStyle = hexAlpha(q?.color ?? '#8497a9', 0.32);
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const segment of segments) {
          const a = worldTo(segment.a);
          const b = worldTo(segment.b);
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
        }
        ctx.stroke();
      }
      const edge = coverageOutline(field, target);
      if (edge.length) {
        ctx.strokeStyle = 'rgba(47, 240, 168, 0.8)';
        ctx.lineWidth = 1.5;
        ctx.stroke(loopsPath(edge, worldTo));
      }
    }
    if (this.store.showFurniture()) {
      for (const piece of furnitureFor(floor)) {
        const s = worldTo(piece);
        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.rotate(piece.rot);
        roundRect(ctx, (-piece.w * pxPerM) / 2, (-piece.d * pxPerM) / 2, piece.w * pxPerM, piece.d * pxPerM, 2.5);
        ctx.fillStyle = piece.kind === 'rug' ? 'rgba(255,255,255,0.035)' : 'rgba(214,232,248,0.07)';
        ctx.fill();
        if (piece.kind !== 'rug') {
          ctx.strokeStyle = 'rgba(214,232,248,0.2)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // Rooms + walls
    floor.rooms.forEach((room) => {
      ctx.beginPath();
      room.points.forEach((p, i) => {
        const s = worldTo(p);
        if (i === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      ctx.closePath();
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 1;
      ctx.stroke();
      const c = centroid(room.points);
      const s = worldTo(c);
      ctx.fillStyle = 'rgba(233,242,250,0.8)';
      ctx.font = '600 13px Inter, ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(room.name, s.x, s.y);
    });
    for (const wall of floor.walls) {
      const a = worldTo(wall.a);
      const b = worldTo(wall.b);
      ctx.strokeStyle = WALL_MATERIALS[wall.material]?.color ?? '#9aa7b5';
      ctx.lineWidth = Math.max(3, wall.thickness * pxPerM);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    floor.aps.forEach((ap, index) => {
      const s = worldTo(ap);
      const color = AP_PALETTE[index % AP_PALETTE.length];
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = 18;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = 'rgba(233,242,250,0.9)';
      ctx.font = '600 11px Inter, ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(ap.name, s.x, s.y - 12);
    });

    // Header + legend
    ctx.fillStyle = 'rgba(233,242,250,0.95)';
    ctx.font = '700 22px Inter, ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(project.name, 26, 38);
    ctx.font = '500 12px Inter, ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(132,151,169,1)';
    const stats = field?.stats;
    ctx.fillText(
      `${floor.name} · ${BANDS[this.store.band()].label} · ${stats ? `${stats.coveragePct.toFixed(1)}% at ${project.settings.targetDbm} dBm` : 'no data'} · ${this.store.view()} view`,
      26,
      58,
    );

    const legend = legendFor({
      field: field ?? emptyField(floor, this.store.band()),
      project,
      view: this.store.view(),
      auto: this.store.auto(),
      baseline: this.store.baseline(),
    });
    let ly = canvas.height - 92;
    ctx.font = '700 10px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(132,151,169,1)';
    ctx.fillText(legend.title.toUpperCase(), 26, ly - 10);
    for (const entry of legend.entries.slice(0, 7)) {
      ctx.fillStyle = entry.color;
      ctx.fillRect(26, ly, 12, 9);
      ctx.fillStyle = 'rgba(200,215,228,0.9)';
      ctx.font = '500 10.5px ui-sans-serif, system-ui, sans-serif';
      ctx.fillText(entry.label, 44, ly + 8);
      ly += 14;
    }
    ctx.fillStyle = 'rgba(132,151,169,0.8)';
    ctx.font = '500 10px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('SignalForge · predicted coverage, not a measurement', canvas.width - 24, canvas.height - 18);

    void scale;
    canvas.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${project.name.replace(/[^\w-]+/g, '-').toLowerCase()}-${floor.name.replace(/\s+/g, '-')}.png`;
      a.click();
      URL.revokeObjectURL(a.href);
      this.store.toast('Map exported as PNG', 'success');
    }, 'image/png');
  }
}

/* ------------------------------------------------------------------ helpers */

function round(n: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function pointSegDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  if (l2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * (b.x - a.x)), p.y - (a.y + t * (b.y - a.y)));
}

function centroid(points: Vec2[]): Vec2 {
  if (!points.length) return { x: 0, y: 0 };
  const sum = points.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
  return { x: sum.x / points.length, y: sum.y / points.length };
}

function polygonAreaSigned(points: Vec2[]): number {
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

function projectParam(wall: Wall, p: Vec2): number {
  const dx = wall.b.x - wall.a.x;
  const dy = wall.b.y - wall.a.y;
  const len2 = dx * dx + dy * dy || 1;
  return Math.max(0, Math.min(1, ((p.x - wall.a.x) * dx + (p.y - wall.a.y) * dy) / len2));
}

function hexAlpha(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * 80th-percentile distance of the cells that still reach the target from this AP.
 * It is a measured reach on this plan (walls included), not a free-space guess.
 */
const furnitureCache = new WeakMap<Floor, FurniturePiece[]>();

function furnitureFor(floor: Floor): FurniturePiece[] {
  let pieces = furnitureCache.get(floor);
  if (!pieces) {
    pieces = furnishFloor(floor);
    furnitureCache.set(floor, pieces);
  }
  return pieces;
}

function reachRadius(field: Field, ap: AccessPoint, target: number): number | null {
  const index = field.apIds.indexOf(ap.id);
  if (index < 0 || !field.perAp[index]) return null;
  const values = field.perAp[index];
  const distances: number[] = [];
  for (let row = 0; row < field.rows; row++) {
    for (let col = 0; col < field.cols; col++) {
      const i = row * field.cols + col;
      if (!field.interior[i] || values[i] < target) continue;
      const x = field.x0 + (col + 0.5) * field.cell;
      const y = field.y0 + (row + 0.5) * field.cell;
      distances.push(Math.hypot(x - ap.x, y - ap.y));
    }
  }
  if (distances.length < 12) return null;
  distances.sort((a, b) => a - b);
  return distances[Math.floor(distances.length * 0.8)];
}

const versionMap = new WeakMap<Field, number>();
let versionSeq = 0;
function fieldVersion(field: Field): number {
  let v = versionMap.get(field);
  if (v === undefined) {
    v = ++versionSeq;
    versionMap.set(field, v);
  }
  return v;
}

function emptyField(floor: Floor, band: Band): Field {
  return {
    floorId: floor.id,
    band,
    cell: 1,
    x0: 0,
    y0: 0,
    cols: 1,
    rows: 1,
    best: new Float32Array([-999]),
    bestAp: new Int32Array([-1]),
    interior: new Uint8Array([0]),
    apIds: [],
    perAp: [],
    stats: {
      area: 0,
      coveredArea: 0,
      coveragePct: 0,
      targetDbm: -67,
      avgDbm: 0,
      minDbm: 0,
      maxDbm: 0,
      byQuality: { excellent: 0, good: 0, fair: 0, weak: 0, unusable: 0, none: 0 },
      weakest: null,
      strongest: null,
      rooms: [],
    },
  };
}
