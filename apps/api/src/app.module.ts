import { Module } from '@nestjs/common';
import { WifiController } from './wifi.controller';
import { WifiService } from './wifi.service';
import { CacheService } from './cache.service';
import { MetricsService } from './metrics.service';
import { MetricsInterceptor } from './metrics.interceptor';
import { APP_INTERCEPTOR } from '@nestjs/core';
@Module({ controllers: [WifiController], providers: [WifiService, CacheService, MetricsService, { provide: APP_INTERCEPTOR, useClass: MetricsInterceptor }] })
export class AppModule {}
