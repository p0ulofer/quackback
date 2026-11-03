import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { EmailVerifiedGuard } from './email-verified.guard';
import { EmailVerificationService } from './email-verification.service';

function contextFor(user?: { id?: string }): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('EmailVerifiedGuard', () => {
  let guard: EmailVerifiedGuard;
  let emailVerification: { assertVerified: jest.Mock };

  beforeEach(() => {
    emailVerification = {
      assertVerified: jest.fn().mockResolvedValue(undefined),
    };
    guard = new EmailVerifiedGuard(
      emailVerification as unknown as EmailVerificationService,
    );
  });

  it('libera quando o usuário autenticado está verificado', async () => {
    await expect(guard.canActivate(contextFor({ id: 'user-1' }))).resolves.toBe(
      true,
    );
    expect(emailVerification.assertVerified).toHaveBeenCalledWith('user-1');
  });

  it('bloqueia sem usuário no request', async () => {
    await expect(
      guard.canActivate(contextFor(undefined)),
    ).rejects.toMatchObject({
      message: 'EMAIL_NOT_VERIFIED',
    });
    expect(emailVerification.assertVerified).not.toHaveBeenCalled();
  });

  it('propaga EMAIL_NOT_VERIFIED do serviço', async () => {
    emailVerification.assertVerified.mockRejectedValue(
      new ForbiddenException('EMAIL_NOT_VERIFIED'),
    );

    await expect(
      guard.canActivate(contextFor({ id: 'user-1' })),
    ).rejects.toMatchObject({
      message: 'EMAIL_NOT_VERIFIED',
      status: 403,
    });
  });
});
