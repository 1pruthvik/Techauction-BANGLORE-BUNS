import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import { Response } from 'express';
import { CacheService } from './cache.service';
import { parseSaveProject, parseWifiModel } from './dto/wifi.dto';
import { MetricsService } from './metrics.service';
import { RateLimit } from './rate-limit.guard';
import { WifiService } from './wifi.service';

const PROJECT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller()
export class WifiController {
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
}
