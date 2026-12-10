import 'reflect-metadata';
import express = require('express');
import type { Request, Response } from 'express';
import { NestFactory } from '@nestjs/core';
import { ExpressAdapter } from '@nestjs/platform-express';
import { AppModule } from '../apps/api/src/app.module';

const server = express();
let bootstrap: Promise<void> | undefined;

async function initializeNest(): Promise<void> {
  const app = await NestFactory.create(AppModule, new ExpressAdapter(server), {
    logger: ['error', 'warn', 'log']
  });
  app.setGlobalPrefix('api');
  app.enableCors({ origin: true, credentials: false });
  app.getHttpAdapter().getInstance().set('trust proxy', 1);
  await app.init();
}

export default async function handler(req: Request, res: Response): Promise<void> {
  bootstrap ??= initializeNest().catch(error => {
    bootstrap = undefined;
    throw error;
  });
  await bootstrap;
  server(req, res);
}
