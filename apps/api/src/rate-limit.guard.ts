import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

export const RATE_LIMIT_KEY = 'rate_limit';
export interface RateLimitOptions {
  max: number;
  windowMs: number;
}

export const RateLimit = (max: number, windowMs: number) =>
  SetMetadata(RATE_LIMIT_KEY, { max, windowMs } satisfies RateLimitOptions);

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (process.env.DISABLE_RATE_LIMIT === 'true') {
      return true;
    }

    const options =
      this.reflector.getAllAndOverride<RateLimitOptions>(RATE_LIMIT_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? {
        max: Number(process.env.RATE_LIMIT_MAX ?? 120),
        windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS ?? 60_000),
      };

    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const ip = req?.ip || req?.socket?.remoteAddress || 'unknown';
    const routeKey = `${ip}:${req?.method ?? 'GET'}:${req?.route?.path ?? req?.url ?? ''}`;

    const now = Date.now();
    const windowStart = now - options.windowMs;
    const recent = (this.hits.get(routeKey) ?? []).filter((ts) => ts > windowStart);

    if (recent.length >= options.max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((recent[0] + options.windowMs - now) / 1000));
      res?.setHeader?.('Retry-After', String(retryAfterSeconds));
      throw new HttpException(
        { statusCode: HttpStatus.TOO_MANY_REQUESTS, message: 'Too many requests, please try again shortly.' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    recent.push(now);
    this.hits.set(routeKey, recent);

    if (this.hits.size > 5000) {
      for (const [key, timestamps] of this.hits.entries()) {
        if (!timestamps.some((ts) => ts > windowStart)) {
          this.hits.delete(key);
        }
      }
    }

    return true;
  }
}
