import { AuthGuard } from '@nestjs/passport';
import { ExecutionContext, Injectable } from '@nestjs/common';

/**
 * Permite requisições anônimas, mas popula `req.user` quando há um bearer
 * token válido. Usado no reenvio de verificação antes do login.
 */
@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard('jwt') {
  handleRequest<TUser = unknown>(
    err: unknown,
    user: TUser | false,
    _info: unknown,
    _context: ExecutionContext,
  ): TUser | null {
    if (err || !user) return null;
    return user;
  }
}
