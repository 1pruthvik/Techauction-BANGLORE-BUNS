import { BadRequestException, Injectable, NotFoundException, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { RedisService } from '../common/redis.service';
import { storedProjects } from '../common/metrics';
import type { Project } from '@signalforge/engine';

export interface ProjectSummary {
  id: string;
  name: string;
  floors: number;
  updatedAt: string;
  createdAt: string;
  areaM2: number;
  apCount: number;
}

const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

@Injectable()
export class ProjectsService {
  constructor(
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  private wsKey(workspace: string) {
    return `sf:ws:${workspace}:projects`;
  }

  private projectKey(workspace: string, id: string) {
    return `sf:project:${workspace}:${id}`;
  }

  async list(workspace: string): Promise<ProjectSummary[]> {
    const ids = await this.redis.smembers(this.wsKey(workspace));
    const projects: ProjectSummary[] = [];
    for (const id of ids) {
      const p = await this.redis.getJson<Project>(this.projectKey(workspace, id));
      if (p) projects.push(this.summarise(p));
    }
    storedProjects.set(projects.length);
    return projects.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  }

  async get(workspace: string, id: string): Promise<Project> {
    this.assertId(id);
    const project = await this.redis.getJson<Project>(this.projectKey(workspace, id));
    if (!project) throw new NotFoundException(`Project ${id} not found`);
    return project;
  }

  async save(workspace: string, project: Project): Promise<Project> {
    this.assertProject(project);
    const now = new Date().toISOString();
    const next: Project = {
      ...project,
      createdAt: project.createdAt ?? now,
      updatedAt: now,
    };
    await this.redis.setJson(this.projectKey(workspace, next.id), next);
    await this.redis.sadd(this.wsKey(workspace), next.id);
    return next;
  }

  async remove(workspace: string, id: string): Promise<{ deleted: true }> {
    this.assertId(id);
    await this.redis.del(this.projectKey(workspace, id));
    await this.redis.srem(this.wsKey(workspace), id);
    return { deleted: true };
  }

  async share(workspace: string, id: string): Promise<{ token: string; expiresInDays: number; path: string }> {
    const project = await this.get(workspace, id);
    const token = randomBytes(12).toString('base64url');
    const days = this.config.get<number>('shareTtlDays') ?? 30;
    await this.redis.setJson(
      `sf:share:${token}`,
      { workspace, id, createdAt: new Date().toISOString(), name: project.name },
      days * 24 * 3600,
    );
    return { token, expiresInDays: days, path: `/s/${token}` };
  }

  async shared(token: string): Promise<{ project: Project; meta: { name: string; createdAt: string } }> {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) throw new BadRequestException('Invalid share token');
    const ref = await this.redis.getJson<{ workspace: string; id: string; createdAt: string; name: string }>(`sf:share:${token}`);
    if (!ref) throw new NotFoundException('This share link has expired or never existed');
    const project = await this.get(ref.workspace, ref.id);
    return { project, meta: { name: ref.name, createdAt: ref.createdAt } };
  }

  private summarise(project: Project): ProjectSummary {
    const area = project.floors.reduce(
      (sum, floor) =>
        sum +
        floor.rooms.reduce((roomSum, room) => {
          let s = 0;
          for (let i = 0; i < room.points.length; i++) {
            const a = room.points[i];
            const b = room.points[(i + 1) % room.points.length];
            s += a.x * b.y - b.x * a.y;
          }
          return roomSum + Math.abs(s) / 2;
        }, 0),
      0,
    );
    return {
      id: project.id,
      name: project.name,
      floors: project.floors.length,
      updatedAt: project.updatedAt,
      createdAt: project.createdAt,
      areaM2: Math.round(area * 10) / 10,
      apCount: project.floors.reduce((n, f) => n + f.aps.length, 0),
    };
  }

  private assertId(id: string) {
    if (!ID_RE.test(id)) throw new BadRequestException('Invalid project id');
  }

  private assertProject(project: Project) {
    if (!project || typeof project !== 'object') throw new BadRequestException('project is required');
    if (!Array.isArray(project.floors) || project.floors.length === 0) throw new BadRequestException('project.floors must be a non-empty array');
    if (project.floors.length > 12) throw new BadRequestException('A plan can have at most 12 floors');
    if (!project.settings || !project.settings.calibration) throw new BadRequestException('project.settings.calibration is required');
    for (const floor of project.floors) {
      if (!Array.isArray(floor.walls) || !Array.isArray(floor.rooms) || !Array.isArray(floor.aps)) {
        throw new BadRequestException(`Floor ${floor.id} is missing walls, rooms or aps`);
      }
      if (floor.walls.length > 400) throw new BadRequestException('At most 400 walls per floor');
    }
  }
}
