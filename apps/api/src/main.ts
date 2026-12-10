import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn', 'log'] });
  app.setGlobalPrefix('api');
  app.enableCors({ origin: true, credentials: false });
  app.getHttpAdapter().getInstance().set('trust proxy', 1);
  await app.listen(Number(process.env.PORT ?? 3000), '0.0.0.0');
  console.log(`WiFi API listening on ${process.env.PORT ?? 3000}`);
}
bootstrap();
