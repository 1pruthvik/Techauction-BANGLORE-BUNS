import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { CacheService } from './cache.service';
import { MetricsInterceptor } from './metrics.interceptor';
import { MetricsService } from './metrics.service';
import { RateLimitGuard } from './rate-limit.guard';
import { WifiController } from './wifi.controller';
import { WifiService } from './wifi.service';

@Module({
  controllers: [WifiController],
  providers: [
    WifiService,
    CacheService,
    MetricsService,
    { provide: APP_INTERCEPTOR, useClass: MetricsInterceptor },
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
})
export class AppModule {}
