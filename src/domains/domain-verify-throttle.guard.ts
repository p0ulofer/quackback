import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Request } from 'express';
import { getClientIp } from '../common/http/client-ip';

interface Entry {
  timestamps: number[];
}

/** Limite de tentativas de verificação por usuário (5/min). */
@Injectable()
export class DomainVerifyThrottleGuard implements CanActivate {
  private readonly store = new Map<string, Entry>();
  private readonly limit = 5;
  private readonly windowMs = 60_000;

  canActivate(context: ExecutionContext): boolean {
    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: { id?: string } }>();
    const key = request.user?.id ?? getClientIp(request);
    const now = Date.now();
    const windowStart = now - this.windowMs;

    let entry = this.store.get(key);
    if (!entry) {
      entry = { timestamps: [] };
      this.store.set(key, entry);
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
            'Limite de tentativas de verificação excedido. Tente novamente em instantes.',
          retryAfterSeconds: retryAfter,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    entry.timestamps.push(now);
    return true;
  }
}
