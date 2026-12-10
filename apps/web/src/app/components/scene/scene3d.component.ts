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
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {
  EMPTY,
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
import { ModelLibrary } from '../../core/models.service';
import { furnishFloor, type FurnitureKind } from '../../core/furnish';
import { coverageOutline, isoSegments, rangeArea, rangeOutline } from '../../core/engine';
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
      <div class="hud-cluster layer-tabs" role="group" aria-label="3D layers">
        <button class="tab" [class.active]="store.showRanges()" (click)="store.showRanges.set(!store.showRanges())"
          [attr.aria-pressed]="store.showRanges()" title="AP range envelopes at the target signal">Range</button>
        <button class="tab" [class.active]="store.showSurface()" (click)="store.showSurface.set(!store.showSurface())"
          [attr.aria-pressed]="store.showSurface()" title="Extruded coverage surface">Surface</button>
        <button class="tab" [class.active]="store.showFurniture()" (click)="store.showFurniture.set(!store.showFurniture())"
          [attr.aria-pressed]="store.showFurniture()" title="Furnished floor">Furniture</button>
      </div>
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
        display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
        justify-content: flex-end; max-width: calc(100% - 28px);
      }
      .layer-tabs { padding: 3px; gap: 2px; }
      .layer-tabs .tab { font-size: 10px; padding: 4px 8px; }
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
        .scene-tools .layer-tabs { flex: 1 1 100%; justify-content: center; }
        .scene-tools .hud-cluster:not(.layer-tabs) { flex: 1 1 auto; justify-content: space-between; }
        .scene-tools input[type='range'] { width: 100%; }
        .scene-tools .icon-btn { width: 34px; height: 34px; background: var(--panel); border-color: var(--line); }
      }
    `,
  ],
})
export class Scene3dComponent implements AfterViewInit, OnDestroy {
  readonly store = inject(ProjectStore);
  private readonly models = inject(ModelLibrary);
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
  private keyLight!: THREE.DirectionalLight;
  private pings: Array<{
    mesh: THREE.Mesh;
    material: THREE.MeshBasicMaterial;
    phase: number;
    speed: number;
  }> = [];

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
      this.store.showRanges();
      this.store.showSurface();
      this.store.showFurniture();
      this.models.version();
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
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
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

    const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x080c12, 1.05);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, 2.15);
    key.position.set(10, 18, 9);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.02;
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 80;
    key.shadow.camera.left = -18;
    key.shadow.camera.right = 18;
    key.shadow.camera.top = 18;
    key.shadow.camera.bottom = -18;
    this.scene.add(key);
    this.keyLight = key;
    this.scene.add(key.target);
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

    for (const ping of this.pings) {
      const t = (time * ping.speed + ping.phase) % 1;
      ping.mesh.scale.setScalar(0.35 + t * 2.35);
      ping.material.opacity = (1 - t) * 0.26;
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
    this.pings = [];

    this.preloadFurniture(project);
    this.fitShadow();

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
    slab.receiveShadow = true;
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
      const surfaceView =
        this.store.showSurface() && (this.store.view() === 'signal' || this.store.view() === 'auto');
      const mat = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: isCurrent ? (surfaceView ? 0.62 : 0.98) : 0.5,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), mat);
      plane.rotation.x = -Math.PI / 2;
      plane.position.set(cx, 0.015, cz);
      group.add(plane);

      if (surfaceView) this.addCoverageSurface(group, field, isCurrent);
      if (this.store.showContours() && !surfaceView) this.addFloorContours(group, field, isCurrent);
      if (this.store.showRanges()) this.addRangeMembranes(group, field, floor, isCurrent);
    }

    if (isCurrent) {
      // Invisible receiver: furniture and walls drop real shadows onto the plan.
      const catcher = new THREE.Mesh(
        new THREE.PlaneGeometry(width, depth),
        new THREE.ShadowMaterial({ opacity: 0.26 }),
      );
      catcher.rotation.x = -Math.PI / 2;
      catcher.position.set(cx, 0.022, cz);
      catcher.receiveShadow = true;
      catcher.renderOrder = 3;
      group.add(catcher);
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
        mesh.castShadow = !isWindow;
        mesh.receiveShadow = true;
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

    // Furniture (real glTF, normalised to the plan)
    if (this.store.showFurniture()) this.addFurniture(group, floor);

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

    const ceilingMount = ap.kind === 'ap' || ap.height >= 2.15;
    if (ceilingMount) this.buildCeilingAp(holder, ap, floor, color, selected);
    else if (ap.kind === 'repeater' || ap.kind === 'mesh') this.buildWallAp(holder, ap, color, selected);
    else this.buildRouter(holder, ap, color, selected);

    // Device halo
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(selected ? 0.34 : 0.29, 0.009, 8, 48),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7, depthWrite: false }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = ap.height;
    ring.userData['phase'] = floorIndex * 0.9;
    ring.userData['material'] = ring.material;
    holder.add(ring);
    this.pulseMeshes.push(ring);

    const leader = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, ap.height + 0.08, 0),
        new THREE.Vector3(0, ap.height + 0.44, 0),
      ]),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.4, depthWrite: false }),
    );
    holder.add(leader);

    const label = this.makeLabel(ap.name, colorHex, 1.75);
    label.position.y = ap.height + 0.62;
    holder.add(label);

    // Propagation pings: radio leaves the box in every direction, unfiltered.
    for (let k = 0; k < 2; k++) {
      const material = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ping = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 64), material);
      ping.rotation.x = -Math.PI / 2;
      ping.position.y = 0.045;
      ping.scale.setScalar(0.35);
      holder.add(ping);
      this.pings.push({ mesh: ping, material, phase: floorIndex * 0.17 + k * 0.5, speed: 0.24 });
    }

    if (selected) {
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(0.5, 0.62, 42),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.65, side: THREE.DoubleSide }),
      );
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = 0.05;
      holder.add(halo);
    }

    group.add(holder);
    this.apTargets.push(holder);
  }

  /** Desk router: shelf, chassis, four antennas, status LEDs, grille. */
  private buildRouter(holder: THREE.Group, ap: AccessPoint, color: THREE.Color, selected: boolean): void {
    const shell = new THREE.MeshStandardMaterial({ color: 0x1a242e, roughness: 0.4, metalness: 0.34 });
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x0a1016, roughness: 0.16, metalness: 0.6 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x3a2a1d, roughness: 0.62, metalness: 0.04 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x0d141b, roughness: 0.55, metalness: 0.2 });
    const led = new THREE.MeshStandardMaterial({
      color: 0x0b1f18,
      emissive: color,
      emissiveIntensity: selected ? 2.6 : 1.5,
      roughness: 0.3,
    });
    const h = ap.height;

    if (h > 0.55) {
      const shelf = this.mesh(new THREE.BoxGeometry(0.5, 0.024, 0.32), wood);
      shelf.position.y = h - 0.045;
      holder.add(shelf);
      for (const sx of [-1, 1]) {
        const bracket = this.mesh(new THREE.BoxGeometry(0.022, 0.11, 0.2), trim);
        bracket.position.set(sx * 0.17, h - 0.11, -0.06);
        holder.add(bracket);
      }
    }

    const baseY = h + 0.04;
    const body = this.mesh(new RoundedBoxGeometry(0.36, 0.075, 0.22, 3, 0.02), shell);
    body.position.y = baseY;
    holder.add(body);

    const deck = this.mesh(new RoundedBoxGeometry(0.28, 0.008, 0.14, 2, 0.004), deckMat);
    deck.position.set(0, baseY + 0.043, 0.005);
    holder.add(deck);

    for (let i = 0; i < 4; i++) {
      const dot = this.mesh(new THREE.BoxGeometry(0.014, 0.006, 0.004), led, false);
      dot.position.set(-0.055 + i * 0.037, baseY + 0.004, 0.111);
      holder.add(dot);
    }

    for (let i = 0; i < 7; i++) {
      const slot = this.mesh(new THREE.BoxGeometry(0.007, 0.028, 0.002), trim, false);
      slot.position.set(0.075 + i * 0.016, baseY + 0.002, 0.111);
      holder.add(slot);
    }

    const pods: Array<[number, number]> = [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ];
    for (const [sx, sz] of pods) {
      const pivot = new THREE.Group();
      pivot.position.set(sx * 0.132, baseY + 0.032, sz * 0.082);
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.0042, 0.0062, 0.21, 8).translate(0, 0.105, 0), shell);
      rod.castShadow = true;
      pivot.add(rod);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.0075, 8, 6), shell);
      tip.position.y = 0.21;
      pivot.add(tip);
      pivot.rotation.z = -sx * 0.24;
      pivot.rotation.x = sz * 0.19;
      holder.add(pivot);
    }

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.012, 10), trim);
        foot.position.set(sx * 0.13, h + 0.006, sz * 0.075);
        holder.add(foot);
      }
    }
  }

  /** Wall plate / mesh node: slimmer body with a status bar and a stub antenna. */
  private buildWallAp(holder: THREE.Group, ap: AccessPoint, color: THREE.Color, selected: boolean): void {
    const shell = new THREE.MeshStandardMaterial({ color: 0x1a242e, roughness: 0.42, metalness: 0.3 });
    const plate = this.mesh(new THREE.BoxGeometry(0.17, 0.24, 0.014), new THREE.MeshStandardMaterial({ color: 0x0c1319, roughness: 0.6 }));
    plate.position.set(0, ap.height, -0.012);
    holder.add(plate);

    const body = this.mesh(new RoundedBoxGeometry(0.15, 0.21, 0.045, 3, 0.012), shell);
    body.position.set(0, ap.height, 0.022);
    holder.add(body);

    const bar = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.005, 0.003),
      new THREE.MeshStandardMaterial({ color: 0x081018, emissive: color, emissiveIntensity: selected ? 2.4 : 1.4 }),
    );
    bar.position.set(0, ap.height + 0.075, 0.046);
    holder.add(bar);

    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0045, 0.1, 8), shell);
    antenna.position.set(0, ap.height + 0.16, 0.02);
    holder.add(antenna);
  }

  /** Ceiling AP: flush plate, collar to the slab, LED ring underneath. */
  private buildCeilingAp(
    holder: THREE.Group,
    ap: AccessPoint,
    floor: Floor,
    color: THREE.Color,
    selected: boolean,
  ): void {
    const white = new THREE.MeshStandardMaterial({ color: 0xe8eef3, roughness: 0.42, metalness: 0.05 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x1a232c, roughness: 0.5, metalness: 0.2 });
    const h = ap.height;
    const ceiling = Math.max(h + 0.1, floor.storeyHeight);

    const plate = this.mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.014, 40), white);
    plate.position.y = ceiling - 0.008;
    holder.add(plate);

    const collar = this.mesh(new THREE.CylinderGeometry(0.028, 0.028, Math.max(0.02, ceiling - h - 0.03), 12), white);
    collar.position.y = (ceiling + h) / 2 - 0.015;
    holder.add(collar);

    const dome = this.mesh(new THREE.CylinderGeometry(0.2, 0.225, 0.055, 44), white);
    dome.position.y = h;
    holder.add(dome);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.165, 0.011, 10, 54),
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: selected ? 2.6 : 1.7, roughness: 0.3 }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = h - 0.028;
    holder.add(ring);
  }

  private mesh(geometry: THREE.BufferGeometry, material: THREE.Material, cast = true): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    return mesh;
  }

  /* ------------------------------------------------------ coverage overlays */

  private coverageHeight(value: number, target: number): number {
    const lo = target - 30;
    const hi = target + 16;
    return Math.max(0, Math.min(1, (value - lo) / (hi - lo))) * 1.12;
  }

  private qualityColor(value: number): THREE.Color {
    for (const band of QUALITY_BANDS) if (value >= band.min) return new THREE.Color(band.color);
    return new THREE.Color(QUALITY_BANDS[QUALITY_BANDS.length - 1].color);
  }

  /** Extruded signal terrain: height and colour both come from the solver raster. */
  private addCoverageSurface(group: THREE.Group, field: Field, isCurrent: boolean): void {
    const target = this.store.project().settings.targetDbm;
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const seen = new Map<number, number>();

    const vertex = (col: number, row: number): number => {
      const key = row * field.cols + col;
      const hit = seen.get(key);
      if (hit !== undefined) return hit;
      const value = field.best[key];
      const height = value > EMPTY + 1 ? this.coverageHeight(value, target) : 0;
      const index = positions.length / 3;
      positions.push(field.x0 + (col + 0.5) * field.cell, height, field.y0 + (row + 0.5) * field.cell);
      const color = this.qualityColor(value);
      colors.push(color.r, color.g, color.b);
      seen.set(key, index);
      return index;
    };

    for (let row = 0; row < field.rows - 1; row++) {
      for (let col = 0; col < field.cols - 1; col++) {
        const i = row * field.cols + col;
        if (
          field.interior[i] !== 1 ||
          field.interior[i + 1] !== 1 ||
          field.interior[i + field.cols] !== 1 ||
          field.interior[i + field.cols + 1] !== 1
        ) {
          continue;
        }
        const a = vertex(col, row);
        const b = vertex(col + 1, row);
        const c = vertex(col + 1, row + 1);
        const d = vertex(col, row + 1);
        indices.push(a, c, b, a, d, c);
      }
    }
    if (!indices.length) return;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const terrain = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: isCurrent ? 0.62 : 0.3,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    terrain.renderOrder = 2;
    group.add(terrain);

    this.addContourLines(group, field, (value) => this.coverageHeight(value, target) + 0.02, isCurrent);
  }

  /** Contours when the surface is off: a fine survey drawing on the floor. */
  private addFloorContours(group: THREE.Group, field: Field, isCurrent: boolean): void {
    this.addContourLines(group, field, () => 0.04, isCurrent, 0.42);
  }

  private addContourLines(
    group: THREE.Group,
    field: Field,
    heightAt: (value: number) => number,
    isCurrent: boolean,
    minOpacity = 0.6,
  ): void {
    const target = this.store.project().settings.targetDbm;
    const levels = new Map<number, string>();
    for (const band of QUALITY_BANDS) if (band.min > -90) levels.set(band.min, band.color);
    levels.set(target, '#2ff0a8');

    for (const [level, colorHex] of levels) {
      const segments = isoSegments(field, level);
      if (!segments.length) continue;
      const y = heightAt(level);
      const positions: number[] = [];
      for (const segment of segments) {
        positions.push(segment.a.x, y, segment.a.y, segment.b.x, y, segment.b.y);
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      const emphasized = level === target;
      const line = new THREE.LineSegments(
        geometry,
        new THREE.LineBasicMaterial({
          color: new THREE.Color(colorHex),
          transparent: true,
          opacity: (isCurrent ? 1 : 0.45) * (emphasized ? 0.95 : minOpacity * 0.7),
          depthWrite: false,
        }),
      );
      line.renderOrder = 3;
      group.add(line);
    }

    const edge = coverageOutline(field, target);
    if (edge.length) {
      const y = heightAt(target) + 0.004;
      const positions: number[] = [];
      for (const loop of edge) {
        const pts = loop.points;
        const limit = loop.closed ? pts.length : pts.length - 1;
        for (let i = 0; i < limit; i++) {
          const a = pts[i];
          const b = pts[(i + 1) % pts.length];
          positions.push(a.x, y, a.y, b.x, y, b.y);
        }
      }
      if (positions.length) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        const line = new THREE.LineSegments(
          geometry,
          new THREE.LineBasicMaterial({
            color: 0x2ff0a8,
            transparent: true,
            opacity: isCurrent ? 0.95 : 0.4,
            depthWrite: false,
          }),
        );
        line.renderOrder = 4;
        group.add(line);
      }
    }
  }

  /** The real range envelope of every AP, drawn as a translucent RF bubble. */
  private addRangeMembranes(group: THREE.Group, field: Field, floor: Floor, isCurrent: boolean): void {
    const target = this.store.project().settings.targetDbm;
    floor.aps.forEach((ap) => {
      const index = field.apIds.indexOf(ap.id);
      if (index < 0) return;
      const loops = rangeOutline(field, index, target);
      if (!loops.length) return;
      const color = new THREE.Color(AP_PALETTE[index % AP_PALETTE.length]);
      const layer = new THREE.Group();
      const wallHeight = 0.52;
      const selected = this.store.selection()?.kind === 'ap' && this.store.selection()?.id === ap.id;

      for (const loop of loops) {
        const shape = new THREE.Shape(loop.points.map((p) => new THREE.Vector2(p.x, p.y)));
        const fillGeometry = new THREE.ShapeGeometry(shape);
        fillGeometry.rotateX(Math.PI / 2);
        const fill = new THREE.Mesh(
          fillGeometry,
          new THREE.MeshBasicMaterial({
            color,
            transparent: true,
            opacity: isCurrent ? (selected ? 0.09 : 0.03) : 0.02,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        fill.position.y = 0.032;
        layer.add(fill);

        const points = loop.points;
        const positions: number[] = [];
        const indices: number[] = [];
        for (let i = 0; i < points.length; i++) {
          const a = points[i];
          const b = points[(i + 1) % points.length];
          const base = positions.length / 3;
          positions.push(a.x, 0, a.y, a.x, wallHeight, a.y, b.x, 0, b.y, b.x, wallHeight, b.y);
          indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
        }
        const wallGeometry = new THREE.BufferGeometry();
        wallGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        wallGeometry.setIndex(indices);
        const wall = new THREE.Mesh(
          wallGeometry,
          new THREE.MeshBasicMaterial({
            color,
            transparent: true,
            opacity: isCurrent ? (selected ? 0.2 : 0.08) : 0.05,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        wall.position.y = 0.03;
        layer.add(wall);

        const edgePoints = points.map((p) => new THREE.Vector3(p.x, wallHeight + 0.03, p.y));
        edgePoints.push(edgePoints[0].clone());
        const edge = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(edgePoints),
          new THREE.LineBasicMaterial({
            color,
            transparent: true,
            opacity: isCurrent ? (selected ? 0.75 : 0.28) : 0.22,
            depthWrite: false,
          }),
        );
        layer.add(edge);
      }

      if (isCurrent) {
        const loop = loops[0];
        let top = loop.points[0];
        for (const point of loop.points) if (point.y < top.y) top = point;
        const radius = Math.sqrt(rangeArea(field, index, target) / Math.PI);
        const tag = this.makeLabel(`${radius.toFixed(1)} m`, `#${color.getHexString()}`, 0.92);
        tag.position.set(top.x, 0.78, top.y);
        layer.add(tag);
      }

      group.add(layer);
    });
  }

  /* ------------------------------------------------------------- furniture */

  private preloadFurniture(project: Project): void {
    if (!this.store.showFurniture()) return;
    const kinds = new Set<FurnitureKind>();
    for (const floor of project.floors) {
      for (const piece of furnishFloor(floor)) kinds.add(piece.kind);
    }
    this.models.preload(kinds);
  }

  private addFurniture(group: THREE.Group, floor: Floor): void {
    for (const piece of furnishFloor(floor)) {
      const model = this.models.instantiate(piece.kind);
      if (!model) continue;
      model.position.set(piece.x, piece.elevation + 0.004, piece.y);
      model.rotation.y = piece.rot;
      group.add(model);
    }
  }

  private fitShadow(): void {
    if (!this.keyLight) return;
    const floor = this.store.floor();
    if (!floor) return;
    const bounds = this.floorExtent(floor, this.store.field());
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cz = (bounds.minY + bounds.maxY) / 2;
    const span = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY, 8) * 0.72 + 3.5;
    const camera = this.keyLight.shadow.camera;
    camera.left = -span;
    camera.right = span;
    camera.top = span;
    camera.bottom = -span;
    camera.updateProjectionMatrix();
    this.keyLight.position.set(cx + span * 0.55, 20, cz + span * 0.4);
    this.keyLight.target.position.set(cx, 0, cz);
    this.keyLight.target.updateMatrixWorld();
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
      // Cloned furniture shares geometry and materials with the cached template.
      if (child.userData['shared']) return;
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
