import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { finalize } from 'rxjs/operators';
import { MetricsService } from './metrics.service';

@Injectable()
export class MetricsInterceptor implements NestInterceptor {
  constructor(private readonly metrics: MetricsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<{
      method?: string;
      route?: { path?: string };
      originalUrl?: string;
    }>();
    const response = http.getResponse<{ statusCode?: number }>();
    const startedAt = process.hrtime.bigint();

    return next.handle().pipe(
      finalize(() => {
        const elapsed =
          Number(process.hrtime.bigint() - startedAt) / 1_000_000_000;
        const route =
          request.route?.path ??
          (request.originalUrl ?? 'unknown').split('?')[0] ??
          'unknown';
        this.metrics.observe(
          request.method ?? 'UNKNOWN',
          String(route),
          response.statusCode ?? 0,
          elapsed,
        );
      }),
    );
  }
}
