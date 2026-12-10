import { Controller, Get, Header, Inject, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { registry, redisUp, storedProjects } from '../common/metrics';
import { RedisService } from '../common/redis.service';
import type { MetricObjectWithValues, MetricValue } from 'prom-client';

interface MetricJson {
  name: string;
  values: MetricValue<string>[];
}

@ApiTags('ops')
@Controller()
export class OpsController {
  private readonly bootedAt = Date.now();

  constructor(
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  @Get('health')
  @ApiOperation({ summary: 'Liveness probe used by the ALB and ECS' })
  health() {
    return {
      status: 'ok',
      uptimeSeconds: Math.round((Date.now() - this.bootedAt) / 1000),
      version: this.config.get<string>('version'),
      redis: this.redis.mode,
    };
  }

  @Get('health/ready')
  @ApiOperation({ summary: 'Readiness probe: Redis is reachable or the memory fallback is active' })
  async ready() {
    const up = await this.redis.ping();
    redisUp.set(up ? 1 : 0);
    return {
      status: up ? 'ready' : 'degraded',
      redis: { mode: this.redis.mode, reachable: up, error: this.redis.error },
      uptimeSeconds: Math.round((Date.now() - this.bootedAt) / 1000),
    };
  }

  @Get('status')
  @ApiOperation({ summary: 'Runtime status for the in-app Ops panel' })
  status() {
    return {
      service: 'signalforge-api',
      version: this.config.get<string>('version'),
      environment: this.config.get<string>('nodeEnv'),
      region: process.env.AWS_REGION ?? 'local',
      uptimeSeconds: Math.round((Date.now() - this.bootedAt) / 1000),
      redis: { mode: this.redis.mode, connected: this.redis.isConnected, error: this.redis.error },
      powerAutomate: { configured: Boolean(this.config.get<string | null>('powerAutomateUrl')) },
      git: { commit: process.env.GIT_COMMIT ?? 'dev' },
    };
  }

  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  @ApiOperation({ summary: 'Prometheus scrape endpoint' })
  async metrics(): Promise<string> {
    return registry.metrics();
  }

  @Get('ops/summary')
  @ApiOperation({ summary: 'Prometheus counters parsed for the Ops panel' })
  async summary() {
    const json = (await registry.getMetricsAsJSON()) as unknown as MetricJson[];
    const byName = new Map(json.map((m) => [m.name, m]));
    const total = (name: string) =>
      (byName.get(name)?.values ?? []).reduce((sum, v) => sum + (typeof v.value === 'number' ? v.value : 0), 0);
    const histogram = (name: string) => {
      const values = byName.get(name)?.values ?? [];
      const sum = values.filter((v) => (v as unknown as { metricName?: string }).metricName === `${name}_sum`).reduce((s, v) => s + v.value, 0);
      const count = values.filter((v) => (v as unknown as { metricName?: string }).metricName === `${name}_count`).reduce((s, v) => s + v.value, 0);
      return { avgSeconds: count ? sum / count : 0, count };
    };
    const http = histogram('signalforge_http_request_duration_seconds');
    const cov = histogram('signalforge_coverage_duration_seconds');
    const opt = histogram('signalforge_optimizer_duration_seconds');
    const hits = total('signalforge_cache_hits_total');
    const misses = total('signalforge_cache_misses_total');
    const gauge = (name: string) => byName.get(name)?.values?.[0]?.value ?? 0;
    const mem = process.memoryUsage();
    return {
      generatedAt: new Date().toISOString(),
      uptimeSeconds: Math.round((Date.now() - this.bootedAt) / 1000),
      version: this.config.get<string>('version'),
      redis: { mode: this.redis.mode, up: this.redis.isConnected },
      http: { requests: http.count, avgMs: Math.round(http.avgSeconds * 1000), errors: total('signalforge_http_requests_total') },
      coverage: { runs: total('signalforge_coverage_runs_total'), avgMs: Math.round(cov.avgSeconds * 1000), cells: total('signalforge_coverage_grid_cells_total') },
      optimizer: { runs: total('signalforge_optimizer_runs_total'), avgMs: Math.round(opt.avgSeconds * 1000) },
      cache: {
        hits,
        misses,
        hitRate: hits + misses ? Math.round((hits / (hits + misses)) * 1000) / 10 : 0,
      },
      alerts: {
        delivered: total('signalforge_power_automate_notifications_total'),
        skipped: 0,
      },
      projects: gauge('signalforge_projects_total'),
      memory: { rssMb: Math.round(mem.rss / 1e6), heapMb: Math.round(mem.heapUsed / 1e6) },
      audits: total('signalforge_audits_total'),
    };
  }

  @Get()
  @ApiOperation({ summary: 'Service banner' })
  root() {
    return {
      name: 'SignalForge API',
      docs: '/api/docs',
      endpoints: ['/api/projects', '/api/coverage/field', '/api/coverage/optimize', '/api/coverage/channels', '/api/coverage/audit', '/api/alerts/test', '/api/audits/sweep', '/api/metrics'],
      stack: ['NestJS', 'Redis', 'Prometheus', 'Power Automate', 'AWS', 'Terraform'],
    };
  }
}
