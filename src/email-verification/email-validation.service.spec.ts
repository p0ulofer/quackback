import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as dns from 'dns';
import { EmailValidationService } from './email-validation.service';

describe('EmailValidationService', () => {
  let configValues: Record<string, string | undefined>;
  let service: EmailValidationService;

  beforeEach(() => {
    configValues = {};
    const config = {
      get: jest.fn((key: string) => configValues[key]),
    };
    service = new EmailValidationService(config as unknown as ConfigService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('normaliza com trim e minúsculas', () => {
    expect(service.normalize('  Ana@Example.COM ')).toBe('ana@example.com');
  });

  describe('isDisposable', () => {
    it('detecta domínio descartável e subdomínios', () => {
      expect(service.isDisposable('alguem@mailinator.com')).toBe(true);
      expect(service.isDisposable('ALGUEM@MAILINATOR.COM')).toBe(true);
      expect(service.isDisposable('alguem@inbox.mailinator.com')).toBe(true);
    });

    it('não marca domínios comuns', () => {
      expect(service.isDisposable('ana@example.com')).toBe(false);
    });

    it('é falso para e-mail sem domínio', () => {
      expect(service.isDisposable('sem-arroba')).toBe(false);
    });
  });

  describe('assertDeliverable', () => {
    it('rejeita e-mail sem domínio válido', async () => {
      await expect(
        service.assertDeliverable('sem-arroba'),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.assertDeliverable('ana@localhost'),
      ).rejects.toMatchObject({
        message: expect.stringContaining('Domínio de e-mail inválido'),
      });
    });

    it('rejeita domínio descartável antes de consultar MX', async () => {
      const resolveMx = jest.spyOn(dns.promises, 'resolveMx');

      await expect(
        service.assertDeliverable('alguem@mailinator.com'),
      ).rejects.toMatchObject({
        message: expect.stringContaining('descartáveis'),
      });
      expect(resolveMx).not.toHaveBeenCalled();
    });

    it('aceita domínio com registros MX e devolve normalizado', async () => {
      jest
        .spyOn(dns.promises, 'resolveMx')
        .mockResolvedValue([{ exchange: 'mx.example.com', priority: 10 }]);

      await expect(
        service.assertDeliverable('  Ana@Example.COM '),
      ).resolves.toBe('ana@example.com');
    });

    it('rejeita domínio sem registros MX', async () => {
      jest.spyOn(dns.promises, 'resolveMx').mockResolvedValue([]);

      await expect(
        service.assertDeliverable('ana@example.com'),
      ).rejects.toMatchObject({
        message: expect.stringContaining('sem registro MX'),
      });
    });

    it.each(['ENODATA', 'ENOTFOUND', 'ESERVFAIL'])(
      'rejeita quando o DNS responde %s',
      async (code) => {
        jest
          .spyOn(dns.promises, 'resolveMx')
          .mockRejectedValue(Object.assign(new Error('dns failure'), { code }));

        await expect(
          service.assertDeliverable('ana@example.com'),
        ).rejects.toBeInstanceOf(BadRequestException);
      },
    );

    it('rejeita e não vaza detalhes em falha inesperada de DNS', async () => {
      jest
        .spyOn(dns.promises, 'resolveMx')
        .mockRejectedValue(
          Object.assign(new Error('timeout interno'), { code: 'ETIMEOUT' }),
        );

      await expect(
        service.assertDeliverable('ana@example.com'),
      ).rejects.toMatchObject({
        message: expect.not.stringContaining('timeout interno'),
      });
    });

    it('pula a consulta MX quando EMAIL_VERIFICATION_MX_CHECK=false', async () => {
      configValues.EMAIL_VERIFICATION_MX_CHECK = 'false';
      const resolveMx = jest.spyOn(dns.promises, 'resolveMx');

      await expect(service.assertDeliverable('Ana@Example.com')).resolves.toBe(
        'ana@example.com',
      );
      expect(resolveMx).not.toHaveBeenCalled();
    });
  });
});
