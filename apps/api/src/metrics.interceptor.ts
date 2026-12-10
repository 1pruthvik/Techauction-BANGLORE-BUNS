import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Request } from 'express';
import { Observable, finalize } from 'rxjs';
import { MetricsService } from './metrics.service';
@Injectable()
export class MetricsInterceptor implements NestInterceptor {
  constructor(private readonly metrics: MetricsService) {}
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>(); const response = context.switchToHttp().getResponse();
    return next.handle().pipe(finalize(() => this.metrics.requests.inc({ method: request.method, route: request.route?.path ?? request.path, status: response.statusCode })));
  }
}
