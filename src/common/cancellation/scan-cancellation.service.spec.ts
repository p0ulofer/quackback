import { spawn, ChildProcess } from 'child_process';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import {
  ScanCancellationService,
  ScanCancelledError,
} from './scan-cancellation.service';

/**
 * Testes reais de morte de processos filhos (ffuf/httpx/nuclei são spawns
 * equivalentes a estes): SIGTERM imediato e SIGKILL após a gracia quando o
 * processo ignora SIGTERM. Nenhum processo pode sobrar.
 */
describe('ScanCancellationService', () => {
  let service: ScanCancellationService;
  const children: ChildProcess[] = [];

  const configWith = (values: Record<string, string>) => ({
    get: (key: string) => values[key],
  });

  const spawnDetached = (command: string, args: string[]): ChildProcess => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    children.push(child);
    return child;
  };

  const waitForExit = async (
    child: ChildProcess,
    timeoutMs = 4000,
  ): Promise<void> => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      child.once('close', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  };

  afterEach(() => {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) {
        try {
          if (child.pid) process.kill(-child.pid, 'SIGKILL');
        } catch {
          // já morto
        }
      }
    }
    children.length = 0;
  });

  it('aborta o AbortController do scan', () => {
    service = new ScanCancellationService(configWith({}) as any);
    const controller = service.register('scan-1');

    expect(service.isCancelled('scan-1')).toBe(false);
    expect(controller.signal.aborted).toBe(false);

    service.cancel('scan-1');

    expect(controller.signal.aborted).toBe(true);
    expect(service.isCancelled('scan-1')).toBe(true);
    expect(() => service.throwIfCancelled('scan-1')).toThrow(
      ScanCancelledError,
    );
  });

  it('throwIfCancelled não lança quando o scan não foi cancelado', () => {
    service = new ScanCancellationService(configWith({}) as any);
    service.register('scan-1');
    expect(() => service.throwIfCancelled('scan-1')).not.toThrow();
    expect(() => service.throwIfCancelled(undefined)).not.toThrow();
  });

  it('mata processo filho com SIGTERM no cancelamento', async () => {
    service = new ScanCancellationService(configWith({}) as any);
    service.register('scan-1');

    const child = spawnDetached('sleep', ['300']);
    service.trackProcess('scan-1', child);

    service.cancel('scan-1');
    await waitForExit(child);

    expect(child.signalCode).toBe('SIGTERM');
  });

  it('escala para SIGKILL quando o processo ignora SIGTERM', async () => {
    service = new ScanCancellationService(
      configWith({ CANCEL_KILL_GRACE_MS: '200' }) as any,
    );
    service.register('scan-1');

    // trap "" + exec: o sleep herda SIGTERM ignorado (disposição preservada
    // no exec) e só morre com SIGKILL.
    const child = spawnDetached('sh', ['-c', 'trap "" TERM; exec sleep 300']);
    service.trackProcess('scan-1', child);
    // dá tempo do sh instalar o trap antes do SIGTERM (evita corrida do spawn)
    await new Promise((r) => setTimeout(r, 200));

    service.cancel('scan-1');

    await new Promise((r) => setTimeout(r, 120));
    expect(child.exitCode).toBeNull();
    expect(child.signalCode).toBeNull(); // ainda vivo após ignorar SIGTERM

    await waitForExit(child, 3000);
    expect(child.signalCode).toBe('SIGKILL');
  });

  it(' mata processo registrado DEPOIS do cancelamento (corrida check x track)', async () => {
    service = new ScanCancellationService(
      configWith({ CANCEL_KILL_GRACE_MS: '200' }) as any,
    );
    service.register('scan-1');
    service.cancel('scan-1'); // cancel chega antes do track

    const child = spawnDetached('sleep', ['300']);
    service.trackProcess('scan-1', child); // deve morrer imediatamente

    await waitForExit(child);
    expect(child.signalCode).toBe('SIGTERM');
  });

  it('remove arquivos temporários rastreados ao cancelar', async () => {
    service = new ScanCancellationService(configWith({}) as any);
    service.register('scan-1');

    const file = path.join(os.tmpdir(), `cancel-test-${Date.now()}.json`);
    await fs.writeFile(file, '{}');

    service.trackTempFile('scan-1', file);
    expect(
      await fs
        .access(file)
        .then(() => true)
        .catch(() => false),
    ).toBe(true);

    service.cancel('scan-1');
    await new Promise((r) => setTimeout(r, 100));

    expect(
      await fs
        .access(file)
        .then(() => true)
        .catch(() => false),
    ).toBe(false);
  });

  it('unregister limpa o estado do scan', () => {
    service = new ScanCancellationService(configWith({}) as any);
    service.register('scan-1');
    service.cancel('scan-1');
    service.unregister('scan-1');

    // novo registro do mesmo scan volta a ser um scan "limpo"
    const controller = service.register('scan-1');
    expect(controller.signal.aborted).toBe(false);
    expect(service.isCancelled('scan-1')).toBe(false);
  });
});
