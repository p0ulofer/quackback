/** Timeout por requisição: o backend roda em plano com pouca CPU e pode
 * demorar (ou estar acordando) — 30s evita abortar cedo demais. */
export const REQUEST_TIMEOUT_MS = 30_000;

/** Retentativas extras para requisições idempotentes (GET/polling). */
const GET_RETRIES = 2;
const RETRY_BACKOFF_MS = 800;

export type ScanStatus =
  | "pending"
  | "running"
  | "cancelling"
  | "completed"
  | "failed"
  | "cancelled";

/** Status em que o scan ainda vai mudar sozinho (mantém o polling ativo). */
export function isActiveScanStatus(status: string): boolean {
  return status === "pending" || status === "running" || status === "cancelling";
}

/** Erro HTTP da API. `status === 0` significa falha de rede/timeout
 * (o servidor pode estar ocupado ou acordando — não é queda definitiva). */
export class ApiError extends Error {
  readonly status: number;
  /** Código estável devolvido pelo backend (ex.: EMAIL_NOT_VERIFIED). */
  readonly code?: string;
  /** Segundos sugeridos pelo backend em respostas 429. */
  readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    status: number,
    code?: string,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** Evento global disparado quando o backend bloqueia uma ação porque o
 * e-mail ainda não foi confirmado. Componentes podem ouvir para atualizar
 * o banner/estado sem cada página repetir a checagem. */
export const EMAIL_NOT_VERIFIED_EVENT = "quacksec:email-not-verified";

export function isEmailNotVerified(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    (err.code === "EMAIL_NOT_VERIFIED" || err.message === "EMAIL_NOT_VERIFIED")
  );
}

export function isConnectionError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 0;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function getApiUrl(): string {
  // "/api" usa o proxy same-origin (route handler /api/[...path]).
  // Também aceita uma URL absoluta, mantendo compatibilidade com deploys
  // antigos que apontavam direto para o Render.
  return process.env.NEXT_PUBLIC_API_URL || "/api";
}

function getCookie(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const match = document.cookie.match(new RegExp(`(?:^|; *)${name}=([^;]*)`));
  return match?.[1];
}

function setTokenCookies(accessToken: string, refreshToken: string) {
  document.cookie = `access_token=${accessToken}; path=/; max-age=900; SameSite=Lax`;
  document.cookie = `refresh_token=${refreshToken}; path=/; max-age=604800; SameSite=Lax`;
}

function clearTokenCookies() {
  document.cookie = "access_token=; path=/; max-age=0";
  document.cookie = "refresh_token=; path=/; max-age=0";
}

