import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';

interface ThrottleEntry {
  timestamps: number[];
}

@Injectable()
export class ThrottleGuard implements CanActivate {
  private readonly store = new Map<string, ThrottleEntry>();
  private readonly limit: number;
  private readonly windowMs: number;

  constructor(private readonly configService: ConfigService) {
    this.limit = parseInt(
      configService.get<string>('SCAN_RATE_LIMIT_PER_MINUTE') || '5',
      10,
    );
    this.windowMs = 60_000;
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const ip = this.getClientIp(request);

    const now = Date.now();
    const windowStart = now - this.windowMs;

    let entry = this.store.get(ip);
    if (!entry) {
      entry = { timestamps: [] };
      this.store.set(ip, entry);
    }

    entry.timestamps = entry.timestamps.filter((t) => t > windowStart);

    if (entry.timestamps.length >= this.limit) {
      const retryAfter = Math.ceil(
        (entry.timestamps[0] + this.windowMs - now) / 1000,
      );
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message:
            'Limite de scans excedido. Tente novamente em alguns instantes.',
          retryAfterSeconds: retryAfter,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    entry.timestamps.push(now);
    return true;
  }

  private getClientIp(request: Request): string {
    const forwarded = request.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length > 0) {
      return forwarded.split(',')[0].trim();
    }
    return request.ip || 'unknown';
  }
}
