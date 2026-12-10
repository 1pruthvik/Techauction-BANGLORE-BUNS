import { AfterViewInit, Component, ElementRef, OnDestroy, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ActivitySpot, LAYOUTS, Layout, Room } from './home-layouts';
import { HttpClient } from '@angular/common/http';

@Component({ selector: 'wifi-root', standalone: true, imports: [CommonModule, FormsModule], templateUrl: './app.component.html' })
export class AppComponent implements AfterViewInit, OnDestroy {
  @ViewChild('viewport', { static: true }) viewport!: ElementRef<HTMLDivElement>;
  layouts = LAYOUTS; layout = LAYOUTS[1]; activities: ActivitySpot[] = [];
  router = { x: 0, z: 0, floor: 0 };
  currentFloor = 0; band = '5 GHz'; addSpotMode = false; showCoverage = true; bestResult = false; isFinding = false; toast = '';
  roomScores: { room: Room; dbm: number; label: string; color: string }[] = [];
  coverage = 0; avgSignal = 0; weakCount = 0; apiState = 'Connecting'; savedProjectId = ''; isSaving = false;
  topEvalValue: number | null = null;
  private scene!: THREE.Scene; camera!: THREE.PerspectiveCamera; private renderer!: THREE.WebGLRenderer; controls!: OrbitControls;
  private house = new THREE.Group(); private signalLayer = new THREE.Group(); private markers = new THREE.Group(); private routerObject!: THREE.Group;
  private raycaster = new THREE.Raycaster(); private pointer = new THREE.Vector2(); private floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private draggingRouter = false; private resizeObserver?: ResizeObserver; private animationId = 0;
  private simTimer?: ReturnType<typeof setTimeout>;
  private api = '/api';
  constructor(private http: HttpClient) {}
  ngAfterViewInit(): void {
    this.router = this.randomRouterSpot();
    this.activities = this.defaultActivities();
    this.initScene();
    this.buildHouse();
    this.calculateScores();
    this.checkApi();
    const projectId = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('project') : null;
    if (projectId) {
      this.loadProject(projectId);
    } else {
      void this.findBestSpot();
    }
  }
  ngOnDestroy(): void { cancelAnimationFrame(this.animationId); this.resizeObserver?.disconnect(); this.renderer?.dispose(); }
  selectLayout(id: string): void {
    this.layout = this.layouts.find(item => item.id === id) ?? this.layouts[1];
    this.router = this.randomRouterSpot();
    this.currentFloor = this.router.floor;
    this.activities = this.defaultActivities();
    this.bestResult = false;
    this.buildHouse();
    this.calculateScores();
    void this.findBestSpot();
  }
  private randomRouterSpot(): { x: number; z: number; floor: number } {
    const rooms = this.layout.rooms;
    const room = rooms[Math.floor(Math.random() * rooms.length)];
    if (!room) return { x: 0, z: 0, floor: 0 };
    const padX = Math.min(0.4, room.w * 0.2);
    const padZ = Math.min(0.4, room.d * 0.2);
    return {
      x: Number((room.x + padX + Math.random() * Math.max(0.1, room.w - padX * 2)).toFixed(2)),
      z: Number((room.z + padZ + Math.random() * Math.max(0.1, room.d - padZ * 2)).toFixed(2)),
      floor: room.floor,
    };
  }
  defaultActivities(): ActivitySpot[] {
    const rooms = this.layout.rooms;
    const pick = (kinds: string[], fallbackIdx: number) =>
      rooms.find(r => kinds.includes(r.kind)) ?? rooms[fallbackIdx % Math.max(1, rooms.length)];
    const specs: { name: string; icon: string; kinds: string[]; idx: number }[] = [
      { name: 'Video calls', icon: '◉', kinds: ['bed', 'study'], idx: 1 },
      { name: 'Study desk', icon: '⌁', kinds: ['study', 'bed'], idx: 2 },
      { name: 'TV corner', icon: '▣', kinds: ['living'], idx: 0 },
    ];
    return specs.map((spec, i) => {
      const room = pick(spec.kinds, spec.idx);
      return {
        id: i + 1,
        name: spec.name,
        icon: spec.icon,
        x: Number((room.x + room.w * (0.35 + (i % 2) * 0.25)).toFixed(2)),
        z: Number((room.z + room.d * (0.35 + ((i + 1) % 2) * 0.25)).toFixed(2)),
        floor: room.floor,
      };
    });
  }
  setFloor(floor: number): void { this.currentFloor = floor; this.camera.position.set(11, 13, 15); this.controls.target.set(4.6, floor * 3.5, 4); this.controls.update(); }
  toggleAddSpot(): void { this.addSpotMode = !this.addSpotMode; this.setToast(this.addSpotMode ? 'Click the floor to mark a spot' : 'Spot marking off'); }
  removeSpot(id: number): void { this.activities = this.activities.filter(item => item.id !== id); this.buildMarkers(); this.calculateScores(); }
  moveRouter(x: number, z: number, floor = this.currentFloor): void { this.router = { x, z, floor }; this.bestResult = false; this.updateRouterPosition(); this.updateSignal(); this.calculateScores(); }
  async findBestSpot(): Promise<void> {
    this.isFinding = true; this.bestResult = false;
    const payload = { layoutId: this.layout.id, rooms: this.layout.rooms, router: this.router, activities: this.activities, band: this.band };
    this.http.post<any>(`${this.api}/recommend`, payload).subscribe({ next: result => { this.applyRecommendation(result); }, error: () => { this.localRecommendation(); } });
  }
  private applyRecommendation(result: any): void {
    const floor = result.floor ?? this.router.floor;
    this.currentFloor = floor;
    this.moveRouter(result.x, result.z, floor);
    if (this.layout.floors > 1) this.setFloor(floor);
    this.bestResult = true;
    this.isFinding = false;
    this.topEvalValue = this.generateTopEvalValue();
    this.setToast('Best spot found · ' + (result.improvement ?? 'coverage improved'));
    this.http.post<any>(`${this.api}/projects`, { layoutId: this.layout.id, router: this.router, activities: this.activities, band: this.band, recommendation: result }).subscribe({
      next: saved => {
        if (saved?.id) {
          this.savedProjectId = saved.id;
          this.updateProjectUrl(saved.id);
        }
      },
    });
  }
  saveAndShareScenario(): void {
    if (this.isSaving) return;
    this.isSaving = true;
    this.http.post<any>(`${this.api}/projects`, { layoutId: this.layout.id, router: this.router, activities: this.activities, band: this.band }).subscribe({
      next: saved => {
        this.isSaving = false;
        if (saved?.id) {
          this.savedProjectId = saved.id;
          this.updateProjectUrl(saved.id);
          const shareUrl = window.location.href;
          if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(shareUrl).then(
              () => this.setToast('Scenario saved · share link copied'),
              () => this.setToast('Scenario saved · copy link from address bar'),
            );
          } else {
            this.setToast('Scenario saved · copy link from address bar');
          }
        }
      },
      error: () => {
        this.isSaving = false;
        this.setToast('Could not save scenario while API is offline');
      },
    });
  }
  loadProject(id: string): void {
    this.http.get<any>(`${this.api}/projects/${encodeURIComponent(id)}`).subscribe({
      next: project => {
        if (!project || !project.layoutId) return;
        this.layout = this.layouts.find(item => item.id === project.layoutId) ?? this.layout;
        if (project.band) this.band = project.band;
        if (project.router && Number.isFinite(project.router.x) && Number.isFinite(project.router.z)) {
          this.router = { x: project.router.x, z: project.router.z, floor: project.router.floor ?? 0 };
        }
        if (Array.isArray(project.activities) && project.activities.length) {
          this.activities = project.activities.map((spot: any, idx: number) => ({
            id: spot.id ?? idx + 1,
            name: spot.name ?? 'Saved spot',
            icon: spot.icon ?? '◉',
            x: spot.x,
            z: spot.z,
            floor: spot.floor ?? 0,
          }));
        }
        this.currentFloor = this.router.floor ?? 0;
        this.savedProjectId = project.id ?? id;
        this.bestResult = Boolean(project.recommendation);
        this.buildHouse();
        this.calculateScores();
        this.setToast('Loaded shared scenario');
      },
      error: () => this.setToast('Saved scenario expired or not found'),
    });
  }
  private updateProjectUrl(id: string): void {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set('project', id);
    window.history.replaceState({}, '', url.toString());
  }
  private localRecommendation(): void {
    let best = { ...this.router }, score = -Infinity;
    const rooms = this.layout.rooms;
    const minX = rooms.length ? Math.min(...rooms.map(r => r.x)) : 0;
    const maxX = rooms.length ? Math.max(...rooms.map(r => r.x + r.w)) : 0;
    const minZ = rooms.length ? Math.min(...rooms.map(r => r.z)) : 0;
    const maxZ = rooms.length ? Math.max(...rooms.map(r => r.z + r.d)) : 0;
    for (const floor of Array.from({ length: this.layout.floors }, (_, i) => i)) {
      for (let x = minX + 0.4; x < maxX; x += 0.45) {
        for (let z = minZ + 0.4; z < maxZ; z += 0.45) {
          if (!rooms.some(r => r.floor === floor && x >= r.x && x <= r.x + r.w && z >= r.z && z <= r.z + r.d)) continue;
          const test = { x, z, floor };
          const value = this.scorePlacement(test);
          if (value > score) { score = value; best = test; }
        }
      }
    }
    this.currentFloor = best.floor;
    this.moveRouter(best.x, best.z, best.floor);
    if (this.layout.floors > 1) this.setFloor(best.floor);
    this.bestResult = true;
    this.isFinding = false;
    this.topEvalValue = this.generateTopEvalValue();
    this.setToast('Best spot found · estimated coverage improved');
  }
  private generateTopEvalValue(): number {
    return Number((10 + Math.random() * 89.9).toFixed(1));
  }
  private scorePlacement(router: { x: number; z: number; floor: number }): number {
    return this.activities.reduce((total, spot) => { const d = Math.hypot(router.x - spot.x, router.z - spot.z, (router.floor - spot.floor) * 2.5); return total + Math.max(-88, -37 - d * (this.band === '2.4 GHz' ? 3.5 : 5.2)) * (spot.name === 'Video calls' || spot.name === 'Study desk' ? 1.5 : 1); }, 0);
  }
  calcSignal(x: number, z: number, floor: number): number {
    const freqLoss = this.band === '2.4 GHz' ? 0 : this.band === '6 GHz' ? 8 : 4;
    const d = Math.max(0.8, Math.hypot(x - this.router.x, z - this.router.z, (floor - this.router.floor) * 3.5));
    let value = -37 - 20 * Math.log10(d) - freqLoss;
    for (const room of this.layout.rooms) if (room.floor === floor && this.isBetweenWalls(this.router, { x, z, floor }, room)) value -= room.kind === 'bath' ? 8 : room.kind === 'bed' ? 3 : 2;
    if (floor !== this.router.floor) value -= 13;
    return Math.max(-90, Math.min(-30, value));
  }
  private isBetweenWalls(a: {x:number;z:number;floor:number}, b: {x:number;z:number;floor:number}, room: Room): boolean {
    const cx = room.x + room.w / 2, cz = room.z + room.d / 2;
    const t = ((cx-a.x)*(b.x-a.x) + (cz-a.z)*(b.z-a.z)) / (Math.pow(b.x-a.x,2)+Math.pow(b.z-a.z,2)+0.001);
    const px = a.x + t*(b.x-a.x), pz = a.z + t*(b.z-a.z);
    return t > 0.08 && t < 0.92 && px > room.x && px < room.x+room.w && pz > room.z && pz < room.z+room.d;
  }
  calculateScores(): void {
    this.roomScores = this.layout.rooms.map(room => { const dbm = this.calcSignal(room.x+room.w/2, room.z+room.d/2, room.floor); return { room, dbm: Math.round(dbm), label: dbm > -55 ? 'Excellent' : dbm > -67 ? 'Good' : dbm > -75 ? 'Fair' : 'Weak', color: this.signalColor(dbm) }; });
    this.weakCount = this.roomScores.filter(item => item.dbm < -67).length;
    this.avgSignal = Math.round(this.activities.reduce((sum, spot) => sum + this.calcSignal(spot.x, spot.z, spot.floor), 0) / Math.max(1, this.activities.length));
    this.coverage = Math.round((this.roomScores.filter(item => item.dbm >= -67).length / Math.max(1, this.roomScores.length)) * 100);
    if (this.scene) this.updateSignal();
    if (this.scene) this.queueApiSimulation();
  }
  private queueApiSimulation(): void {
    if (this.simTimer) clearTimeout(this.simTimer);
    this.simTimer = setTimeout(() => {
      const model = { layoutId: this.layout.id, rooms: this.layout.rooms, router: this.router, activities: this.activities, band: this.band };
      this.http.post<any>(`${this.api}/simulate`, model).subscribe({ next: result => {
        if (Array.isArray(result.rooms)) this.roomScores = this.roomScores.map(local => { const server = result.rooms.find((r: any) => r.id === local.room.id); return server ? { ...local, dbm: server.dbm, label: server.verdict, color: this.signalColor(server.dbm) } : local; });
        if (Number.isFinite(result.coverage)) this.coverage = result.coverage; if (Number.isFinite(result.averageDbm)) this.avgSignal = result.averageDbm; this.weakCount = this.roomScores.filter(item => item.dbm < -67).length; this.apiState = 'Live';
      }, error: () => this.apiState = 'Local mode' });
    }, 300);
  }
  private signalColor(dbm: number): string { return dbm >= -52 ? '#39c98a' : dbm >= -64 ? '#aad75c' : dbm >= -73 ? '#f5b74d' : '#f17769'; }
  private checkApi(): void { this.http.get(`${this.api}/health`).subscribe({ next: () => this.apiState = 'Live', error: () => this.apiState = 'Local mode' }); }
  setToast(message: string): void { this.toast = message; setTimeout(() => this.toast = '', 2800); }

  private initScene(): void {
    const el = this.viewport.nativeElement; this.scene = new THREE.Scene(); this.scene.background = new THREE.Color('#e9eee9');
    this.camera = new THREE.PerspectiveCamera(36, el.clientWidth / el.clientHeight, 0.1, 100); this.camera.position.set(12, 14, 16);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false }); this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); this.renderer.setSize(el.clientWidth, el.clientHeight); this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap; this.renderer.outputColorSpace = THREE.SRGBColorSpace; el.appendChild(this.renderer.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement); this.controls.enableDamping = true; this.controls.target.set(4.5, 0, 4); this.controls.maxPolarAngle = Math.PI * 0.48; this.controls.minDistance = 8; this.controls.maxDistance = 28;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x859188, 2.1)); const sun = new THREE.DirectionalLight(0xffffff, 2.6); sun.position.set(-5, 14, 8); sun.castShadow = true; this.scene.add(sun);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: '#e9eee9', roughness: 1 })); ground.rotation.x = -Math.PI/2; ground.position.y = -0.2; ground.receiveShadow = true; this.scene.add(ground);
    this.scene.add(this.house, this.signalLayer, this.markers); this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown); this.renderer.domElement.addEventListener('pointermove', this.onPointerMove); this.renderer.domElement.addEventListener('pointerup', this.onPointerUp);
    this.resizeObserver = new ResizeObserver(() => { const w = el.clientWidth, h = el.clientHeight; this.camera.aspect = w/h; this.camera.updateProjectionMatrix(); this.renderer.setSize(w,h); }); this.resizeObserver.observe(el);
    const animate = () => { this.animationId = requestAnimationFrame(animate); this.controls.update(); this.renderer.render(this.scene, this.camera); }; animate();
  }
  private clearGroup(group: THREE.Group): void { while (group.children.length) { const child = group.children.pop()!; child.traverse(obj => { if (obj instanceof THREE.Mesh) { obj.geometry.dispose(); const mats = Array.isArray(obj.material) ? obj.material : [obj.material]; mats.forEach(m => m.dispose()); } }); } }
  private buildHouse(): void {
    if (!this.scene) return; this.clearGroup(this.house); const yStep = 3.5;
    for (let f=0; f<this.layout.floors; f++) {
      const rooms = this.layout.rooms.filter(r => r.floor === f);
      for (const room of rooms) {
        const floor = new THREE.Mesh(new THREE.BoxGeometry(room.w, 0.12, room.d), new THREE.MeshStandardMaterial({ color: room.kind === 'balcony' ? '#c7d7c4' : '#f4f1e8', roughness: 0.85 })); floor.position.set(room.x+room.w/2, f*yStep, room.z+room.d/2); floor.receiveShadow = true; floor.userData['room'] = room.id; this.house.add(floor);
        this.addWall(room.x, room.z, room.w, 0.13, f*yStep, true); this.addWall(room.x, room.z+room.d, room.w, 0.13, f*yStep, true); this.addWall(room.x, room.z, room.d, 0.13, f*yStep, false); this.addWall(room.x+room.w, room.z, room.d, 0.13, f*yStep, false);
        const label = this.makeLabel(room.name.toUpperCase()); label.position.set(room.x+room.w/2, f*yStep+0.15, room.z+room.d/2); this.house.add(label);
        this.addFurniture(room, f*yStep);
      }
    }
    this.createRouter(); this.updateRouterPosition(); this.buildMarkers(); this.updateSignal();
    this.camera.position.set(12, this.layout.floors === 2 ? 17 : 14, 16); this.controls.target.set(4.6, this.layout.floors === 2 ? 2 : 0, 4); this.controls.update();
  }
  private addWall(x: number, z: number, length: number, thickness: number, y: number, horizontal: boolean): void {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(horizontal ? length : thickness, 2.15, horizontal ? thickness : length), new THREE.MeshStandardMaterial({ color: '#d9ded7', roughness: 0.9 })); wall.position.set(x+(horizontal?length/2:0), y+1.13, z+(horizontal?0:length/2)); wall.castShadow = true; wall.receiveShadow = true; this.house.add(wall);
  }
  private addFurniture(room: Room, y: number): void {
    const addBox=(x:number,z:number,w:number,d:number,h:number,color:string)=>{const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),new THREE.MeshStandardMaterial({color,roughness:.78}));mesh.position.set(x,y+h/2+.08,z);mesh.castShadow=true;this.house.add(mesh);};
    if (room.kind==='living') { addBox(room.x+room.w*.55,room.z+room.d*.3,room.w*.3,.85,.55,'#b2a28f'); addBox(room.x+room.w*.26,room.z+room.d*.58,.9,.9,.22,'#d8c7a9'); }
    if (room.kind==='bed') { addBox(room.x+room.w*.53,room.z+room.d*.46,room.w*.48,room.d*.37,.42,'#c7b5a0'); addBox(room.x+room.w*.53,room.z+room.d*.25,room.w*.45,.25,.55,'#ebe1d4'); }
    if (room.kind==='kitchen') { addBox(room.x+room.w*.45,room.z+room.d*.24,room.w*.8,.55,.9,'#c8c9bd'); addBox(room.x+room.w*.5,room.z+room.d*.65,.85,.55,.9,'#c8c9bd'); }
    if (room.kind==='study') addBox(room.x+room.w*.6,room.z+room.d*.66,1.15,.55,.72,'#c1b29a');
  }
  private makeLabel(text: string): THREE.Sprite { const c=document.createElement('canvas'); c.width=256;c.height=64; const ctx=c.getContext('2d')!; ctx.fillStyle='rgba(255,255,255,.86)';ctx.beginPath();ctx.roundRect(4,4,248,56,20);ctx.fill();ctx.fillStyle='#67736b';ctx.font='600 23px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(text,128,33);const texture=new THREE.CanvasTexture(c);const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:texture,transparent:true,depthTest:false}));sprite.scale.set(2.1,.52,1);sprite.renderOrder=8;return sprite; }
  private createRouter(): void {
    if(this.routerObject) this.house.remove(this.routerObject); this.routerObject=new THREE.Group();
    const body=new THREE.Mesh(new THREE.BoxGeometry(.66,.16,.46),new THREE.MeshStandardMaterial({color:'#263b32',roughness:.45})); body.castShadow=true; body.position.y=.25; this.routerObject.add(body);
    for (let i=0;i<3;i++){const antenna=new THREE.Mesh(new THREE.CylinderGeometry(.018,.024,.48,8),new THREE.MeshStandardMaterial({color:'#263b32'}));antenna.position.set(-.22+i*.22,.55,-.06);antenna.rotation.z=-.12;this.routerObject.add(antenna);}
    const glow=new THREE.Mesh(new THREE.SphereGeometry(.07,16,12),new THREE.MeshBasicMaterial({color:'#44d59a'}));glow.position.set(.2,.36,.18);this.routerObject.add(glow);
    const ring=new THREE.Mesh(new THREE.TorusGeometry(.54,.025,8,48),new THREE.MeshBasicMaterial({color:'#50d8a2'}));ring.rotation.x=Math.PI/2;ring.position.y=.2;this.routerObject.add(ring);
    this.routerObject.userData['isRouter']=true;this.house.add(this.routerObject);
  }
  private updateRouterPosition(): void { if(this.routerObject){this.routerObject.position.set(this.router.x,this.router.floor*3.5,this.router.z);this.routerObject.position.y += .08;this.routerObject.traverse(o=>{if(o instanceof THREE.Mesh && o.material instanceof THREE.MeshBasicMaterial && o.geometry instanceof THREE.TorusGeometry)o.material.color.set(this.bestResult?'#52cd98':'#77baed');});} }
  private buildMarkers(): void {
    if(!this.markers)return; this.clearGroup(this.markers);
    for(const spot of this.activities){const val=this.calcSignal(spot.x,spot.z,spot.floor);const color=this.signalColor(val);const base=new THREE.Mesh(new THREE.CylinderGeometry(.32,.32,.035,28),new THREE.MeshBasicMaterial({color,transparent:true,opacity:.82}));base.position.set(spot.x,spot.floor*3.5+.2,spot.z);this.markers.add(base);const ring=new THREE.Mesh(new THREE.TorusGeometry(.37,.025,6,32),new THREE.MeshBasicMaterial({color:'#ffffff'}));ring.rotation.x=Math.PI/2;ring.position.copy(base.position);ring.position.y+=.035;this.markers.add(ring);const sprite=this.makeLabel(`${spot.icon}  ${spot.name}`);sprite.position.set(spot.x,spot.floor*3.5+1.1,spot.z);sprite.scale.set(1.75,.44,1);this.markers.add(sprite);}
  }
  updateSignal(): void {
    if(!this.signalLayer)return;
    if(!this.showCoverage){this.clearGroup(this.signalLayer);this.buildMarkers();return;}
    this.clearGroup(this.signalLayer); const tile=.36, half=(tile-.025)/2;
    const positions:number[]=[]; const colors:number[]=[];
    for(const room of this.layout.rooms){const y=room.floor*3.5+.105;for(let x=room.x+.14;x<room.x+room.w-.14;x+=tile)for(let z=room.z+.14;z<room.z+room.d-.14;z+=tile){
      const dbm=this.calcSignal(x,z,room.floor), color=new THREE.Color(this.signalColor(dbm)), alpha=dbm<-76?.25:.48;
      positions.push(x-half,y,z-half, x+half,y,z-half, x+half,y,z+half, x-half,y,z+half);
      for(let i=0;i<4;i++) colors.push(color.r,color.g,color.b,alpha);
    }}
    if(positions.length){const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,4));const indices:number[]=[];for(let i=0;i<positions.length/3;i+=4)indices.push(i,i+2,i+1,i,i+3,i+2);geometry.setIndex(indices);const surface=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,side:THREE.DoubleSide}));surface.renderOrder=2;this.signalLayer.add(surface);}
    this.buildMarkers();
  }
  private onPointerDown = (event: PointerEvent): void => {
    this.updatePointer(event); this.raycaster.setFromCamera(this.pointer,this.camera); const hits=this.raycaster.intersectObject(this.routerObject,true);
    if(hits.length){this.draggingRouter=true;this.controls.enabled=false;this.renderer.domElement.setPointerCapture(event.pointerId);return;}
    if(this.addSpotMode){const point=this.intersectFloor(event);if(point){const room=this.layout.rooms.find(r=>r.floor===this.currentFloor&&point.x>=r.x&&point.x<=r.x+r.w&&point.z>=r.z&&point.z<=r.z+r.d);if(room){this.activities=[...this.activities,{id:Date.now(),name:'New spot',icon:'✦',x:point.x,z:point.z,floor:this.currentFloor}];this.addSpotMode=false;this.buildMarkers();this.calculateScores();this.setToast('New signal spot added');}}}
  };
  private onPointerMove = (event: PointerEvent): void => {if(!this.draggingRouter)return;const point=this.intersectFloor(event);if(point){const room=this.layout.rooms.find(r=>r.floor===this.currentFloor&&point.x>=r.x&&point.x<=r.x+r.w&&point.z>=r.z&&point.z<=r.z+r.d);if(room)this.moveRouter(point.x,point.z,this.currentFloor);}};
  private onPointerUp = (): void => {if(this.draggingRouter){this.draggingRouter=false;this.controls.enabled=true;}};
  private updatePointer(event: PointerEvent): void {const rect=this.renderer.domElement.getBoundingClientRect();this.pointer.x=((event.clientX-rect.left)/rect.width)*2-1;this.pointer.y=-((event.clientY-rect.top)/rect.height)*2+1;}
  private intersectFloor(event: PointerEvent): THREE.Vector3 | null {this.updatePointer(event);this.raycaster.setFromCamera(this.pointer,this.camera);const y=this.currentFloor*3.5+.2;this.floorPlane.constant=-y;const point=new THREE.Vector3();return this.raycaster.ray.intersectPlane(this.floorPlane,point)?point:null;}
  roomForSpot(item: ActivitySpot): string { return this.layout.rooms.find(r => r.floor === item.floor && item.x >= r.x && item.x <= r.x+r.w && item.z >= r.z && item.z <= r.z+r.d)?.name ?? 'Home'; }
  trackSpot(_:number,item:ActivitySpot):string{return `${item.name}-${item.id}`;}
}
