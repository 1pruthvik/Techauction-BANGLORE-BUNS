import { Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { CacheService } from './cache.service';
import { MetricsService } from './metrics.service';
type Room = { id: string; name: string; x: number; z: number; w: number; d: number; floor: number; kind: string };
type Spot = { id?: number; name?: string; x: number; z: number; floor: number; priority?: number; txPowerDbm?: number };
type Model = { layoutId: string; rooms: Room[]; router: Spot; activities: Spot[]; band: string };
@Injectable()
export class WifiService {
  constructor(private cache: CacheService, private metrics: MetricsService) {}
  async simulate(model: Model) {
    const cacheKey = 'sim:' + createHash('sha1').update(JSON.stringify(model)).digest('hex');
    const cached = await this.cache.get<any>(cacheKey); if (cached) return { ...cached, cached: true };
    const rooms = (model.rooms ?? []).map(room => { const dbm = this.signal(room.x + room.w / 2, room.z + room.d / 2, room.floor, model); return { id: room.id, name: room.name, floor: room.floor, dbm: Math.round(dbm), verdict: dbm > -55 ? 'Excellent' : dbm > -67 ? 'Good' : dbm > -75 ? 'Fair' : 'Weak' }; });
    const activities = (model.activities ?? []).map(spot => ({ id: spot.id, name: spot.name, dbm: Math.round(this.signal(spot.x, spot.z, spot.floor, model)), floor: spot.floor }));
    const result = { rooms, activities, coverage: rooms.length ? Math.round(rooms.filter(r => r.dbm >= -67).length / rooms.length * 100) : 0, averageDbm: activities.length ? Math.round(activities.reduce((s, a) => s + a.dbm, 0) / activities.length) : -80, cached: false, model: 'indoor-log-distance-with-material-attenuation' };
    this.metrics.simulations.inc(); await this.cache.set(cacheKey, result); return result;
  }
  async recommend(model: Model) {
    const end = this.metrics.duration.startTimer();
    const cacheKey = 'recommend:' + createHash('sha1').update(JSON.stringify(model)).digest('hex');
    const cached = await this.cache.get<any>(cacheKey); if (cached) { end(); return { ...cached, cached: true }; }
    const rooms = model.rooms ?? []; const activities = model.activities ?? []; const floors = [...new Set(rooms.map(r => r.floor))];
    const before = this.evaluate(model.router, model);
    const centerX = rooms.reduce((sum, room) => sum + room.x + room.w / 2, 0) / Math.max(1, rooms.length);
    const centerZ = rooms.reduce((sum, room) => sum + room.z + room.d / 2, 0) / Math.max(1, rooms.length);
    const priorityTotal = activities.reduce((sum, spot) => sum + Math.max(1, spot.priority ?? 3), 0);
    const scorePlacement = (candidate: Spot): number => {
      const roomStrengths = rooms.map(room => this.signal(room.x + room.w / 2, room.z + room.d / 2, room.floor, { ...model, router: candidate }));
      const spotStrengths = activities.map(spot => this.signal(spot.x, spot.z, spot.floor, { ...model, router: candidate }));
      const prioritySignal = spotStrengths.reduce((sum, dbm, index) => sum + dbm * Math.max(1, activities[index]?.priority ?? 3), 0) / Math.max(1, priorityTotal);
      const roomUtility = roomStrengths.reduce((total, dbm) => total + (dbm >= -67 ? 7 : 0) + dbm * .11, 0) / Math.max(1, roomStrengths.length);
      const centerBias = Math.hypot(candidate.x - centerX, candidate.z - centerZ);
      return prioritySignal * 1.75 + roomUtility - centerBias * .05;
    };
    let best: Spot = { ...model.router }, bestScore = scorePlacement(model.router);
    for (const floor of floors) for (let x = 0.5; x < 12; x += .35) for (let z = 0.5; z < 12; z += .35) {
      if (!rooms.some(room => room.floor === floor && x >= room.x && x <= room.x + room.w && z >= room.z && z <= room.z + room.d)) continue;
      const candidate = { name: 'Router', x, z, floor, txPowerDbm: model.router.txPowerDbm };
      if (this.evaluate(candidate, model) < before) continue;
      const score = scorePlacement(candidate);
      if (score > bestScore) { bestScore = score; best = candidate; }
    }
    const after = this.evaluate(best, model);
    const improvement = after > before ? `+${after - before}% estimated room coverage` : `Coverage maintained at ${after}% while prioritizing activities`;
    const result = { ...best, improvement, score: Math.round(bestScore * 100) / 100, beforeCoverage: before, afterCoverage: after, cached: false };
    this.metrics.recommendations.inc(); end(); await this.cache.set(cacheKey, result); return result;
  }
  async saveProject(project: any) { const id = randomUUID(); const record = { id, createdAt: new Date().toISOString(), ...project }; await this.cache.set(`project:${id}`, record); return record; }
  async getProject(id: string) { return this.cache.get(`project:${id}`); }
  private evaluate(router: Spot, model: Model): number { const rooms = model.rooms ?? []; return rooms.length ? Math.round(rooms.filter(r => this.signal(r.x+r.w/2,r.z+r.d/2,r.floor,{...model,router}) >= -67).length / rooms.length * 100) : 0; }
  private signal(x: number, z: number, floor: number, model: Model): number {
    const r = model.router ?? { x: 4, z: 4, floor: 0 }; const frequency = model.band === '2.4 GHz' ? 0 : model.band === '6 GHz' ? 8 : 4;
    const distance = Math.max(.8, Math.hypot(x-r.x,z-r.z,(floor-r.floor)*3.5)); let signal = -37 - 20*Math.log10(distance) - frequency + ((r.txPowerDbm ?? 20) - 20);
    if (floor !== r.floor) signal -= 13;
    for (const room of model.rooms ?? []) if (room.floor === floor && this.crossesInterior(room,r,{x,z,floor})) signal -= room.kind === 'bath' ? 8 : room.kind === 'bed' ? 3 : 2;
    return Math.max(-90, Math.min(-30, signal));
  }
  private crossesInterior(room: Room, a: Spot, b: Spot): boolean { const cx=room.x+room.w/2,cz=room.z+room.d/2,dx=b.x-a.x,dz=b.z-a.z,t=((cx-a.x)*dx+(cz-a.z)*dz)/(dx*dx+dz*dz+.001),px=a.x+t*dx,pz=a.z+t*dz;return t>.08&&t<.92&&px>room.x&&px<room.x+room.w&&pz>room.z&&pz<room.z+room.d; }
}
