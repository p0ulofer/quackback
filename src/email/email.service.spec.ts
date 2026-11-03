import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BREVO_ENDPOINT,
  EmailDeliveryError,
  EmailService,
} from './email.service';

function makeConfig(values: Record<string, string | undefined>): ConfigService {
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}

function makeService(overrides: Record<string, string | undefined> = {}) {
  return new EmailService(
    makeConfig({
      BREVO_API_KEY: 'xkeysib-segredo',
      EMAIL_FROM_ADDRESS: 'no-reply@quacksec.test',
      EMAIL_FROM_NAME: 'QuackSec',
      ...overrides,
    }),
  );
}

function response(status: number, body = ''): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: `HTTP ${status}`,
    text: jest.fn(async () => body),
  } as unknown as Response;
}

describe('EmailService (Brevo)', () => {
  const originalFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  describe('configuração', () => {
    it.each(['BREVO_API_KEY', 'EMAIL_FROM_ADDRESS', 'EMAIL_FROM_NAME'])(
      'falha na inicialização quando %s está ausente',
      (key) => {
        expect(() => makeService({ [key]: '' })).toThrow(key);
      },
    );

    it('rejeita remetente sem formato de e-mail', () => {
      expect(() => makeService({ EMAIL_FROM_ADDRESS: 'sem-arroba' })).toThrow(
        'EMAIL_FROM_ADDRESS',
      );
    });
  });

  it('envia o payload e o header api-key corretos para o Brevo', async () => {
    fetchMock.mockResolvedValue(response(201, '{"messageId":"ok"}'));

    await makeService().sendVerificationCode('ana@example.com', '123456', {
      name: 'Ana',
      locale: 'pt-BR',
      expiresInMinutes: 10,
      link: 'https://app.quacksec.test/pt-BR/verify-email?token=abc',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(BREVO_ENDPOINT);
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      'api-key': 'xkeysib-segredo',
      'Content-Type': 'application/json',
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);

    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      sender: { name: 'QuackSec', email: 'no-reply@quacksec.test' },
      to: [{ email: 'ana@example.com' }],
    });
    expect(body.subject).toContain('123456');
    expect(body.htmlContent).toContain('123456');
    expect(body.textContent).toContain('123456');
    expect(body.htmlContent).toContain('https://app.quacksec.test');
  });

  it('não loga a API key nem o código em respostas de erro', async () => {
    const log = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    fetchMock.mockResolvedValue(
      response(
        401,
        '{"message":"invalid key xkeysib-segredo for code 123456"}',
      ),
    );

    const error = await makeService()
      .sendVerificationCode('ana@example.com', '123456')
      .catch((err: Error) => err);

    expect(error).toBeInstanceOf(EmailDeliveryError);
    expect((error as EmailDeliveryError).retryable).toBe(false);
    expect((error as EmailDeliveryError).status).toBe(401);
    expect((error as Error).message).not.toContain('xkeysib-segredo');
    expect((error as Error).message).not.toContain('123456');

    const logged = log.mock.calls.flat().join(' ');
    expect(logged).toContain('401');
    expect(logged).not.toContain('xkeysib-segredo');
    expect(logged).not.toContain('123456');
  });

  it.each([408, 425, 429, 500, 502, 503])(
    'classifica %i como transitório (503)',
    async (status) => {
      fetchMock.mockResolvedValue(response(status, '{"message":"tente"}'));
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      await expect(
        makeService().sendVerificationCode('ana@example.com', '123456'),
      ).rejects.toMatchObject({ status, retryable: true });
    },
  );

  it.each([400, 401, 403, 404, 422])(
    'classifica %i como permanente (502)',
    async (status) => {
      fetchMock.mockResolvedValue(response(status, '{"message":"inválido"}'));
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      await expect(
        makeService().sendVerificationCode('ana@example.com', '123456'),
      ).rejects.toMatchObject({ status, retryable: false });
    },
  );

  it('classifica falha de rede como transitória sem expor a chave', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    const error = await makeService()
      .sendVerificationCode('ana@example.com', '123456')
      .catch((err: Error) => err);

    expect(error).toBeInstanceOf(EmailDeliveryError);
    expect((error as EmailDeliveryError).retryable).toBe(true);
    expect((error as Error).message).not.toContain('xkeysib-segredo');
    expect((error as Error).message).not.toContain('123456');
  });

  it('classifica timeout do AbortSignal como transitório', async () => {
    fetchMock.mockRejectedValue(
      Object.assign(new Error('The operation was aborted due to timeout'), {
        name: 'TimeoutError',
      }),
    );
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await expect(
      makeService().sendVerificationCode('ana@example.com', '123456'),
    ).rejects.toMatchObject({
      name: 'EmailDeliveryError',
      retryable: true,
    });
  });
});
