import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

export const registry = new Registry();
collectDefaultMetrics({ register: registry, prefix: 'signalforge_' });

export const httpRequests = new Counter({
  name: 'signalforge_http_requests_total',
  help: 'HTTP requests by route, method and status',
  labelNames: ['method', 'route', 'status'],
  registers: [registry],
});

export const httpDuration = new Histogram({
  name: 'signalforge_http_request_duration_seconds',
  help: 'HTTP request latency',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

export const coverageRuns = new Counter({
  name: 'signalforge_coverage_runs_total',
  help: 'Coverage rasters computed, by band and cache result',
  labelNames: ['band', 'cache'],
  registers: [registry],
});

export const coverageDuration = new Histogram({
  name: 'signalforge_coverage_duration_seconds',
  help: 'Time spent building a coverage raster',
  labelNames: ['band'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.2, 0.4, 0.8, 1.5, 3, 8],
  registers: [registry],
});

export const gridCells = new Counter({
  name: 'signalforge_coverage_grid_cells_total',
  help: 'Raster cells evaluated',
  registers: [registry],
});

export const optimizerRuns = new Counter({
  name: 'signalforge_optimizer_runs_total',
  help: 'Placement optimizer runs by mode',
  labelNames: ['mode'],
  registers: [registry],
});

export const optimizerDuration = new Histogram({
  name: 'signalforge_optimizer_duration_seconds',
  help: 'Placement optimizer duration',
  labelNames: ['mode'],
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 4, 8, 15],
  registers: [registry],
});

export const cacheHits = new Counter({
  name: 'signalforge_cache_hits_total',
  help: 'Redis cache hits',
  labelNames: ['kind'],
  registers: [registry],
});

export const cacheMisses = new Counter({
  name: 'signalforge_cache_misses_total',
  help: 'Redis cache misses',
  labelNames: ['kind'],
  registers: [registry],
});

export const notifications = new Counter({
  name: 'signalforge_power_automate_notifications_total',
  help: 'Power Automate webhook deliveries',
  labelNames: ['status'],
  registers: [registry],
});

export const storedProjects = new Gauge({
  name: 'signalforge_projects_total',
  help: 'Projects stored in Redis',
  registers: [registry],
});

export const redisUp = new Gauge({
  name: 'signalforge_redis_up',
  help: '1 when the Redis connection is ready',
  registers: [registry],
});

export const auditsRun = new Counter({
  name: 'signalforge_audits_total',
  help: 'Coverage audits, by result',
  labelNames: ['result'],
  registers: [registry],
});

export const engineInfo = new Gauge({
  name: 'signalforge_engine_info',
  help: 'Engine version metadata',
  labelNames: ['version'],
  registers: [registry],
});
engineInfo.set({ version: '1.0.0' }, 1);
