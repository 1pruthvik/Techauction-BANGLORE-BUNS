import { Injectable } from '@nestjs/common';
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';
@Injectable()
export class MetricsService {
  readonly registry = new Registry();
  readonly requests = new Counter({ name: 'wifi_api_requests_total', help: 'API requests handled', labelNames: ['method', 'route', 'status'] as const, registers: [this.registry] });
  readonly simulations = new Counter({ name: 'wifi_simulations_total', help: 'Wi-Fi simulation calculations', registers: [this.registry] });
  readonly recommendations = new Counter({ name: 'wifi_recommendations_total', help: 'Best router placements generated', registers: [this.registry] });
  readonly duration = new Histogram({ name: 'wifi_recommendation_duration_seconds', help: 'Time spent searching router positions', buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1], registers: [this.registry] });
  readonly redisUp = new Gauge({ name: 'wifi_redis_configured', help: 'One when REDIS_URL is configured', registers: [this.registry] });
  constructor() { collectDefaultMetrics({ register: this.registry }); this.redisUp.set(process.env.REDIS_URL ? 1 : 0); }
  async metrics(): Promise<string> { return this.registry.metrics(); }
}
