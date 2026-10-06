import { ScanProcessor } from './scan.processor';
import { ScanStatus, ScanModule } from '../common/enums';
import { ScanCancelledError } from '../common/cancellation/scan-cancellation.service';

/**
 * Testes do fluxo do processor frente a cancelamento:
 * - job para scan já cancelado termina na hora (sem reprocessar);
 * - cancelamento entre etapas descarta resultados parciais;
 * - corrida "worker concluindo x cancelando" termina num estado único.
 */
describe('ScanProcessor', () => {
  let processor: ScanProcessor;
  let scansService: {
    getStatus: jest.Mock;
    transition: jest.Mock;
    finalizeCancelled: jest.Mock;
  };
  let vulnsService: { createBulk: jest.Mock };
  let depsService: { createBulk: jest.Mock };
  let apiScanner: { scan: jest.Mock };
  let depAnalyzer: { analyze: jest.Mock };
  let configAnalyzer: { analyze: jest.Mock };
  let nucleiWorker: { scan: jest.Mock };
  let cancellation: {
    register: jest.Mock;
    unregister: jest.Mock;
    throwIfCancelled: jest.Mock;
    isCancelled: jest.Mock;
  };

  const jobData = {
    scanId: 'scan-1',
    targetUrl: 'https://example.com',
    modules: [ScanModule.API_SCANNER],
  };

  const makeJob = () => ({
    id: 'job-1',
    data: jobData,
    updateProgress: jest.fn(),
  });

  beforeEach(() => {
    scansService = {
      getStatus: jest.fn(),
      transition: jest.fn(),
      finalizeCancelled: jest.fn().mockResolvedValue(true),
    };
    vulnsService = { createBulk: jest.fn() };
    depsService = { createBulk: jest.fn() };
    apiScanner = { scan: jest.fn() };
    depAnalyzer = { analyze: jest.fn() };
    configAnalyzer = { analyze: jest.fn() };
    nucleiWorker = { scan: jest.fn() };
    cancellation = {
      register: jest.fn(),
      unregister: jest.fn(),
      throwIfCancelled: jest.fn(),
      isCancelled: jest.fn().mockReturnValue(false),
    };

    processor = new ScanProcessor(
      scansService as any,
      vulnsService as any,
      depsService as any,
      apiScanner as any,
      depAnalyzer as any,
      configAnalyzer as any,
      nucleiWorker as any,
      cancellation as any,
    );
  });

  it('job para scan já CANCELLED termina imediatamente, sem executar nada', async () => {
    scansService.getStatus.mockResolvedValue(ScanStatus.CANCELLED);

    await processor.process(makeJob() as any);

    expect(cancellation.register).not.toHaveBeenCalled();
    expect(scansService.transition).not.toHaveBeenCalled();
    expect(apiScanner.scan).not.toHaveBeenCalled();
    expect(vulnsService.createBulk).not.toHaveBeenCalled();
  });

  it('job para scan CANCELLING finaliza como CANCELLED e sai', async () => {
    scansService.getStatus.mockResolvedValue(ScanStatus.CANCELLING);

    await processor.process(makeJob() as any);

    expect(scansService.finalizeCancelled).toHaveBeenCalledWith('scan-1');
    expect(apiScanner.scan).not.toHaveBeenCalled();
  });

  it('cancelamento detectado no meio do scan descarta parciais (nada gravado)', async () => {
    scansService.getStatus.mockResolvedValue(ScanStatus.PENDING);
    scansService.transition.mockResolvedValue(true); // PENDING -> RUNNING
    // worker detecta cancel entre etapas e lança
    apiScanner.scan.mockRejectedValue(new ScanCancelledError('scan-1'));

    await processor.process(makeJob() as any);

    expect(scansService.finalizeCancelled).toHaveBeenCalledWith('scan-1');
    expect(vulnsService.createBulk).not.toHaveBeenCalled();
    expect(depsService.createBulk).not.toHaveBeenCalled();
    // nunca tentou marcar COMPLETED
    const completedCalls = scansService.transition.mock.calls.filter(
      (c) => c[2] === ScanStatus.COMPLETED,
    );
    expect(completedCalls).toHaveLength(0);
    expect(cancellation.unregister).toHaveBeenCalledWith('scan-1');
  });

  it('corrida: claim COMPLETED não casa (cancel venceu) -> descarta e finaliza', async () => {
    scansService.getStatus.mockResolvedValue(ScanStatus.PENDING);
    apiScanner.scan.mockResolvedValue({
      vulnerabilities: [{ title: 'v1' }],
      routesTested: 10,
    });
    // 1ª transition (PENDING->RUNNING) casa; 2ª (RUNNING->COMPLETED) não
    scansService.transition
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    await processor.process(makeJob() as any);

    expect(vulnsService.createBulk).not.toHaveBeenCalled();
    expect(scansService.finalizeCancelled).toHaveBeenCalledWith('scan-1');
    expect(cancellation.unregister).toHaveBeenCalledWith('scan-1');
  });

  it('sem cancelamento: claim COMPLETED casa e resultados são gravados', async () => {
    scansService.getStatus.mockResolvedValue(ScanStatus.PENDING);
    apiScanner.scan.mockResolvedValue({
      vulnerabilities: [{ title: 'v1' }],
      routesTested: 5,
    });
    scansService.transition.mockResolvedValue(true);

    await processor.process(makeJob() as any);

    expect(vulnsService.createBulk).toHaveBeenCalledTimes(1);
    // claim veio com stats + completedAt (gravado no mesmo UPDATE)
    const claimCall = scansService.transition.mock.calls.find(
      (c) => c[2] === ScanStatus.COMPLETED,
    );
    expect(claimCall).toBeDefined();
    expect(claimCall![3]).toEqual(
      expect.objectContaining({ totalVulnerabilities: 1, routesTested: 5 }),
    );
    expect(scansService.finalizeCancelled).not.toHaveBeenCalled();
    expect(cancellation.unregister).toHaveBeenCalledWith('scan-1');
  });

  it('retomada após stalled: scan já RUNNING e transição não casa -> executa e conclui', async () => {
    scansService.getStatus
      .mockResolvedValueOnce(ScanStatus.RUNNING) // status inicial (reexecução)
      .mockResolvedValueOnce(ScanStatus.RUNNING); // releitura dentro do !started
    apiScanner.scan.mockResolvedValue({ vulnerabilities: [], routesTested: 2 });
    scansService.transition
      .mockResolvedValueOnce(false) // PENDING -> RUNNING não casa
      .mockResolvedValueOnce(true); // RUNNING -> COMPLETED casa

    await processor.process(makeJob() as any);

    expect(apiScanner.scan).toHaveBeenCalledTimes(1);
    expect(vulnsService.createBulk).not.toHaveBeenCalled(); // 0 findings
    const claim = scansService.transition.mock.calls.find(
      (c) => c[2] === ScanStatus.COMPLETED,
    );
    expect(claim).toBeDefined();
    expect(scansService.finalizeCancelled).not.toHaveBeenCalled();
  });

  it('erro comum marca FAILED apenas se o cancelamento não venceu', async () => {
    scansService.getStatus.mockResolvedValue(ScanStatus.PENDING);
    apiScanner.scan.mockRejectedValue(new Error('boom'));
    scansService.transition
      .mockResolvedValueOnce(true) // PENDING -> RUNNING
      .mockResolvedValueOnce(true); // RUNNING -> FAILED

    await processor.process(makeJob() as any);

    const failedCall = scansService.transition.mock.calls.find(
      (c) => c[2] === ScanStatus.FAILED,
    );
    expect(failedCall).toBeDefined();
    expect(failedCall![3]).toEqual(
      expect.objectContaining({ errorMessage: 'boom' }),
    );
    expect(scansService.finalizeCancelled).not.toHaveBeenCalled();
  });

  it('onJobFailed marca o scan FAILED quando o job estoura o limite de stalled', async () => {
    scansService.transition.mockResolvedValue(true);

    await processor.onJobFailed(
      { id: 'job-1', data: jobData } as any,
      new Error('job stalled more than allowable limit'),
    );

    expect(scansService.transition).toHaveBeenCalledWith(
      'scan-1',
      [ScanStatus.PENDING, ScanStatus.RUNNING],
      ScanStatus.FAILED,
      expect.objectContaining({
        errorMessage: 'job stalled more than allowable limit',
      }),
    );
  });

  it('onJobFailed não sobrescreve um scan já finalizado como CANCELLED', async () => {
    // transição para FAILED não casa (scan é CANCELLED) -> resolveRace
    scansService.transition.mockResolvedValue(false);
    scansService.getStatus.mockResolvedValue(ScanStatus.CANCELLED);

    await processor.onJobFailed(
      { id: 'job-1', data: jobData } as any,
      new Error('job stalled more than allowable limit'),
    );

    expect(scansService.finalizeCancelled).not.toHaveBeenCalled();
  });
});
