import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  effect,
  inject,
  signal,
} from '@angular/core';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  QUALITY_BANDS,
  WALL_MATERIALS,
  qualityOf,
  wallPieces,
  type AccessPoint,
  type Band,
  type Field,
  type Floor,
  type Project,
} from '../../core/engine';
import { ProjectStore } from '../../core/project.store';
import { AP_PALETTE, paintField, type PaintedField } from '../../core/paint';
import { IconComponent } from '../ui/icon.component';

interface FloorGroup {
  group: THREE.Group;
  baseY: number;
  index: number;
}

@Component({
  selector: 'sf-scene3d',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div #host class="host"></div>

    <div class="scene-tools">
      <div class="hud-cluster">
        <span class="mini-label"><sf-icon name="layers" /> Explode</span>
        <input
          type="range"
          min="0"
          max="1"
          step="0.01"
          [value]="store.explode()"
          (input)="setExplode($event)"
          aria-label="Explode floors"
          [style.--fill.%]="store.explode() * 100"
        />
      </div>
      <button class="icon-btn" [class.active]="store.autoRotate()" (click)="toggleRotate()" title="Auto-orbit" aria-label="Auto-orbit">
        <sf-icon name="rotate" />
      </button>
      <button class="icon-btn" (click)="topView()" title="Top view" aria-label="Top view"><sf-icon name="level" /></button>
      <button class="icon-btn" (click)="resetView()" title="Reset camera" aria-label="Reset camera"><sf-icon name="maximize" /></button>
    </div>

    <div class="scene-hint">
      <sf-icon name="move" />
      Drag to orbit · scroll to zoom · click an AP to edit
    </div>

    @if (loading()) {
      <div class="scene-loading"><span class="spin"><sf-icon name="refresh" /></span> Building the 3D model…</div>
    }
  `,
  styles: [
    `
      :host { position: absolute; inset: 0; display: block; overflow: hidden; }
      .host { position: absolute; inset: 0; }
      .host canvas { display: block; }
      .scene-tools {
        position: absolute; right: 14px; bottom: 78px; z-index: 6;
        display: flex; align-items: center; gap: 6px;
      }
      .scene-tools .hud-cluster { padding: 4px 10px 4px 8px; gap: 10px; }
      .scene-tools .mini-label { display: flex; align-items: center; gap: 5px; padding: 0; }
      .scene-tools input[type='range'] { width: 92px; }
      .scene-hint {
        position: absolute; left: 50%; transform: translateX(-50%); bottom: 16px; z-index: 6;
        display: flex; align-items: center; gap: 7px;
        font-size: 10.5px; color: var(--muted);
        background: var(--panel); border: 1px solid var(--line); border-radius: 10px;
        padding: 7px 10px; backdrop-filter: blur(14px);
      }
      .scene-hint sf-icon { width: 13px; height: 13px; color: var(--mint); }
      .scene-loading {
        position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
        display: flex; align-items: center; gap: 9px; padding: 10px 14px;
        background: var(--panel); border: 1px solid var(--line); border-radius: 12px;
        font-size: 11.5px; color: var(--muted); z-index: 8;
      }
      .scene-loading sf-icon { width: 15px; height: 15px; color: var(--mint); }
      @media (max-width: 1200px) { .scene-hint { display: none; } }
      @media (max-width: 860px) {
        .scene-hint { display: none; }
        .scene-tools {
          bottom: 8px; right: 8px; left: 8px;
          flex-wrap: wrap; justify-content: flex-end; gap: 4px;
        }
        .scene-tools .hud-cluster { flex: 1 1 100%; justify-content: space-between; }
        .scene-tools input[type='range'] { width: 100%; }
        .scene-tools .icon-btn { width: 34px; height: 34px; background: var(--panel); border-color: var(--line); }
      }
    `,
  ],
})
export class Scene3dComponent implements AfterViewInit, OnDestroy {
  readonly store = inject(ProjectStore);
  @ViewChild('host', { static: true }) hostRef!: ElementRef<HTMLDivElement>;

  readonly loading = signal(true);

  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private controls!: OrbitControls;
  private root = new THREE.Group();
  private floorGroups: FloorGroup[] = [];
  private apTargets: THREE.Object3D[] = [];
  private floorPickers: THREE.Object3D[] = [];
  private clock = new THREE.Clock();
  private raf = 0;
  private resizeObserver: ResizeObserver | null = null;
  private buildTimer: ReturnType<typeof setTimeout> | null = null;
  private buildSeq = 0;
  private explodeTarget = 0.25;
  private cameraInitialized = false;
  private pointerDown = { x: 0, y: 0, time: 0 };
  private disposed = false;
  private pulseMeshes: THREE.Object3D[] = [];

  constructor() {
    effect(() => {
      this.store.project();
      this.store.field();
      this.store.band();
      this.store.view();
      this.store.auto();
      this.store.baseline();
      this.store.selection();
      this.store.theme();
      this.scheduleBuild();
    });

    effect(() => {
      this.explodeTarget = this.store.explode();
    });

    effect(() => {
      const rotate = this.store.autoRotate();
      if (this.controls) this.controls.autoRotate = rotate;
    });
  }

  ngAfterViewInit(): void {
    this.setup();
    this.scheduleBuild();
  }

  ngOnDestroy(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    if (this.buildTimer) clearTimeout(this.buildTimer);
    this.controls?.dispose();
    this.disposeGroup(this.root);
    this.renderer?.dispose();
    this.renderer?.domElement.remove();
  }

  /* -------------------------------------------------------------------- setup */

  private setup(): void {
    const host = this.hostRef.nativeElement;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 400);
    this.camera.position.set(14, 15, 18);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setSize(host.clientWidth || 800, host.clientHeight || 600);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.domElement.style.outline = 'none';
    host.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 2.5;
    this.controls.maxDistance = 70;
    this.controls.maxPolarAngle = Math.PI / 2.02;
    this.controls.autoRotateSpeed = 0.6;
    this.controls.target.set(6, 1.2, 4.5);

    const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x080c12, 1.15);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, 2.1);
    key.position.set(10, 18, 9);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0x6aa9ff, 0.9);
    fill.position.set(-12, 8, -9);
    this.scene.add(fill);
    const rim = new THREE.DirectionalLight(0x2ff0a8, 0.45);
    rim.position.set(2, 5, -14);
    this.scene.add(rim);

    this.scene.add(this.root);

    const grid = new THREE.GridHelper(70, 70, 0x1d2a37, 0x121b25);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.42;
    grid.position.y = -0.08;
    this.scene.add(grid);

    this.resizeObserver = new ResizeObserver(() => this.onResize());
    this.resizeObserver.observe(host);
    this.onResize();

    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.onPointerUp);

    this.animate();
  }

  private onResize(): void {
    const host = this.hostRef.nativeElement;
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.animate);
    const dt = this.clock.getDelta();
    const time = this.clock.elapsedTime;
    this.controls.update();

    for (const fg of this.floorGroups) {
      const target = fg.baseY + fg.index * this.explodeTarget * 1.7;
      fg.group.position.y += (target - fg.group.position.y) * Math.min(1, dt * 9);
    }

    for (const mesh of this.pulseMeshes) {
      const phase = (mesh.userData['phase'] as number) ?? 0;
      const s = 1 + Math.sin(time * 2.1 + phase) * 0.08;
      mesh.scale.setScalar(s);
      const material = mesh.userData['material'] as THREE.MeshBasicMaterial | undefined;
      if (material) material.opacity = 0.35 + Math.sin(time * 2.1 + phase) * 0.12;
    }
    this.renderer.render(this.scene, this.camera);
  };

  /* -------------------------------------------------------------------- build */

  private scheduleBuild(): void {
    if (!this.renderer) return;
    this.loading.set(true);
    if (this.buildTimer) clearTimeout(this.buildTimer);
    this.buildTimer = setTimeout(() => this.build(), 70);
  }

  private build(): void {
    if (this.disposed || !this.renderer) return;
    const seq = ++this.buildSeq;
    const project = this.store.project();
    const field = this.store.field();
    const band = this.store.band();
    const fields = this.store.fields();

    this.disposeGroup(this.root);
    this.root.clear();
    this.floorGroups = [];
    this.apTargets = [];
    this.floorPickers = [];
    this.pulseMeshes = [];

    const floors = [...project.floors].sort((a, b) => a.level - b.level);
    const minLevel = floors.length ? Math.min(...floors.map((f) => f.level)) : 0;
    const currentFloorId = this.store.floor()?.id;

    floors.forEach((floor, index) => {
      const group = new THREE.Group();
      const baseY = (floor.level - minLevel) * 3.35;
      group.position.y = baseY + index * this.store.explode() * 1.7;
      const floorField = fields[`${floor.id}:${band}`] ?? (floor.id === field?.floorId ? field : null);
      this.buildFloor(group, floor, floorField, band, index, currentFloorId === floor.id, project);
      this.root.add(group);
      this.floorGroups.push({ group, baseY, index });
    });

    if (seq === this.buildSeq) {
      if (!this.cameraInitialized) this.resetView();
      this.loading.set(false);
    }
  }

  private buildFloor(
    group: THREE.Group,
    floor: Floor,
    field: Field | null,
    band: Band,
    index: number,
    isCurrent: boolean,
    project: Project,
  ): void {
    const b = this.floorExtent(floor, field);
    const width = Math.max(1, b.maxX - b.minX);
    const depth = Math.max(1, b.maxY - b.minY);
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minY + b.maxY) / 2;

    // Slab
    const slabMat = new THREE.MeshStandardMaterial({
      color: isCurrent ? 0x161f2a : 0x101821,
      roughness: 0.92,
      metalness: 0.06,
      transparent: true,
      opacity: isCurrent ? 1 : 0.72,
    });
    const slab = new THREE.Mesh(new THREE.BoxGeometry(width + 0.5, 0.16, depth + 0.5), slabMat);
    slab.position.set(cx, -0.08, cz);
    slab.userData['floorId'] = floor.id;
    group.add(slab);
    this.floorPickers.push(slab);

    // Heatmap plane
    if (field) {
      const painted: PaintedField = paintField(
        { field, project, view: this.store.view(), auto: this.store.auto(), baseline: this.store.baseline() },
        4,
      );
      const texture = new THREE.CanvasTexture(painted.canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      texture.needsUpdate = true;
      const mat = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: isCurrent ? 0.98 : 0.55,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), mat);
      plane.rotation.x = -Math.PI / 2;
      plane.position.set(cx, 0.015, cz);
      group.add(plane);
    }

    // Walls
    for (const wall of floor.walls) {
      const meta = WALL_MATERIALS[wall.material];
      const color = new THREE.Color(meta?.color ?? '#9aa7b5');
      for (const piece of wallPieces(wall)) {
        const length = Math.hypot(piece.b.x - piece.a.x, piece.b.y - piece.a.y);
        if (length < 0.02) continue;
        const midX = (piece.a.x + piece.b.x) / 2;
        const midY = (piece.a.y + piece.b.y) / 2;
        const angle = Math.atan2(-(piece.b.y - piece.a.y), piece.b.x - piece.a.x);
        const isWindow = !piece.solid && piece.opening?.kind === 'window';
        const height = wall.height * (isWindow ? 0.92 : 0.96);
        const thickness = Math.max(0.055, wall.thickness);

        const material = isWindow
          ? new THREE.MeshPhysicalMaterial({
              color: 0x7fd4e8,
              transparent: true,
              opacity: 0.28,
              roughness: 0.05,
              metalness: 0.1,
              transmission: 0.6,
            })
          : new THREE.MeshStandardMaterial({
              color: color.clone().multiplyScalar(isCurrent ? 1 : 0.7),
              roughness: 0.82,
              metalness: 0.08,
            });
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(length, height, thickness), material);
        mesh.position.set(midX, height / 2, midY);
        mesh.rotation.y = angle;
        group.add(mesh);

        if (isCurrent) {
          const edges = new THREE.LineSegments(
            new THREE.EdgesGeometry(mesh.geometry),
            new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.09 }),
          );
          edges.position.copy(mesh.position);
          edges.rotation.copy(mesh.rotation);
          group.add(edges);
        }
      }
    }

    // Stairwell holes: a dark inset ring so the gap reads in 3D
    for (const stair of floor.stairwells) {
      const shape = new THREE.Shape(stair.points.map((p) => new THREE.Vector2(p.x, p.y)));
      const geometry = new THREE.ShapeGeometry(shape);
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({ color: 0x05080c, transparent: true, opacity: 0.55, side: THREE.DoubleSide }),
      );
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = 0.03;
      group.add(mesh);
    }

    // Access points
    floor.aps.forEach((ap) => this.buildAp(group, ap, floor, index));

    // Survey pins
    for (const point of floor.survey) {
      const q = QUALITY_BANDS.find((bandDef) => bandDef.key === qualityOf(point.dbm));
      const color = new THREE.Color(q?.color ?? '#ff5d73');
      const pin = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.035, 1.1, 8),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.5, roughness: 0.4 }),
      );
      pin.position.set(point.x, 0.55, point.y);
      group.add(pin);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.085, 14, 10), new THREE.MeshBasicMaterial({ color }));
      cap.position.set(point.x, 1.12, point.y);
      group.add(cap);
      if (isCurrent) {
        const label = this.makeLabel(`${Math.round(point.dbm)} dBm`, '#ffd166', 0.9);
        label.position.set(point.x, 1.45, point.y);
        group.add(label);
      }
    }

    // Floor name tag
    if (isCurrent) {
      const stats = field?.stats;
      const label = this.makeLabel(
        `${floor.name}${stats ? ` · ${stats.coveragePct.toFixed(1)}%` : ''}`,
        '#2ff0a8',
        2.6,
      );
      label.position.set(b.minX + 1.15, 0.5, b.minY + 0.55);
      group.add(label);
    }

    // Perimeter glow under the slab
    const ring = new THREE.Mesh(
      new THREE.PlaneGeometry(width + 0.62, depth + 0.62),
      new THREE.MeshBasicMaterial({
        color: isCurrent ? 0x2ff0a8 : 0x6aa9ff,
        transparent: true,
        opacity: isCurrent ? 0.1 : 0.04,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(cx, -0.17, cz);
    group.add(ring);
  }

  private buildAp(group: THREE.Group, ap: AccessPoint, floor: Floor, floorIndex: number): void {
    const colorHex = AP_PALETTE[floor.aps.indexOf(ap) % AP_PALETTE.length];
    const color = new THREE.Color(colorHex);
    const selected = this.store.selection()?.kind === 'ap' && this.store.selection()?.id === ap.id;
    const holder = new THREE.Group();
    holder.position.set(ap.x, 0, ap.y);
    holder.userData['apId'] = ap.id;

    const core = new THREE.Mesh(
      new THREE.SphereGeometry(0.13, 20, 16),
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: selected ? 1.6 : 0.9, roughness: 0.25 }),
    );
    core.position.y = Math.max(0.5, ap.height);
    core.userData['apId'] = ap.id;
    holder.add(core);

    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.022, Math.max(0.2, ap.height), 8),
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.4 }),
    );
    stem.position.y = Math.max(0.1, ap.height / 2);
    holder.add(stem);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(selected ? 0.46 : 0.36, 0.014, 8, 42),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75, depthWrite: false }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = Math.max(0.5, ap.height);
    ring.userData['phase'] = floorIndex * 0.9;
    ring.userData['material'] = ring.material;
    holder.add(ring);
    this.pulseMeshes.push(ring);

    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.62, 3.1, 24, 1, true),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.09,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    beam.position.y = Math.max(0.5, ap.height) + 1.4;
    holder.add(beam);

    const label = this.makeLabel(ap.name, colorHex, 1.7);
    label.position.y = Math.max(0.5, ap.height) + 0.55;
    holder.add(label);

    if (selected) {
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(0.5, 0.62, 42),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, side: THREE.DoubleSide }),
      );
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = 0.05;
      holder.add(halo);
    }

    group.add(holder);
    this.apTargets.push(holder, core);
  }

  private makeLabel(text: string, color: string, worldWidth: number): THREE.Sprite {
    const canvas = document.createElement('canvas');
    const dpr = 2;
    canvas.width = 320 * dpr;
    canvas.height = 76 * dpr;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(dpr, dpr);
    ctx.font = '600 24px ui-sans-serif, system-ui, sans-serif';
    const width = Math.min(300, ctx.measureText(text).width + 34);
    const h = 44;
    const x = (320 - width) / 2;
    const y = (76 - h) / 2;
    ctx.beginPath();
    const r = 12;
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + h, r);
    ctx.arcTo(x + width, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
    ctx.fillStyle = 'rgba(6,12,18,0.82)';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 160, 39);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false });
    const sprite = new THREE.Sprite(material);
    sprite.scale.set(worldWidth, worldWidth * (76 / 320), 1);
    return sprite;
  }

  private floorExtent(floor: Floor, field: Field | null): { minX: number; minY: number; maxX: number; maxY: number } {
    if (field) {
      return {
        minX: field.x0,
        minY: field.y0,
        maxX: field.x0 + field.cols * field.cell,
        maxY: field.y0 + field.rows * field.cell,
      };
    }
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
    if (!Number.isFinite(b.minX)) return { minX: 0, minY: 0, maxX: 12, maxY: 9 };
    return b;
  }

  /* --------------------------------------------------------------- interaction */

  private onPointerDown = (event: PointerEvent): void => {
    this.pointerDown = { x: event.clientX, y: event.clientY, time: performance.now() };
  };

  private onPointerUp = (event: PointerEvent): void => {
    const moved = Math.hypot(event.clientX - this.pointerDown.x, event.clientY - this.pointerDown.y);
    if (moved > 6 || performance.now() - this.pointerDown.time > 600) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(pointer, this.camera);
    const intersects = raycaster.intersectObjects(this.root.children, true);
    for (const hit of intersects) {
      let object: THREE.Object3D | null = hit.object;
      while (object && !object.userData['apId'] && !object.userData['floorId']) object = object.parent;
      if (!object) continue;
      const apId = object.userData['apId'] as string | undefined;
      if (apId) {
        this.store.select({ kind: 'ap', id: apId });
        return;
      }
      const floorId = object.userData['floorId'] as string | undefined;
      if (floorId) {
        const index = this.store.project().floors.findIndex((f) => f.id === floorId);
        if (index >= 0) this.store.setFloor(index);
        return;
      }
    }
  };

  setExplode(event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);
    this.store.explode.set(value);
  }

  toggleRotate(): void {
    this.store.autoRotate.set(!this.store.autoRotate());
  }

  resetView(): void {
    if (!this.camera || !this.controls) return;
    const floors = this.store.project().floors;
    const field = this.store.field();
    const b = field
      ? { minX: field.x0, minY: field.y0, maxX: field.x0 + field.cols * field.cell, maxY: field.y0 + field.rows * field.cell }
      : { minX: 0, minY: 0, maxX: 12, maxY: 9 };
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minY + b.maxY) / 2;
    const size = Math.max(b.maxX - b.minX, b.maxY - b.minY, 6);
    const stack = Math.max(1, floors.length);
    const distance = size * 1.15 + stack * 2.2;
    this.controls.target.set(cx, 0.8 + stack * 0.4, cz);
    this.camera.position.set(cx + distance * 0.72, distance * 0.78 + stack, cz + distance * 0.86);
    this.camera.near = 0.05;
    this.camera.far = size * 12;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.cameraInitialized = true;
  }

  topView(): void {
    const target = this.controls.target.clone();
    const distance = this.camera.position.distanceTo(target) || 18;
    this.camera.position.set(target.x + 0.01, target.y + distance, target.z + 0.01);
    this.camera.lookAt(target);
    this.controls.update();
  }

  /* ------------------------------------------------------------------ cleanup */

  private disposeGroup(group: THREE.Object3D): void {
    group.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(material)) material.forEach((m) => this.disposeMaterial(m));
      else if (material) this.disposeMaterial(material);
    });
  }

  private disposeMaterial(material: THREE.Material): void {
    const map = (material as THREE.MeshBasicMaterial).map;
    if (map) map.dispose();
    material.dispose();
  }
}