export async function refreshSession(): Promise<boolean> {
  const refreshToken = getCookie("refresh_token");
  if (!refreshToken) return false;

  try {
    const response = await fetch(`${getApiUrl()}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken }),
      credentials: "include",
    });
    if (!response.ok) return false;

    const data = await response.json();
    if (!data.accessToken || !data.refreshToken) return false;

    setTokenCookies(data.accessToken, data.refreshToken);
    return true;
  } catch {
    return false;
  }
}

export interface Scan {
  id: string;
  targetUrl: string;
  status: ScanStatus;
  modules: string[];
  totalVulnerabilities: number;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  infoCount: number;
  routesTested: number;
  securityScore: number | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  vulnerabilities?: Vulnerability[];
  dependencies?: Dependency[];
}

export interface Vulnerability {
  id: string;
  title: string;
  description: string;
  severity: "critical" | "high" | "medium" | "low" | "info";
  status: "open" | "confirmed" | "false_positive" | "fixed";
  confidence: "high" | "medium" | "low";
  module: string;
  source?: string;
  affectedEndpoint: string;
  evidence: string;
  recommendation: string;
  cveIds: string[];
  cweId: string;
  scanId: string;
  createdAt: string;
}

export interface Dependency {
  id: string;
  name: string;
  detectedVersion: string;
  confidence: "high" | "medium" | "low";
  latestVersion: string | null;
  detectionMethod: string;
  scanId: string;
  createdAt: string;
}

export interface ScannedUrl {
  applicationId: string | null;
  url: string;
  name: string | null;
  scanCount: number;
}

export interface RemediationPlanVuln {
  id: string;
  vulnerabilityId: string;
  status: "pending" | "resolved" | "false_positive" | "risk_accepted";
  resolutionNote: string | null;
  resolvedAt: string | null;
  createdAt: string;
  vulnerability: Vulnerability;
}

export interface RemediationPlan {
  id: string;
  title: string;
  description: string | null;
  status: "open" | "in_progress" | "done";
  createdById: string;
  assignedToId: string | null;
  dueDate: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  vulnerabilities: RemediationPlanVuln[];
  createdBy?: { id: string; name: string; email: string };
  assignedTo?: { id: string; name: string; email: string } | null;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  emailVerifiedAt: string | null;
  pendingEmail: string | null;
}

export interface DashboardStats {
  totalScans: number;
  totalVulnerabilities: number;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  securityScore: number;
}

function getToken(): string | undefined {
  return getCookie("access_token");
}

class ApiClient {
  private async request<T>(
    endpoint: string,
    options?: RequestInit,
    retries = 0,
    skipAuth = false,
  ): Promise<T> {
    const url = `${getApiUrl()}${endpoint}`;
    const method = (options?.method ?? "GET").toUpperCase();
    const idempotent = method === "GET" || method === "HEAD";
    const maxAttempts = idempotent ? 1 + retries : 1;

    const doFetch = async (): Promise<Response> => {
      let token: string | undefined;
      if (!skipAuth) {
        token = getToken();
        if (!token) {
          token = (await refreshSession()) ? getToken() : undefined;
        }
      }

      const send = async (accessToken?: string): Promise<Response> => {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          ...(options?.headers as Record<string, string>),
        };
        if (accessToken) {
          headers["Authorization"] = `Bearer ${accessToken}`;
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        try {
          return await fetch(url, {
            ...options,
            headers,
            credentials: "include",
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }
      };

      let response = await send(token);

      // Cadastro é público: não tenta refresh nem redireciona em 401.
      if (!skipAuth) {
        if (response.status === 401 && (await refreshSession())) {
          response = await send(getToken());
        }

        if (response.status === 401) {
          clearTokenCookies();
          window.location.href = "/login";
          throw new ApiError("Sessão expirada", 401);
        }
      }

      return response;
    };

    let response: Response;
    for (let attempt = 1; ; attempt++) {
      try {
        response = await doFetch();
        // Servidor instável/acordando: repete idempotentes em 502/503/504.
        if (
          attempt < maxAttempts &&
          (response.status === 502 ||
            response.status === 503 ||
            response.status === 504)
        ) {
          await sleep(RETRY_BACKOFF_MS * attempt);
          continue;
        }
        break;
      } catch (err) {
        if (err instanceof ApiError) throw err;
        // Falha de rede ou timeout: não trate a primeira como queda.
        if (attempt < maxAttempts) {
          await sleep(RETRY_BACKOFF_MS * attempt);
          continue;
        }
        throw new ApiError("Falha de conexão com o servidor", 0);
      }
    }

    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: response.statusText }));
      const message = error.message || "API request failed";
      const code = typeof error.code === "string" ? error.code : undefined;
      const retryAfterSeconds =
        typeof error.retryAfterSeconds === "number"
          ? error.retryAfterSeconds
          : undefined;

      // Tratamento centralizado: qualquer rota pode devolver
      // EMAIL_NOT_VERIFIED (guard). Emite um evento para a UI reagir uma
      // única vez, independentemente da página que fez a chamada.
      if (
        (code === "EMAIL_NOT_VERIFIED" || message === "EMAIL_NOT_VERIFIED") &&
        typeof window !== "undefined"
      ) {
        window.dispatchEvent(new CustomEvent(EMAIL_NOT_VERIFIED_EVENT));
      }

      throw new ApiError(message, response.status, code, retryAfterSeconds);
    }

    return response.json();
  }

  async cancelScan(id: string): Promise<{ message: string; scan: Scan }> {
    return this.request<{ message: string; scan: Scan }>(`/scans/${id}/cancel`, {
      method: "POST",
    });
  }

  async createScan(targetUrl: string, modules?: string[], applicationId?: string): Promise<Scan> {
    return this.request<Scan>("/scans", {
      method: "POST",
      body: JSON.stringify({ targetUrl, modules, applicationId }),
    });
  }

  async getScans(): Promise<Scan[]> {
    return this.request<Scan[]>("/scans", undefined, GET_RETRIES);
  }

  async getScan(id: string): Promise<Scan> {
    return this.request<Scan>(`/scans/${id}`, undefined, GET_RETRIES);
  }

  async getDashboardStats(): Promise<DashboardStats> {
    return this.request<DashboardStats>("/scans/dashboard", undefined, GET_RETRIES);
  }

  async getVulnerabilities(filters?: {
    severity?: string;
    status?: string;
    search?: string;
    applicationId?: string;
    module?: string;
    urgent?: boolean;
  }): Promise<Vulnerability[]> {
    const params = new URLSearchParams();
    if (filters?.severity) params.append("severity", filters.severity);
    if (filters?.status) params.append("status", filters.status);
    if (filters?.search) params.append("search", filters.search);
    if (filters?.applicationId) params.append("applicationId", filters.applicationId);
    if (filters?.module) params.append("module", filters.module);
    if (filters?.urgent) params.append("urgent", "true");

    const query = params.toString();
    return this.request<Vulnerability[]>(
      `/vulnerabilities${query ? `?${query}` : ""}`,
      undefined,
      GET_RETRIES,
    );
  }

  async getVulnerability(id: string): Promise<Vulnerability> {
    return this.request<Vulnerability>(`/vulnerabilities/${id}`, undefined, GET_RETRIES);
  }

  async updateVulnerabilityStatus(id: string, status: string): Promise<Vulnerability> {
    return this.request<Vulnerability>(`/vulnerabilities/${id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
  }

  async getDependencies(scanId: string): Promise<Dependency[]> {
    return this.request<Dependency[]>(`/dependencies/scan/${scanId}`, undefined, GET_RETRIES);
  }

  async getScannedUrls(): Promise<ScannedUrl[]> {
    return this.request<ScannedUrl[]>("/applications/scanned-urls", undefined, GET_RETRIES);
  }

  async getMe(): Promise<UserProfile> {
    return this.request<UserProfile>("/users/me", undefined, GET_RETRIES);
  }

  /** Cadastro público: usa o timeout do cliente, sem refresh de sessão. */
  async register(data: {
    name: string;
    email: string;
    password: string;
  }): Promise<{ user: UserProfile; accessToken: string; refreshToken: string }> {
    return this.request(
      "/auth/register",
      {
        method: "POST",
        body: JSON.stringify(data),
      },
      0,
      true,
    );
  }

  /** Confirma o e-mail a partir do token de uso único recebido por e-mail. */
  async verifyEmail(token: string): Promise<{ message: string; email: string }> {
    return this.request<{ message: string; email: string }>("/auth/verify-email", {
      method: "POST",
      body: JSON.stringify({ token }),
    });
  }

  /** Confirma o e-mail usando o código de 6 dígitos recebido por e-mail. */
  async verifyEmailCode(
    email: string,
    code: string
  ): Promise<{ message: string; email: string }> {
    return this.request<{ message: string; email: string }>("/auth/verify-email", {
      method: "POST",
      body: JSON.stringify({ email, code }),
    });
  }

  /** Reenvia o link. A resposta é sempre genérica (não revela cadastro). */
  async resendVerification(
    email?: string
  ): Promise<{ message: string; retryAfterSeconds?: number }> {
    return this.request<{ message: string; retryAfterSeconds?: number }>(
      "/auth/resend-verification",
      {
        method: "POST",
        body: JSON.stringify(email ? { email } : {}),
      }
    );
  }

  async updateProfile(data: {
    name?: string;
    email?: string;
    password: string;
  }): Promise<UserProfile> {
    return this.request<UserProfile>("/users/me", {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.request<{ message: string }>("/users/me/password", {
      method: "PATCH",
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  }

  async deleteAccount(password: string): Promise<void> {
    await this.request<{ message: string }>("/users/me", {
      method: "DELETE",
      body: JSON.stringify({ password }),
    });
  }

  async createRemediationPlan(data: {
    title: string;
    description?: string;
    vulnerabilityIds: string[];
    assignedToId?: string;
    dueDate?: string;
  }): Promise<RemediationPlan> {
    return this.request<RemediationPlan>("/remediation-plans", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async getRemediationPlans(): Promise<RemediationPlan[]> {
    return this.request<RemediationPlan[]>("/remediation-plans", undefined, GET_RETRIES);
  }

  async getRemediationPlan(id: string): Promise<RemediationPlan> {
    return this.request<RemediationPlan>(`/remediation-plans/${id}`, undefined, GET_RETRIES);
  }

  async updateRemediationPlan(
    id: string,
    data: { title?: string; description?: string; status?: string; dueDate?: string }
  ): Promise<RemediationPlan> {
    return this.request<RemediationPlan>(`/remediation-plans/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  }

  async updatePlanVulnerabilityStatus(
    planId: string,
    vulnId: string,
    data: { status: string; resolutionNote?: string }
  ): Promise<RemediationPlan> {
    return this.request<RemediationPlan>(
      `/remediation-plans/${planId}/vulnerabilities/${vulnId}`,
      {
        method: "PATCH",
        body: JSON.stringify(data),
      }
    );
  }

  async deleteRemediationPlan(id: string): Promise<void> {
    await this.request<{ message: string }>(`/remediation-plans/${id}`, {
      method: "DELETE",
    });
  }

  async getDomains(): Promise<DomainResponse[]> {
    return this.request<DomainResponse[]>("/domains", undefined, GET_RETRIES);
  }

  async createDomain(hostname: string): Promise<DomainResponse> {
    return this.request<DomainResponse>("/domains", {
      method: "POST",
      body: JSON.stringify({ hostname }),
    });
  }

  async verifyDomain(
    id: string,
    method: DomainVerificationMethod
  ): Promise<DomainResponse> {
    return this.request<DomainResponse>(`/domains/${id}/verify`, {
      method: "POST",
      body: JSON.stringify({ method }),
    });
  }

  async deleteDomain(id: string): Promise<{ message: string }> {
    return this.request<{ message: string }>(`/domains/${id}`, {
      method: "DELETE",
    });
  }

  
}

export const api = new ApiClient();

export type DomainVerificationMethod = "dns" | "file";
export type DomainVerificationStatus = "pending" | "verified" | "failed" | "expired";

export interface DomainInstructions {
  dns: {
    type: "TXT";
    name: string;
    value: string;
    apexName: string | null;
    note?: string;
  } | null;
  file: {
    path: string;
    url: string;
    content: string;
  };
}

export interface DomainResponse {
  id: string;
  hostname: string;
  method: DomainVerificationMethod | null;
  status: DomainVerificationStatus;
  verifiedAt: string | null;
  lastCheckedAt: string | null;
  expiresAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
  token: string;
  instructions: DomainInstructions;
}
