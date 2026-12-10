import { Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { CacheService } from './cache.service';
import { MetricsService } from './metrics.service';
type Room = { id: string; name: string; x: number; z: number; w: number; d: number; floor: number; kind: string };
type Spot = { id?: number; name?: string; x: number; z: number; floor: number };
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
    let best: Spot = { ...model.router }, bestScore = -Infinity;
    const rooms = model.rooms ?? [];
    const floors = [...new Set(rooms.map(r => r.floor))];
    const minX = rooms.length ? Math.min(...rooms.map(r => r.x)) : 0;
    const maxX = rooms.length ? Math.max(...rooms.map(r => r.x + r.w)) : 0;
    const minZ = rooms.length ? Math.min(...rooms.map(r => r.z)) : 0;
    const maxZ = rooms.length ? Math.max(...rooms.map(r => r.z + r.d)) : 0;
    for (const floor of floors) for (let x = minX + 0.35; x < maxX; x += 0.35) for (let z = minZ + 0.35; z < maxZ; z += 0.35) {
      if (!rooms.some(room => room.floor === floor && x >= room.x && x <= room.x + room.w && z >= room.z && z <= room.z + room.d)) continue;
      const candidate = { name: 'Router', x, z, floor }; const roomStrengths = rooms.map(r => this.signal(r.x + r.w / 2, r.z + r.d / 2, r.floor, { ...model, router: candidate }));
      const spotStrengths = (model.activities ?? []).map(s => this.signal(s.x, s.z, s.floor, { ...model, router: candidate }));
      const utility = (spotStrengths.reduce((a,b)=>a+b,0) / Math.max(1,spotStrengths.length)) * 1.75 + roomStrengths.reduce((total, dbm) => total + (dbm >= -67 ? 7 : 0) + dbm * .11, 0) / Math.max(1,roomStrengths.length);
      const centerBias = Math.hypot(x - (rooms.reduce((s,r)=>s+r.x+r.w/2,0)/Math.max(1,rooms.length)), z-(rooms.reduce((s,r)=>s+r.z+r.d/2,0)/Math.max(1,rooms.length)));
      const score = utility - centerBias * .05;
      if (score > bestScore) { bestScore = score; best = candidate; }
    }
    const before = this.evaluate(model.router, model); const after = this.evaluate(best, model);
    const result = { ...best, improvement: `${Math.max(0, after - before)}% better estimated coverage`, score: Math.round(bestScore * 100) / 100, beforeCoverage: before, afterCoverage: after, cached: false };
    this.metrics.recommendations.inc(); end(); await this.cache.set(cacheKey, result); return result;
  }
  async saveProject(project: any) { const id = randomUUID(); const record = { id, createdAt: new Date().toISOString(), ...project }; await this.cache.set(`project:${id}`, record); return record; }
  async getProject(id: string) { return this.cache.get(`project:${id}`); }
  private evaluate(router: Spot, model: Model): number { const rooms = model.rooms ?? []; return rooms.length ? Math.round(rooms.filter(r => this.signal(r.x+r.w/2,r.z+r.d/2,r.floor,{...model,router}) >= -67).length / rooms.length * 100) : 0; }
  private signal(x: number, z: number, floor: number, model: Model): number {
    const fallbackRoom = model.rooms?.[0];
    const r = model.router ?? {
      x: fallbackRoom ? fallbackRoom.x + fallbackRoom.w / 2 : 0,
      z: fallbackRoom ? fallbackRoom.z + fallbackRoom.d / 2 : 0,
      floor: fallbackRoom?.floor ?? 0,
    };
    const frequency = model.band === '2.4 GHz' ? 0 : model.band === '6 GHz' ? 8 : 4;
    const distance = Math.max(.8, Math.hypot(x-r.x,z-r.z,(floor-r.floor)*3.5)); let signal = -37 - 20*Math.log10(distance) - frequency;
    if (floor !== r.floor) signal -= 13;
    for (const room of model.rooms ?? []) if (room.floor === floor && this.crossesInterior(room,r,{x,z,floor})) signal -= room.kind === 'bath' ? 8 : room.kind === 'bed' ? 3 : 2;
    return Math.max(-90, Math.min(-30, signal));
  }
  private crossesInterior(room: Room, a: Spot, b: Spot): boolean { const cx=room.x+room.w/2,cz=room.z+room.d/2,dx=b.x-a.x,dz=b.z-a.z,t=((cx-a.x)*dx+(cz-a.z)*dz)/(dx*dx+dz*dz+.001),px=a.x+t*dx,pz=a.z+t*dz;return t>.08&&t<.92&&px>room.x&&px<room.x+room.w&&pz>room.z&&pz<room.z+room.d; }
}
