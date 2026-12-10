import { CanActivate, ExecutionContext, Injectable, Logger, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from './redis.service';
import { HttpException, HttpStatus } from '@nestjs/common';

/** Fixed-window rate limit, backed by Redis when available. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly logger = new Logger(RateLimitGuard.name);

  constructor(
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    if (req.path === '/api/health' || req.path === '/api/metrics') return true;
    const limit = this.config.get<number>('rateLimitPerMinute') ?? 240;
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || 'unknown';
    const bucket = Math.floor(Date.now() / 60000);
    const key = `sf:rl:${ip}:${bucket}`;
    try {
      const count = await this.redis.incr(key, 65);
      if (count > limit) {
        throw new HttpException({ statusCode: 429, message: 'Too many requests — slow down a little.' }, HttpStatus.TOO_MANY_REQUESTS);
      }
    } catch (err) {
      if (err instanceof HttpException) throw err;
      this.logger.warn(`Rate limiter unavailable: ${(err as Error).message}`);
    }
    return true;
  }
}
