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

abstract class SlidingWindowGuard implements CanActivate {
  protected abstract readonly minuteLimit: number;
  protected abstract readonly hourLimit: number;
  protected abstract readonly message: string;

  private readonly store = new Map<string, Entry>();
  private readonly minuteMs = 60_000;
  private readonly hourMs = 3_600_000;

  protected abstract key(request: Request): string;

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const key = this.key(request);
    const now = Date.now();

    let entry = this.store.get(key);
    if (!entry) {
      entry = { timestamps: [] };
      this.store.set(key, entry);
    }

    entry.timestamps = entry.timestamps.filter(
      (timestamp) => timestamp > now - this.hourMs,
    );

    const lastMinute = entry.timestamps.filter(
      (timestamp) => timestamp > now - this.minuteMs,
    );
    if (lastMinute.length >= this.minuteLimit) {
      throw this.tooMany(lastMinute[0] + this.minuteMs - now);
    }
    if (entry.timestamps.length >= this.hourLimit) {
      throw this.tooMany(entry.timestamps[0] + this.hourMs - now);
    }

    entry.timestamps.push(now);
    return true;
  }

  private tooMany(remainingMs: number): HttpException {
    return new HttpException(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message: this.message,
        retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)),
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

@Injectable()
export class VerifyEmailThrottleGuard extends SlidingWindowGuard {
  protected readonly minuteLimit = 10;
  protected readonly hourLimit = 30;
  protected readonly message =
    'Muitas tentativas de verificação. Aguarde antes de tentar novamente.';

  protected key(request: Request): string {
    return `verify:${getClientIp(request)}`;
  }
}

@Injectable()
export class ResendVerificationThrottleGuard extends SlidingWindowGuard {
  protected readonly minuteLimit = 5;
  protected readonly hourLimit = 10;
  protected readonly message =
    'Muitas solicitações de reenvio. Aguarde antes de tentar novamente.';

  protected key(request: Request): string {
    return `resend:${getClientIp(request)}`;
  }
}
