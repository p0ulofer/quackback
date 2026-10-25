import { ScansService } from './scans.service';
import { ScanStatus } from '../common/enums';
import { TargetUrlService } from '../common/security/target-url.service';

const INTERRUPTED_MESSAGE = 'Interrompido por reinício do servidor';

/**
 * Testes da reconciliação de scans órfãos (boot + periódica): RUNNING/CANCELLING
 * sem job e sem worker local são corrigidos; PENDING sem job é reenfileirado;
 * scans recém-iniciados ou com job/execução viva não são tocados.
 */
describe('ScansService.reconcileOrphanScans', () => {
  let service: ScansService;
  let repository: {
    find: jest.Mock;
    findOne: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let queue: { getJobs: jest.Mock; add: jest.Mock };
  let cancellation: { cancel: jest.Mock; isExecuting: jest.Mock };
  let config: { get: jest.Mock };
  let qb: any;
  let executeResult: { affected: number };

  const old = () => new Date(Date.now() - 10 * 60_000); // além da tolerância

  const scanRow = (overrides: Partial<Record<string, unknown>> = {}) => ({
    id: 'scan-1',
    userId: 'user-1',
    targetUrl: 'https://example.com',
    modules: ['api-scanner'],
    status: ScanStatus.RUNNING,
    updatedAt: old(),
    createdAt: old(),
    ...overrides,
  });

  beforeEach(() => {
    executeResult = { affected: 1 };
    qb = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      execute: jest.fn(async () => executeResult),
    };

    repository = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      createQueryBuilder: jest.fn(() => qb),
    };
    queue = {
      getJobs: jest.fn().mockResolvedValue([]),
      add: jest.fn().mockResolvedValue(undefined),
    };
    cancellation = {
      cancel: jest.fn(),
      isExecuting: jest.fn().mockReturnValue(false),
    };
    config = { get: jest.fn() }; // undefined -> padrões (grace 2 min, 5 min)

    service = new ScansService(
      repository as any,
      queue as any,
      { validate: jest.fn() } as any,
      new TargetUrlService(),
      cancellation as any,
      config as any,
      { assertCanScan: jest.fn() } as any,
    );
  });

  it('RUNNING órfão antigo -> FAILED com motivo "Interrompido por reinício do servidor"', async () => {
    repository.find.mockResolvedValue([
      scanRow({ status: ScanStatus.RUNNING }),
    ]);

    await service.reconcileOrphanScans('interval');

    expect(qb.set).toHaveBeenCalledWith(
      expect.objectContaining({
        status: ScanStatus.FAILED,
        errorMessage: INTERRUPTED_MESSAGE,
        completedAt: expect.any(Date),
      }),
    );
    expect(qb.andWhere).toHaveBeenCalledWith(
      'status IN (:...fromStatuses)',
      { fromStatuses: [ScanStatus.RUNNING] },
    );
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('CANCELLING órfão antigo -> CANCELLED (transição atômica)', async () => {
    repository.find.mockResolvedValue([
      scanRow({ status: ScanStatus.CANCELLING }),
    ]);

    await service.reconcileOrphanScans('boot');

    expect(qb.set).toHaveBeenCalledWith(
      expect.objectContaining({
        status: ScanStatus.CANCELLED,
        completedAt: expect.any(Date),
      }),
    );
    expect(qb.andWhere).toHaveBeenCalledWith(
      'status IN (:...fromStatuses)',
      {
        fromStatuses: [
          ScanStatus.CANCELLING,
          ScanStatus.RUNNING,
          ScanStatus.PENDING,
        ],
      },
    );
  });

  it('PENDING sem job -> reenfileirado (sem alterar o status)', async () => {
    repository.find.mockResolvedValue([
      scanRow({ status: ScanStatus.PENDING }),
    ]);

    await service.reconcileOrphanScans('interval');

    expect(queue.add).toHaveBeenCalledWith(
      'run-scan',
      expect.objectContaining({
        scanId: 'scan-1',
        targetUrl: 'https://example.com',
      }),
      expect.objectContaining({ attempts: 1 }),
    );
    expect(qb.execute).not.toHaveBeenCalled();
  });

  it('PENDING sem job com falha no reenfileiramento -> FAILED com motivo claro', async () => {
    queue.add.mockRejectedValue(new Error('redis indisponível'));
    repository.find.mockResolvedValue([
      scanRow({ status: ScanStatus.PENDING }),
    ]);

    await service.reconcileOrphanScans('interval');

    expect(qb.set).toHaveBeenCalledWith(
      expect.objectContaining({
        status: ScanStatus.FAILED,
        errorMessage: expect.stringContaining('Não foi possível reenfileirar'),
      }),
    );
    expect(qb.andWhere).toHaveBeenCalledWith(
      'status IN (:...fromStatuses)',
      { fromStatuses: [ScanStatus.PENDING] },
    );
  });

  it('scan recém-iniciado (dentro da tolerância) não é tocado', async () => {
    repository.find.mockResolvedValue([
      scanRow({ status: ScanStatus.RUNNING, updatedAt: new Date() }),
    ]);

    await service.reconcileOrphanScans('interval');

    expect(qb.execute).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('tolerância zero (SCAN_ORPHAN_GRACE_MS=0): scan recente também é corrigido', async () => {
    config.get.mockImplementation((key: string) =>
      key === 'SCAN_ORPHAN_GRACE_MS' ? '0' : undefined,
    );
    repository.find.mockResolvedValue([
      scanRow({ status: ScanStatus.RUNNING, updatedAt: new Date() }),
    ]);

    await service.reconcileOrphanScans('interval');

    expect(qb.set).toHaveBeenCalledWith(
      expect.objectContaining({ status: ScanStatus.FAILED }),
    );
  });

  it('não toca em scan com job na fila', async () => {
    queue.getJobs.mockResolvedValue([{ data: { scanId: 'scan-1' } }]);
    repository.find.mockResolvedValue([
      scanRow({ status: ScanStatus.RUNNING }),
    ]);

    await service.reconcileOrphanScans('interval');

    expect(qb.execute).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('não toca em scan em execução nesta instância (worker local registrado)', async () => {
    cancellation.isExecuting.mockReturnValue(true);
    repository.find.mockResolvedValue([
      scanRow({ status: ScanStatus.RUNNING }),
    ]);

    await service.reconcileOrphanScans('interval');

    expect(qb.execute).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('fila inacessável: aborta a rodada sem alterar nada', async () => {
    queue.getJobs.mockRejectedValue(new Error('redis indisponível'));
    repository.find.mockResolvedValue([
      scanRow({ status: ScanStatus.RUNNING }),
    ]);

    await service.reconcileOrphanScans('interval');

    expect(qb.execute).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });
});

describe('ScansService reconciliação agendada', () => {
  let service: ScansService;
  let repository: { find: jest.Mock; findOne: jest.Mock; createQueryBuilder: jest.Mock };

  beforeEach(() => {
    jest.useFakeTimers();
    repository = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      createQueryBuilder: jest.fn(() => ({
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        execute: jest.fn(async () => ({ affected: 1 })),
      })),
    };
    service = new ScansService(
      repository as any,
      { getJobs: jest.fn().mockResolvedValue([]), add: jest.fn() } as any,
      {} as any,
      new TargetUrlService(),
      { cancel: jest.fn(), isExecuting: jest.fn().mockReturnValue(false) } as any,
      { get: jest.fn() } as any, // padrão: a cada 5 min
      { assertCanScan: jest.fn() } as any,
    );
  });

  afterEach(async () => {
    service.onModuleDestroy();
    jest.useRealTimers();
  });

  it('onModuleInit reconcilia no boot e agenda a execução periódica; onModuleDestroy cancela', async () => {
    await service.onModuleInit();
    expect(repository.find).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(300_000);
    expect(repository.find).toHaveBeenCalledTimes(2);

    await jest.advanceTimersByTimeAsync(300_000);
    expect(repository.find).toHaveBeenCalledTimes(3);

    service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(900_000);
    expect(repository.find).toHaveBeenCalledTimes(3);
  });
});
