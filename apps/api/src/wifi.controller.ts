import { Body, Controller, Get, HttpCode, Param, Post, Res } from '@nestjs/common';
import { Response } from 'express';
import { CacheService } from './cache.service';
import { MetricsService } from './metrics.service';
import { WifiService } from './wifi.service';
@Controller()
export class WifiController {
  constructor(private wifi: WifiService, private cache: CacheService, private metricsService: MetricsService) {}
  @Get('health') health() { return { status: 'ok', service: 'wifi-home-api', timestamp: new Date().toISOString(), cache: process.env.REDIS_URL ? 'redis-or-memory-fallback' : 'memory' }; }
  @Post('simulate') simulate(@Body() model: any) { return this.wifi.simulate(model); }
  @Post('recommend') recommend(@Body() model: any) { return this.wifi.recommend(model); }
  @Post('projects') saveProject(@Body() project: any) { return this.wifi.saveProject(project); }
  @Get('projects/:id') async getProject(@Param('id') id: string) { return await this.wifi.getProject(id) ?? { error: 'Project not found or expired' }; }
  @Get('metrics') async prometheusMetrics(@Res() response: Response) { response.setHeader('Content-Type', this.metricsService.registry.contentType); response.send(await this.metricsService.metrics()); }
  @Post('alerts/coverage') @HttpCode(202) async coverageAlert(@Body() body: any) {
    const threshold = Number(process.env.COVERAGE_ALERT_THRESHOLD ?? 60); const lowRooms = (body.rooms ?? []).filter((r: any) => Number(r.dbm) < -67);
    const alert = { timestamp: new Date().toISOString(), layoutId: body.layoutId ?? 'unknown', coverage: Number(body.coverage ?? 0), threshold, lowRooms, event: 'wifi.coverage.low' };
    if (alert.coverage >= threshold && !lowRooms.length) return { accepted: true, triggered: false, message: 'Coverage is healthy' };
    const url = process.env.POWER_AUTOMATE_WEBHOOK_URL;
    if (url) { try { await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(alert), signal: AbortSignal.timeout(5000) }); return { accepted: true, triggered: true, delivered: true }; } catch { return { accepted: true, triggered: true, delivered: false, alert }; } }
    return { accepted: true, triggered: true, delivered: false, message: 'Set POWER_AUTOMATE_WEBHOOK_URL to deliver this event', alert };
  }
}
