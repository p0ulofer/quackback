import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Request } from 'express';
import {
  EMAIL_NOT_VERIFIED,
  EmailVerificationService,
} from './email-verification.service';

@Injectable()
export class EmailVerifiedGuard implements CanActivate {
  constructor(private readonly emailVerification: EmailVerificationService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: { id?: string } }>();
    const userId = request.user?.id;

    if (!userId) {
      throw new ForbiddenException(EMAIL_NOT_VERIFIED);
    }

    await this.emailVerification.assertVerified(userId);
    return true;
  }
}
