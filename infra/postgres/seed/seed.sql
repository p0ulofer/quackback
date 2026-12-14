-- Dados de exemplo do ambiente de desenvolvimento/CI.
-- Idempotente: pode rodar mais de uma vez sem duplicar registros.
-- Usuário demo: demo@quacksec.dev / demo1234 (e-mail já verificado).

INSERT INTO users (
  id, name, email, "emailVerifiedAt", "pendingEmail", "passwordHash", "createdAt", "updatedAt"
)
SELECT
  '11111111-1111-4111-8111-111111111111',
  'Demo QuackSec',
  'demo@quacksec.dev',
  now(),
  NULL,
  '$2b$10$z.3WDoofj.js4OxNteE8J.z2R1NR5hgs4bm4wt2C5frFvB6If0yQu',
  now(),
  now()
WHERE NOT EXISTS (
  SELECT 1 FROM users WHERE lower(email) = 'demo@quacksec.dev'
);

INSERT INTO applications (
  id, name, url, description, "isActive", "userId", "createdAt", "updatedAt"
)
SELECT
  '22222222-2222-4222-8222-222222222222',
  'Loja Demo',
  'https://example.com',
  'Aplicação de demonstração com achados de exemplo.',
  true,
  u.id,
  now(),
  now()
FROM users u
WHERE lower(u.email) = 'demo@quacksec.dev'
  AND NOT EXISTS (
    SELECT 1 FROM applications WHERE id = '22222222-2222-4222-8222-222222222222'
  );

INSERT INTO scans (
  id, "targetUrl", "userId", "applicationId", "domainVerified", status, modules,
  "totalVulnerabilities", "criticalCount", "highCount", "mediumCount", "lowCount",
  "infoCount", "routesTested", "securityScore", "startedAt", "completedAt",
  "createdAt", "updatedAt"
)
SELECT
  '33333333-3333-4333-8333-333333333333',
  'https://example.com',
  u.id,
  '22222222-2222-4222-8222-222222222222',
  'true',
  'completed',
  'api_scanner,dependency_analyzer,config_analyzer',
  3, 1, 1, 1, 0, 0, 42, 6.5,
  now() - interval '10 minutes',
  now() - interval '8 minutes',
  now() - interval '10 minutes',
  now() - interval '8 minutes'
FROM users u
WHERE lower(u.email) = 'demo@quacksec.dev'
  AND NOT EXISTS (
    SELECT 1 FROM scans WHERE id = '33333333-3333-4333-8333-333333333333'
  );

INSERT INTO vulnerabilities (
  id, title, description, severity, status, confidence, module, "affectedEndpoint",
  evidence, recommendation, "cveIds", "cweId", "rawPayload", source, "scanId", "createdAt"
)
SELECT
  '44444444-4444-4444-8444-444444444441',
  'Cabeçalho HSTS ausente',
  'A resposta não envia Strict-Transport-Security, permitindo downgrade para HTTP.',
  'high', 'open', 'high', 'config_analyzer', 'https://example.com',
  'Strict-Transport-Security não encontrado nos headers.',
  'Enviar Strict-Transport-Security: max-age=31536000; includeSubDomains.',
  '', 'CWE-319', '', 'seed', '33333333-3333-4333-8333-333333333333', now()
WHERE NOT EXISTS (
  SELECT 1 FROM vulnerabilities WHERE id = '44444444-4444-4444-8444-444444444441'
);

INSERT INTO vulnerabilities (
  id, title, description, severity, status, confidence, module, "affectedEndpoint",
  evidence, recommendation, "cveIds", "cweId", "rawPayload", source, "scanId", "createdAt"
)
SELECT
  '44444444-4444-4444-8444-444444444442',
  'Rate limit não identificado',
  'Requisições sequenciais não retornaram 429 nem headers de limite.',
  'medium', 'open', 'medium', 'api_scanner', 'https://example.com/api/login',
  '10 requisições consecutivas retornaram 200.',
  'Aplicar rate limit por IP e responder 429 com Retry-After.',
  '', 'CWE-770', '', 'seed', '33333333-3333-4333-8333-333333333333', now()
WHERE NOT EXISTS (
  SELECT 1 FROM vulnerabilities WHERE id = '44444444-4444-4444-8444-444444444442'
);

INSERT INTO vulnerabilities (
  id, title, description, severity, status, confidence, module, "affectedEndpoint",
  evidence, recommendation, "cveIds", "cweId", "rawPayload", source, "scanId", "createdAt"
)
SELECT
  '44444444-4444-4444-8444-444444444443',
  'Source map exposto',
  'Um bundle JavaScript referencia um arquivo .map publicamente acessível.',
  'critical', 'open', 'high', 'dependency_analyzer', 'https://example.com/assets/app.js.map',
  'GET /assets/app.js.map retornou 200 com sourceMappingURL.',
  'Remover source maps do build de produção ou restringir o acesso.',
  '', 'CWE-540', '', 'seed', '33333333-3333-4333-8333-333333333333', now()
WHERE NOT EXISTS (
  SELECT 1 FROM vulnerabilities WHERE id = '44444444-4444-4444-8444-444444444443'
);

INSERT INTO remediation_plans (
  id, title, description, status, "assignedToId", "createdById", "dueDate",
  "completedAt", "createdAt", "updatedAt"
)
SELECT
  '55555555-5555-4555-8555-555555555555',
  'Endurecer headers e remover source maps',
  'Plano de correção dos achados do scan de demonstração.',
  'open',
  u.id,
  u.id,
  now() + interval '7 days',
  NULL,
  now(),
  now()
FROM users u
WHERE lower(u.email) = 'demo@quacksec.dev'
  AND NOT EXISTS (
    SELECT 1 FROM remediation_plans WHERE id = '55555555-5555-4555-8555-555555555555'
  );

INSERT INTO remediation_plan_vulnerabilities (
  id, "remediationPlanId", "vulnerabilityId", status, "resolutionNote", "resolvedAt", "createdAt"
)
SELECT
  '66666666-6666-4666-8666-666666666661',
  '55555555-5555-4555-8555-555555555555',
  '44444444-4444-4444-8444-444444444441',
  'pending', NULL, NULL, now()
WHERE NOT EXISTS (
  SELECT 1 FROM remediation_plan_vulnerabilities WHERE id = '66666666-6666-4666-8666-666666666661'
);

INSERT INTO remediation_plan_vulnerabilities (
  id, "remediationPlanId", "vulnerabilityId", status, "resolutionNote", "resolvedAt", "createdAt"
)
SELECT
  '66666666-6666-4666-8666-666666666662',
  '55555555-5555-4555-8555-555555555555',
  '44444444-4444-4444-8444-444444444443',
  'pending', NULL, NULL, now()
WHERE NOT EXISTS (
  SELECT 1 FROM remediation_plan_vulnerabilities WHERE id = '66666666-6666-4666-8666-666666666662'
);
