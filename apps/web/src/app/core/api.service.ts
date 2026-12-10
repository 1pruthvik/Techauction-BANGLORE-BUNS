import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type {
  ChannelPlan,
  CalibrationResult,
  OptimizeResult,
  Project,
  ProjectAudit,
  Band,
} from './engine';

export interface ApiStatus {
  service: string;
  version: string;
  environment: string;
  region: string;
  uptimeSeconds: number;
  redis: { mode: 'redis' | 'memory'; connected: boolean; error: string | null };
  powerAutomate: { configured: boolean };
  git: { commit: string };
}

export interface OpsSummary {
  generatedAt: string;
  uptimeSeconds: number;
  version: string;
  redis: { mode: string; up: boolean };
  http: { requests: number; avgMs: number; errors: number };
  coverage: { runs: number; avgMs: number; cells: number };
  optimizer: { runs: number; avgMs: number };
  cache: { hits: number; misses: number; hitRate: number };
  alerts: { delivered: number; skipped: number };
  projects: number;
  memory: { rssMb: number; heapMb: number };
  audits: number;
}

export interface ProjectSummary {
  id: string;
  name: string;
  floors: number;
  updatedAt: string;
  createdAt: string;
  areaM2: number;
  apCount: number;
}

export interface AuditResponse {
  audit: ProjectAudit;
  notification: { delivered: boolean; reason: string } | null;
}

const WORKSPACE_KEY = 'signalforge.workspace.v1';

function makeWorkspace(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  readonly base = '/api';

  readonly workspace = signal(this.readWorkspace());
  readonly online = signal(false);
  readonly status = signal<ApiStatus | null>(null);
  readonly ops = signal<OpsSummary | null>(null);
  readonly plans = signal<ProjectSummary[]>([]);
  readonly alertConfig = signal<{ configured: boolean; channel: string } | null>(null);

  private timer: ReturnType<typeof setInterval> | null = null;

  private readWorkspace(): string {
    try {
      const existing = localStorage.getItem(WORKSPACE_KEY);
      if (existing) return existing;
      const created = makeWorkspace();
      localStorage.setItem(WORKSPACE_KEY, created);
      return created;
    } catch {
      return 'demo';
    }
  }

  start(): void {
    if (this.timer) clearInterval(this.timer);
    void this.ping();
    this.timer = setInterval(() => void this.ping(), 25_000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async ping(): Promise<boolean> {
    try {
      const status = await firstValueFrom(this.http.get<ApiStatus>(`${this.base}/status`));
      this.status.set(status);
      this.online.set(true);
      const [ops, alert] = await Promise.all([
        this.safeGet<OpsSummary>('/ops/summary'),
        this.safeGet<{ configured: boolean; channel: string }>('/alerts/config'),
      ]);
      if (ops) this.ops.set(ops);
      if (alert) this.alertConfig.set(alert);
      return true;
    } catch {
      this.online.set(false);
      return false;
    }
  }

  private async safeGet<T>(path: string): Promise<T | null> {
    try {
      return await firstValueFrom(this.http.get<T>(`${this.base}${path}`));
    } catch {
      return null;
    }
  }

  private ws(): string {
    return encodeURIComponent(this.workspace());
  }

  async listProjects(): Promise<ProjectSummary[]> {
    try {
      const list = await firstValueFrom(this.http.get<ProjectSummary[]>(`${this.base}/projects?workspace=${this.ws()}`));
      this.plans.set(list);
      return list;
    } catch {
      return [];
    }
  }

  async saveProject(project: Project): Promise<Project | null> {
    try {
      const saved = await firstValueFrom(
        this.http.post<Project>(`${this.base}/projects`, { workspace: this.workspace(), project }),
      );
      this.online.set(true);
      return saved;
    } catch (err) {
      this.online.set(false);
      return null;
    }
  }

  async deleteProject(id: string): Promise<boolean> {
    try {
      await firstValueFrom(this.http.delete(`${this.base}/projects/${encodeURIComponent(id)}?workspace=${this.ws()}`));
      return true;
    } catch {
      return false;
    }
  }

  async loadProject(id: string): Promise<Project | null> {
    return this.safeGet<Project>(`/projects/${encodeURIComponent(id)}?workspace=${this.ws()}`);
  }

  async share(id: string): Promise<{ token: string; path: string; expiresInDays: number } | null> {
    try {
      return await firstValueFrom(
        this.http.post<{ token: string; path: string; expiresInDays: number }>(
          `${this.base}/projects/${encodeURIComponent(id)}/share?workspace=${this.ws()}`,
          {},
        ),
      );
    } catch {
      return null;
    }
  }

  async shared(token: string): Promise<Project | null> {
    const res = await this.safeGet<{ project: Project }>(`/share/${encodeURIComponent(token)}`);
    return res?.project ?? null;
  }

  async audit(project: Project, goalPct: number, notify = false): Promise<AuditResponse | null> {
    try {
      return await firstValueFrom(
        this.http.post<AuditResponse>(`${this.base}/coverage/audit`, { project, goalPct, notify, workspace: this.workspace() }),
      );
    } catch {
      return null;
    }
  }

  async cloudOptimize(project: Project, floorIndex: number, band: Band, mode: string, goalPct: number): Promise<OptimizeResult | null> {
    try {
      return await firstValueFrom(
        this.http.post<OptimizeResult>(`${this.base}/coverage/optimize`, { project, floorIndex, band, mode, goalPct }),
      );
    } catch {
      return null;
    }
  }

  async cloudChannels(project: Project): Promise<ChannelPlan | null> {
    try {
      return await firstValueFrom(this.http.post<ChannelPlan>(`${this.base}/coverage/channels`, { project }));
    } catch {
      return null;
    }
  }

  async cloudCalibrate(project: Project, readings: unknown[]): Promise<CalibrationResult | null> {
    try {
      return await firstValueFrom(
        this.http.post<CalibrationResult>(`${this.base}/coverage/calibrate`, { project, readings }),
      );
    } catch {
      return null;
    }
  }

  async testAlert(message?: string): Promise<{ delivered: boolean; reason: string } | null> {
    try {
      return await firstValueFrom(
        this.http.post<{ delivered: boolean; reason: string }>(`${this.base}/alerts/test`, { message }),
      );
    } catch (err) {
      const message = err instanceof HttpErrorResponse ? `HTTP ${err.status}` : 'network error';
      return { delivered: false, reason: message };
    }
  }

  async sweep(goalPct: number, notify: boolean): Promise<{ summary: string; total: number; passed: number; failed: number } | null> {
    try {
      return await firstValueFrom(
        this.http.post<{ summary: string; total: number; passed: number; failed: number }>(`${this.base}/audits/sweep`, {
          workspace: this.workspace(),
          goalPct,
          notify,
        }),
      );
    } catch {
      return null;
    }
  }
}
