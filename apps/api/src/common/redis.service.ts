import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

interface Entry {
  value: string;
  expiresAt: number;
}

/**
 * Thin Redis client with an in-process fallback so the API (and the whole demo)
 * runs with or without a Redis instance. Every method used by the app is covered.
 */
@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client: Redis | null = null;
  private readonly memory = new Map<string, Entry>();
  private connected = false;
  private lastError: string | null = null;

  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    const url = this.config.get<string | null>('redisUrl');
    if (!url) {
      this.logger.warn('REDIS_URL is not set — using the in-memory cache (dev mode).');
      return;
    }
    this.client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
      enableOfflineQueue: false,
      connectTimeout: 2500,
      retryStrategy: (times) => Math.min(times * 400, 5000),
    });
    this.client.on('error', (err) => {
      this.lastError = err.message;
      if (this.connected) this.logger.warn(`Redis error: ${err.message}`);
    });
    this.client.on('ready', () => {
      this.connected = true;
      this.lastError = null;
      this.logger.log('Redis connected');
    });
    this.client.on('close', () => {
      this.connected = false;
    });
    try {
      await this.client.connect();
    } catch (err) {
      this.connected = false;
      this.lastError = (err as Error).message;
      this.logger.warn(`Redis unavailable (${(err as Error).message}); falling back to memory.`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) await this.client.quit().catch(() => undefined);
  }

  get isConnected(): boolean {
    return this.connected;
  }

  get error(): string | null {
    return this.lastError;
  }

  get mode(): 'redis' | 'memory' {
    return this.connected ? 'redis' : 'memory';
  }

  async ping(): Promise<boolean> {
    if (!this.client || !this.connected) return false;
    try {
      return (await this.client.ping()) === 'PONG';
    } catch {
      return false;
    }
  }

  async get(key: string): Promise<string | null> {
    if (this.client && this.connected) {
      try {
        return await this.client.get(key);
      } catch {
        /* fall through to memory */
      }
    }
    const hit = this.memory.get(key);
    if (!hit) return null;
    if (hit.expiresAt && hit.expiresAt < Date.now()) {
      this.memory.delete(key);
      return null;
    }
    return hit.value;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (this.client && this.connected) {
      try {
        if (ttlSeconds) await this.client.set(key, value, 'EX', ttlSeconds);
        else await this.client.set(key, value);
        return;
      } catch {
        /* fall through */
      }
    }
    this.memory.set(key, { value, expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : 0 });
  }

  async setJson<T>(key: string, value: T, ttlSeconds?: number): Promise<void> {
    await this.set(key, JSON.stringify(value), ttlSeconds);
  }

  async getJson<T>(key: string): Promise<T | null> {
    const raw = await this.get(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async del(...keys: string[]): Promise<void> {
    if (!keys.length) return;
    if (this.client && this.connected) {
      try {
        await this.client.del(...keys);
      } catch {
        /* ignore */
      }
    }
    for (const k of keys) this.memory.delete(k);
  }

  async sadd(key: string, ...members: string[]): Promise<void> {
    if (this.client && this.connected) {
      try {
        await this.client.sadd(key, ...members);
        return;
      } catch {
        /* fall through */
      }
    }
    const set = new Set<string>(JSON.parse(this.memory.get(key)?.value ?? '[]') as string[]);
    for (const m of members) set.add(m);
    this.memory.set(key, { value: JSON.stringify([...set]), expiresAt: 0 });
  }

  async srem(key: string, ...members: string[]): Promise<void> {
    if (this.client && this.connected) {
      try {
        await this.client.srem(key, ...members);
        return;
      } catch {
        /* ignore */
      }
    }
    const set = new Set<string>(JSON.parse(this.memory.get(key)?.value ?? '[]') as string[]);
    for (const m of members) set.delete(m);
    this.memory.set(key, { value: JSON.stringify([...set]), expiresAt: 0 });
  }

  async smembers(key: string): Promise<string[]> {
    if (this.client && this.connected) {
      try {
        return await this.client.smembers(key);
      } catch {
        /* ignore */
      }
    }
    return JSON.parse(this.memory.get(key)?.value ?? '[]') as string[];
  }

  async incr(key: string, ttlSeconds = 60): Promise<number> {
    if (this.client && this.connected) {
      try {
        const value = await this.client.incr(key);
        if (value === 1) await this.client.expire(key, ttlSeconds);
        return value;
      } catch {
        /* ignore */
      }
    }
    const current = Number(this.memory.get(key)?.value ?? '0') + 1;
    const existing = this.memory.get(key);
    this.memory.set(key, { value: String(current), expiresAt: existing?.expiresAt || Date.now() + ttlSeconds * 1000 });
    return current;
  }

  /** Small TTL sweep so the memory fallback does not grow unbounded. */
  sweep(): number {
    const now = Date.now();
    let removed = 0;
    for (const [key, entry] of this.memory) {
      if (entry.expiresAt && entry.expiresAt < now) {
        this.memory.delete(key);
        removed++;
      }
    }
    return removed;
  }
}
