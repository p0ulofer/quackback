import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ScansService } from './scans.service';
import { ScanStatus } from '../common/enums';
import { TargetUrlService } from '../common/security/target-url.service';

/**
 * Testes do cancelamento de scan (Parte B): estados, idempotência,
 * autorização e corrida worker x cancelamento.
 */
describe('ScansService.cancel', () => {
  let service: ScansService;
  let repository: {
    findOne: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let queue: { getJobs: jest.Mock; add: jest.Mock };
  let cancellation: { cancel: jest.Mock; isExecuting: jest.Mock };
  let executeResult: { affected: number };

  const scanRow = (overrides: Partial<Record<string, unknown>> = {}) => ({
    id: 'scan-1',
    userId: 'user-1',
    targetUrl: 'https://example.com',
    status: ScanStatus.PENDING,
    ...overrides,
  });

  beforeEach(() => {
    executeResult = { affected: 1 };

    const qb: any = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      execute: jest.fn(async () => executeResult),
    };

    repository = {
      findOne: jest.fn(),
      createQueryBuilder: jest.fn(() => qb),
    };
    queue = {
      getJobs: jest.fn().mockResolvedValue([]),
      add: jest.fn(),
    };
    // Padrão: worker local ativo (fluxo normal de cancelamento).
    cancellation = {
      cancel: jest.fn(),
      isExecuting: jest.fn().mockReturnValue(true),
    };

    service = new ScansService(
      repository as any,
      queue as any,
      { validate: jest.fn() } as any,
      new TargetUrlService(),
      cancellation as any,
      { get: jest.fn() } as any,
      { assertCanScan: jest.fn() } as any,
    );
  });

  it('cancela scan PENDING: transiciona para CANCELLED e remove o job da fila', async () => {
    repository.findOne.mockResolvedValueOnce(
      scanRow({ status: ScanStatus.PENDING }),
    );
    repository.findOne.mockResolvedValueOnce(
      scanRow({ status: ScanStatus.CANCELLED }),
    );

    const result = await service.cancel('scan-1', 'user-1');

    expect(result.message).toContain('pendente cancelado');
    expect(result.scan.status).toBe(ScanStatus.CANCELLED);
    expect(queue.getJobs).toHaveBeenCalledWith([
      'waiting',
      'delayed',
      'prioritized',
    ]);
    expect(cancellation.cancel).toHaveBeenCalledWith('scan-1');
  });

  it('cancela scan RUNNING: marca CANCELLING e sinaliza o cancelamento', async () => {
    repository.findOne.mockResolvedValueOnce(
      scanRow({ status: ScanStatus.RUNNING }),
    );
    repository.findOne.mockResolvedValueOnce(
      scanRow({ status: ScanStatus.CANCELLING }),
    );

    const result = await service.cancel('scan-1', 'user-1');

    expect(result.message).toContain('Cancelamento solicitado');
    expect(result.scan.status).toBe(ScanStatus.CANCELLING);
    expect(cancellation.cancel).toHaveBeenCalledWith('scan-1');
    // RUNNING -> CANCELLING foi a transição tentada
    const qb = repository.createQueryBuilder();
    expect(qb.andWhere).toHaveBeenCalledWith(
      'status IN (:...fromStatuses)',
      expect.objectContaining({ fromStatuses: [ScanStatus.RUNNING] }),
    );
  });

  it('é idempotente: cancelar scan já CANCELLED responde 200 sem erro', async () => {
    repository.findOne.mockResolvedValueOnce(
      scanRow({ status: ScanStatus.CANCELLED }),
    );

    const result = await service.cancel('scan-1', 'user-1');

    expect(result.message).toContain('já estava cancelado');
    expect(result.scan.status).toBe(ScanStatus.CANCELLED);
    expect(cancellation.cancel).not.toHaveBeenCalled();
  });

  it('é idempotente: cancelar scan CANCELLING responde 200 e reestimula o kill', async () => {
    repository.findOne.mockResolvedValueOnce(
      scanRow({ status: ScanStatus.CANCELLING }),
    );

    const result = await service.cancel('scan-1', 'user-1');

    expect(result.message).toContain('já em andamento');
    expect(cancellation.cancel).toHaveBeenCalledWith('scan-1');
  });

  it('cancela scan RUNNING órfão (sem worker e sem job): finaliza CANCELLED sem passar por CANCELLING', async () => {
    cancellation.isExecuting.mockReturnValue(false); // nenhum AbortController local
    // queue.getJobs já resolve [] — nenhum job na fila
    repository.findOne
      .mockResolvedValueOnce(scanRow({ status: ScanStatus.RUNNING }))
      .mockResolvedValueOnce(scanRow({ status: ScanStatus.CANCELLED }));

    const result = await service.cancel('scan-1', 'user-1');

    expect(result.message).toContain('nenhuma execução ativa');
    expect(result.scan.status).toBe(ScanStatus.CANCELLED);
    const qb = repository.createQueryBuilder();
    expect(qb.set).toHaveBeenCalledWith(
      expect.objectContaining({ status: ScanStatus.CANCELLED }),
    );
    expect(qb.set).not.toHaveBeenCalledWith(
      expect.objectContaining({ status: ScanStatus.CANCELLING }),
    );
    // nada de sinal de cancel para um scan sem execução (evita controller órfão)
    expect(cancellation.cancel).not.toHaveBeenCalled();
  });

  it('cancela scan CANCELLING órfão (sem worker e sem job): finaliza como CANCELLED', async () => {
    cancellation.isExecuting.mockReturnValue(false);
    repository.findOne
      .mockResolvedValueOnce(scanRow({ status: ScanStatus.CANCELLING }))
      .mockResolvedValueOnce(scanRow({ status: ScanStatus.CANCELLED }));

    const result = await service.cancel('scan-1', 'user-1');

    expect(result.message).toContain('nenhuma execução ativa');
    expect(result.scan.status).toBe(ScanStatus.CANCELLED);
    expect(cancellation.cancel).not.toHaveBeenCalled();
  });

  it('RUNNING com job na fila (mesmo sem worker local): mantém o fluxo CANCELLING', async () => {
    cancellation.isExecuting.mockReturnValue(false);
    queue.getJobs.mockResolvedValue([{ data: { scanId: 'scan-1' } }]);
    repository.findOne
      .mockResolvedValueOnce(scanRow({ status: ScanStatus.RUNNING }))
      .mockResolvedValueOnce(scanRow({ status: ScanStatus.CANCELLING }));

    const result = await service.cancel('scan-1', 'user-1');

    expect(result.scan.status).toBe(ScanStatus.CANCELLING);
    expect(cancellation.cancel).toHaveBeenCalledWith('scan-1');
  });

  it('fila inacessável: assume execução ativa e mantém o fluxo normal (não finaliza às cegas)', async () => {
    cancellation.isExecuting.mockReturnValue(false);
    queue.getJobs.mockRejectedValue(new Error('redis indisponível'));
    repository.findOne
      .mockResolvedValueOnce(scanRow({ status: ScanStatus.RUNNING }))
      .mockResolvedValueOnce(scanRow({ status: ScanStatus.CANCELLING }));

    const result = await service.cancel('scan-1', 'user-1');

    expect(result.scan.status).toBe(ScanStatus.CANCELLING);
    expect(cancellation.cancel).toHaveBeenCalledWith('scan-1');
  });

  it('recusa cancelar scan COMPLETED com 409 (sem 500)', async () => {
    repository.findOne.mockResolvedValue(
      scanRow({ status: ScanStatus.COMPLETED }),
    );

    await expect(service.cancel('scan-1', 'user-1')).rejects.toThrow(
      ConflictException,
    );
    await expect(service.cancel('scan-1', 'user-1')).rejects.toThrow(
      /já finalizado/,
    );
  });

  it('recusa cancelar scan FAILED com 409', async () => {
    repository.findOne.mockResolvedValueOnce(
      scanRow({ status: ScanStatus.FAILED }),
    );

    await expect(service.cancel('scan-1', 'user-1')).rejects.toThrow(
      ConflictException,
    );
  });

  it('recusa cancelar scan de outro usuário com 403', async () => {
    repository.findOne.mockResolvedValueOnce(scanRow({ userId: 'user-2' }));

    await expect(service.cancel('scan-1', 'user-1')).rejects.toThrow(
      ForbiddenException,
    );
    // nada foi alterado
    expect(repository.createQueryBuilder().execute).not.toHaveBeenCalled();
  });

  it('retorna 404 para scan inexistente', async () => {
    repository.findOne.mockResolvedValueOnce(null);

    await expect(service.cancel('inexistente', 'user-1')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('corrida: worker concluiu entre a leitura e o cancel -> 409 (nunca CANCELLED)', async () => {
    // lê RUNNING, a transição não casa (worker completou), releitura mostra COMPLETED
    repository.findOne.mockResolvedValueOnce(
      scanRow({ status: ScanStatus.RUNNING }),
    );
    repository.findOne.mockResolvedValueOnce(
      scanRow({ status: ScanStatus.COMPLETED }),
    );
    executeResult = { affected: 0 }; // worker venceu a corrida

    await expect(service.cancel('scan-1', 'user-1')).rejects.toThrow(
      ConflictException,
    );
    expect(cancellation.cancel).not.toHaveBeenCalled();
  });

  it('corrida: worker pegou o job entre a leitura e o cancel de PENDING -> caminha para CANCELLING', async () => {
    repository.findOne
      .mockResolvedValueOnce(scanRow({ status: ScanStatus.PENDING })) // leitura inicial
      .mockResolvedValueOnce(scanRow({ status: ScanStatus.RUNNING })) // releitura após falha
      .mockResolvedValueOnce(scanRow({ status: ScanStatus.CANCELLING })); // resposta final

    // 1ª transição (PENDING->CANCELLED) não casa; 2ª (RUNNING->CANCELLING) casa
    const qb: any = repository.createQueryBuilder();
    let calls = 0;
    (qb.execute as jest.Mock).mockImplementation(async () => {
      calls += 1;
      return { affected: calls === 1 ? 0 : 1 };
    });

    const result = await service.cancel('scan-1', 'user-1');

    expect(result.scan.status).toBe(ScanStatus.CANCELLING);
    expect(cancellation.cancel).toHaveBeenCalledWith('scan-1');
  });
});

describe('ScansService.transições atômicas', () => {
  let service: ScansService;
  let repository: { createQueryBuilder: jest.Mock; findOne: jest.Mock };
  let executeResult: { affected: number };

  beforeEach(() => {
    executeResult = { affected: 1 };
    const qb: any = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      execute: jest.fn(async () => executeResult),
    };
    repository = { createQueryBuilder: jest.fn(() => qb), findOne: jest.fn() };
    service = new ScansService(
      repository as any,
      { getJobs: jest.fn(), add: jest.fn() } as any,
      {} as any,
      new TargetUrlService(),
      { cancel: jest.fn() } as any,
      { get: jest.fn() } as any,
      { assertCanScan: jest.fn() } as any,
    );
  });

  it('transition monta UPDATE condicionado ao status de origem', async () => {
    const changed = await service.transition(
      'scan-1',
      [ScanStatus.RUNNING],
      ScanStatus.CANCELLED,
      { completedAt: new Date() },
    );

    const qb = repository.createQueryBuilder();
    expect(qb.update).toHaveBeenCalled();
    expect(qb.where).toHaveBeenCalledWith('id = :id', { id: 'scan-1' });
    expect(qb.andWhere).toHaveBeenCalledWith('status IN (:...fromStatuses)', {
      fromStatuses: [ScanStatus.RUNNING],
    });
    expect(changed).toBe(true);
  });

  it('transition devolve false quando outra transição venceu (affected = 0)', async () => {
    executeResult = { affected: 0 };

    const changed = await service.transition(
      'scan-1',
      [ScanStatus.RUNNING],
      ScanStatus.COMPLETED,
    );

    expect(changed).toBe(false);
  });

  it('finalizeCancelled casa com CANCELLING/RUNNING/PENDING -> CANCELLED', async () => {
    const qb: any = repository.createQueryBuilder();
    await service.finalizeCancelled('scan-1');

    expect(qb.andWhere).toHaveBeenCalledWith('status IN (:...fromStatuses)', {
      fromStatuses: [
        ScanStatus.CANCELLING,
        ScanStatus.RUNNING,
        ScanStatus.PENDING,
      ],
    });
    expect(qb.set).toHaveBeenCalledWith(
      expect.objectContaining({ status: ScanStatus.CANCELLED }),
    );
  });
});
