import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';
@Injectable()
export class CacheService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CacheService.name);
  private client?: Redis;
  private memory = new Map<string, { value: string; expires: number }>();
  private readonly ttl = 60 * 60 * 24;
  async onModuleInit() {
    const url = process.env.REDIS_URL;
    if (!url) { this.logger.warn('REDIS_URL not set; using in-memory cache for local development'); return; }
    try {
      const candidate = new Redis(url, { lazyConnect: true, connectTimeout: 1200, maxRetriesPerRequest: 1, retryStrategy: () => null });
      await candidate.connect(); this.client = candidate; this.logger.log('Redis cache connected');
    } catch (error) { this.logger.warn('Redis unavailable; continuing with in-memory cache'); }
  }
  async get<T>(key: string): Promise<T | undefined> {
    try { const raw = this.client ? await this.client.get(key) : this.memoryGet(key); return raw ? JSON.parse(raw) as T : undefined; }
    catch { return undefined; }
  }
  async set(key: string, value: unknown): Promise<void> {
    const raw = JSON.stringify(value);
    try { if (this.client) await this.client.set(key, raw, 'EX', this.ttl); else this.memory.set(key, { value: raw, expires: Date.now() + this.ttl * 1000 }); }
    catch { this.memory.set(key, { value: raw, expires: Date.now() + this.ttl * 1000 }); }
  }
  private memoryGet(key: string): string | null { const entry = this.memory.get(key); if (!entry) return null; if (entry.expires < Date.now()) { this.memory.delete(key); return null; } return entry.value; }
  async onModuleDestroy() { if (this.client) await this.client.quit(); }
}
