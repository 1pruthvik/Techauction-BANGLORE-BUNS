import { CanActivate, ExecutionContext, Injectable, UnauthorizedException, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';

/** Optional shared-secret guard: enabled only when API_KEY is set (production). */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = this.config.get<string | null>('apiKey');
    if (!expected) return true;
    const req = context.switchToHttp().getRequest<Request>();
    const path = req.path ?? '';
    if (path === '/api/health' || path === '/api/metrics' || path.startsWith('/api/share/') || path === '/api/status') return true;
    const provided = (req.headers['x-api-key'] as string | undefined) ?? (req.headers.authorization?.replace(/^Bearer\s+/i, '') as string | undefined);
    if (provided !== expected) throw new UnauthorizedException('Missing or invalid API key');
    return true;
  }
}
