import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { json } from 'express';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn', 'log'] });
  app.setGlobalPrefix('api');

  const corsOrigin = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean)
    : true;
  app.enableCors({ origin: corsOrigin, credentials: false });

  app.use(json({ limit: '100kb' }));
  app.getHttpAdapter().getInstance().set('trust proxy', 1);

  await app.listen(Number(process.env.PORT ?? 3000), '0.0.0.0');
  console.log(`WiFi API listening on ${process.env.PORT ?? 3000}`);
}

bootstrap();
