import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import configuration from './config/configuration';
import { RedisModule } from './common/redis.module';
import { HttpMetricsInterceptor } from './common/http-metrics.interceptor';
import { ApiKeyGuard } from './common/api-key.guard';
import { RateLimitGuard } from './common/rate-limit.guard';
import { ProjectsController, ShareController } from './projects/projects.controller';
import { ProjectsService } from './projects/projects.service';
import { CoverageController } from './coverage/coverage.controller';
import { CoverageService } from './coverage/coverage.service';
import { AlertsController } from './alerts/alerts.controller';
import { AlertsService } from './alerts/alerts.service';
import { AuditsController } from './audits/audits.controller';
import { AuditsService } from './audits/audits.service';
import { OpsController } from './ops/ops.controller';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, load: [configuration] }), RedisModule],
  controllers: [
    OpsController,
    ProjectsController,
    ShareController,
    CoverageController,
    AlertsController,
    AuditsController,
  ],
  providers: [
    ProjectsService,
    CoverageService,
    AlertsService,
    AuditsService,
    { provide: APP_INTERCEPTOR, useClass: HttpMetricsInterceptor },
    { provide: APP_GUARD, useClass: ApiKeyGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
})
export class AppModule {}
