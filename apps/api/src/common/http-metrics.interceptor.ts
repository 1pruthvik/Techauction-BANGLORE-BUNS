import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { httpDuration, httpRequests } from './metrics';

@Injectable()
export class HttpMetricsInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    const started = process.hrtime.bigint();
    const route = (req.route?.path as string | undefined) ?? req.url ?? 'unknown';
    const record = (status: number) => {
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      const labels = { method: req.method, route, status: String(status) };
      httpRequests.inc(labels);
      httpDuration.observe(labels, seconds);
    };
    return next.handle().pipe(
      tap({
        next: () => record(context.switchToHttp().getResponse().statusCode ?? 200),
        error: (err) => record(err?.status ?? 500),
      }),
    );
  }
}
