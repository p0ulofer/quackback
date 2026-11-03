import { ScanProcessor } from './scan.processor';
import { ScanStatus, ScanModule } from '../common/enums';
import { ScanCancelledError } from '../common/cancellation/scan-cancellation.service';
import { TargetUrlService } from '../common/security/target-url.service';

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
  let domainAuthorization: { assertCanScan: jest.Mock };
  let emailVerification: { assertVerified: jest.Mock };
  let urlSafety: { validateTarget: jest.Mock; pinnedLookup: jest.Mock };
  const targetUrls = new TargetUrlService();

  const jobData = {
    scanId: 'scan-1',
    userId: 'user-1',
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
      getScanUserId: jest.fn().mockResolvedValue('user-1'),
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
    domainAuthorization = {
      assertCanScan: jest.fn().mockResolvedValue(undefined),
    };
    emailVerification = {
      assertVerified: jest.fn().mockResolvedValue(undefined),
    };
    urlSafety = {
      validateTarget: jest.fn().mockResolvedValue([]),
      pinnedLookup: jest.fn(),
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
      domainAuthorization as any,
      emailVerification as any,
      targetUrls,
      urlSafety as any,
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

  it('domínio removido/expirado enquanto o job esperava na fila -> FAILED sem rodar scanner', async () => {
    scansService.getStatus.mockResolvedValue(ScanStatus.PENDING);
    domainAuthorization.assertCanScan.mockRejectedValue(
      new Error('O host "example.com" não está autorizado.'),
    );

    await processor.process(makeJob() as any);

    expect(domainAuthorization.assertCanScan).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ hostname: 'example.com' }),
      'job',
    );
    expect(cancellation.register).not.toHaveBeenCalled();
    expect(apiScanner.scan).not.toHaveBeenCalled();
    expect(vulnsService.createBulk).not.toHaveBeenCalled();
    const failedCall = scansService.transition.mock.calls.find(
      (c) => c[2] === ScanStatus.FAILED,
    );
    expect(failedCall).toBeDefined();
    expect(failedCall![1]).toEqual([ScanStatus.PENDING, ScanStatus.RUNNING]);
    expect(failedCall![3]).toEqual(
      expect.objectContaining({
        errorMessage: expect.stringContaining('não autorizado'),
      }),
    );
  });

  it('usa a URL canônica persistida tanto na autorização quanto nos scanners', async () => {
    scansService.getStatus.mockResolvedValue(ScanStatus.PENDING);
    scansService.transition.mockResolvedValue(true);
    apiScanner.scan.mockResolvedValue({ vulnerabilities: [], routesTested: 0 });

    await processor.process({
      ...makeJob(),
      data: {
        ...jobData,
        targetUrl: 'https://EXAMPLE.com./path?x=1#frag',
      },
    } as any);

    expect(domainAuthorization.assertCanScan).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        hostname: 'example.com',
        href: 'https://example.com/path?x=1',
      }),
      'job',
    );
    expect(apiScanner.scan).toHaveBeenCalledWith(
      'https://example.com/path?x=1',
      'scan-1',
      undefined,
    );
  });

  it('passa aos scanners um lookup pinado nos IPs validados (sem novo DNS)', async () => {
    scansService.getStatus.mockResolvedValue(ScanStatus.PENDING);
    scansService.transition.mockResolvedValue(true);
    apiScanner.scan.mockResolvedValue({ vulnerabilities: [], routesTested: 0 });
    const pinned = jest.fn();
    urlSafety.validateTarget.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
    ]);
    urlSafety.pinnedLookup.mockReturnValue(pinned);

    await processor.process(makeJob() as any);

    expect(urlSafety.pinnedLookup).toHaveBeenCalledWith([
      { address: '93.184.216.34', family: 4 },
    ]);
    expect(apiScanner.scan).toHaveBeenCalledWith(
      'https://example.com/',
      'scan-1',
      pinned,
    );
  });

  it('DNS que muda para IP interno no início do job -> FAILED sem scanner', async () => {
    scansService.getStatus.mockResolvedValue(ScanStatus.PENDING);
    scansService.transition.mockResolvedValue(true);
    urlSafety.validateTarget.mockRejectedValue(
      new Error('URL bloqueada: endereço interno/privado (proteção SSRF).'),
    );

    await processor.process(makeJob() as any);

    expect(domainAuthorization.assertCanScan).not.toHaveBeenCalled();
    expect(apiScanner.scan).not.toHaveBeenCalled();
    expect(cancellation.register).not.toHaveBeenCalled();
    const failedCall = scansService.transition.mock.calls.find(
      (c) => c[2] === ScanStatus.FAILED,
    );
    expect(failedCall).toBeDefined();
    expect(failedCall![3]).toEqual(
      expect.objectContaining({
        errorMessage: expect.stringContaining('Alvo inválido no início do job'),
      }),
    );
  });

  it('e-mail não verificado bloqueia o job antes de qualquer scanner', async () => {
    scansService.getStatus.mockResolvedValue(ScanStatus.PENDING);
    emailVerification.assertVerified.mockRejectedValue(
      new Error('EMAIL_NOT_VERIFIED'),
    );

    await processor.process(makeJob() as any);

    expect(emailVerification.assertVerified).toHaveBeenCalledWith('user-1');
    expect(domainAuthorization.assertCanScan).not.toHaveBeenCalled();
    expect(cancellation.register).not.toHaveBeenCalled();
    expect(apiScanner.scan).not.toHaveBeenCalled();
    expect(vulnsService.createBulk).not.toHaveBeenCalled();
    expect(scansService.transition).toHaveBeenCalledWith(
      'scan-1',
      [ScanStatus.PENDING, ScanStatus.RUNNING],
      ScanStatus.FAILED,
      expect.objectContaining({
        errorMessage: expect.stringContaining('EMAIL_NOT_VERIFIED'),
      }),
    );
  });

  it('rescan/requeue revalida o domínio removido antes de rodar scanners', async () => {
    scansService.getStatus.mockResolvedValue(ScanStatus.PENDING);
    scansService.transition.mockResolvedValue(true);
    domainAuthorization.assertCanScan.mockRejectedValue(
      new Error('O host "example.com" não está autorizado.'),
    );

    await processor.process(makeJob() as any);

    expect(domainAuthorization.assertCanScan).toHaveBeenCalledTimes(1);
    expect(apiScanner.scan).not.toHaveBeenCalled();
    expect(scansService.transition).toHaveBeenCalledWith(
      'scan-1',
      [ScanStatus.PENDING, ScanStatus.RUNNING],
      ScanStatus.FAILED,
      expect.objectContaining({
        errorMessage: expect.stringContaining('não autorizado'),
      }),
    );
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
