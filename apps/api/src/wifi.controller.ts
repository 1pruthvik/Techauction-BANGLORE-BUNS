import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import { Response } from 'express';
import { CacheService } from './cache.service';
import { parseCoverageAlert, parseSaveProject, parseWifiModel } from './dto/wifi.dto';
import { MetricsService } from './metrics.service';
import { RateLimit } from './rate-limit.guard';
import { WifiService } from './wifi.service';

const PROJECT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller()
export class WifiController {
  private readonly alertCooldowns = new Map<string, number>();

  constructor(
    private wifi: WifiService,
    private cache: CacheService,
    private metricsService: MetricsService,
  ) {}

  @Get('health')
  health() {
    return {
      status: 'ok',
      service: 'wifi-home-api',
      timestamp: new Date().toISOString(),
      cache: process.env.REDIS_URL ? 'redis-or-memory-fallback' : 'memory',
      redisConfigured: Boolean(process.env.REDIS_URL),
    };
  }

  @Post('simulate')
  simulate(@Body() body: unknown) {
    const model = parseWifiModel(body);
    return this.wifi.simulate(model);
  }

  @Post('recommend')
  @RateLimit(30, 60_000)
  recommend(@Body() body: unknown) {
    const model = parseWifiModel(body);
    return this.wifi.recommend(model);
  }

  @Post('projects')
  saveProject(@Body() body: unknown) {
    const project = parseSaveProject(body);
    return this.wifi.saveProject(project);
  }

  @Get('projects/:id')
  async getProject(@Param('id') id: string) {
    if (!PROJECT_ID_PATTERN.test(id)) {
      throw new BadRequestException('Invalid project id format');
    }
    const project = await this.wifi.getProject(id);
    if (!project) {
      throw new NotFoundException('Project not found or expired');
    }
    return project;
  }

  @Get('metrics')
  async prometheusMetrics(@Res() response: Response) {
    response.setHeader('Content-Type', this.metricsService.registry.contentType);
    response.send(await this.metricsService.metrics());
  }

  @Post('alerts/coverage')
  @HttpCode(202)
  @RateLimit(10, 60_000)
  async coverageAlert(@Body() body: unknown) {
    const payload = parseCoverageAlert(body);
    const threshold = Number(process.env.COVERAGE_ALERT_THRESHOLD ?? 60);
    const lowRooms = payload.rooms.filter((r) => Number(r.dbm) < -67);
    const alert = {
      timestamp: new Date().toISOString(),
      layoutId: payload.layoutId,
      coverage: payload.coverage,
      threshold,
      lowRooms,
      event: 'wifi.coverage.low',
    };

    if (alert.coverage >= threshold && !lowRooms.length) {
      return { accepted: true, triggered: false, message: 'Coverage is healthy' };
    }

    const cooldownMs = Number(process.env.ALERT_COOLDOWN_MS ?? 300_000);
    const lastSent = this.alertCooldowns.get(payload.layoutId) ?? 0;
    if (cooldownMs > 0 && Date.now() - lastSent < cooldownMs) {
      return {
        accepted: true,
        triggered: false,
        deduplicated: true,
        message: 'Alert cooldown active for this layout',
      };
    }

    this.alertCooldowns.set(payload.layoutId, Date.now());
    const url = process.env.POWER_AUTOMATE_WEBHOOK_URL;
    if (url) {
      try {
        await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(alert),
          signal: AbortSignal.timeout(5000),
        });
        return { accepted: true, triggered: true, delivered: true };
      } catch {
        return { accepted: true, triggered: true, delivered: false, alert };
      }
    }

    return {
      accepted: true,
      triggered: true,
      delivered: false,
      message: 'Set POWER_AUTOMATE_WEBHOOK_URL to deliver this event',
      alert,
    };
  }
}
