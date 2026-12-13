import "server-only";
import { createSign } from "node:crypto";
import { requireGithubEnv } from "./env";

const API = "https://api.github.com";
const API_VERSION = "2022-11-28";

export class GithubApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "GithubApiError";
  }
  /** 5xx, 429 e rate limit (403 com header) valem retry. */
  get retryable(): boolean {
    return this.status >= 500 || this.status === 429 || this.status === 403;
  }
}

function base64url(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

/** JWT RS256 do App (válido por 9 min, com 60 s de folga para relógio). */
export function createAppJwt(appId: string, privateKey: string, now = Math.floor(Date.now() / 1000)): string {
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({ iat: now - 60, exp: now + 9 * 60, iss: appId }));
  const signature = createSign("RSA-SHA256").update(`${header}.${payload}`).sign(privateKey);
  return `${header}.${payload}.${base64url(signature)}`;
}

async function request<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path.startsWith("http") ? path : `${API}${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": API_VERSION,
      "User-Agent": "forja-app",
      ...init.headers,
    },
    signal: init.signal ?? AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new GithubApiError(`GitHub ${init.method ?? "GET"} ${path} -> ${res.status}: ${body.slice(0, 300)}`, res.status);
  }
  return (await res.json()) as T;
}

export function appRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const env = requireGithubEnv();
  return request<T>(path, createAppJwt(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY), init);
}

// Cache em memória por instância; tokens de instalação valem 1 h.
const tokenCache = new Map<number, { token: string; expiresAt: number }>();

export async function installationToken(installationId: number): Promise<string> {
  const cached = tokenCache.get(installationId);
  if (cached && cached.expiresAt - Date.now() > 5 * 60_000) return cached.token;

  const data = await appRequest<{ token: string; expires_at: string }>(
    `/app/installations/${installationId}/access_tokens`,
    { method: "POST" },
  );
  tokenCache.set(installationId, { token: data.token, expiresAt: Date.parse(data.expires_at) });
  return data.token;
}

export async function installationRequest<T>(installationId: number, path: string, init?: RequestInit): Promise<T> {
  return request<T>(path, await installationToken(installationId), init);
}

/** Baixa um binário (zip de artifact ou zipball) com teto de tamanho. O GitHub responde 302 para storage assinado. */
export async function installationDownload(installationId: number, path: string, maxBytes: number): Promise<Uint8Array> {
  const token = await installationToken(installationId);
  const res = await fetch(`${API}${path}`, {
    headers: { Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": API_VERSION, "User-Agent": "forja-app" },
    redirect: "follow",
    signal: AbortSignal.timeout(60_000),
    cache: "no-store",
  });
  if (!res.ok) throw new GithubApiError(`GitHub download ${path} -> ${res.status}`, res.status);
  const length = Number(res.headers.get("content-length") ?? 0);
  if (length > maxBytes) {
    await res.body?.cancel();
    throw new GithubApiError(`Download grande demais (${length} bytes)`, 413);
  }
  // zipball vem sem content-length: lê em streaming e aborta ao passar do limite.
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new GithubApiError(`Download grande demais (> ${maxBytes} bytes)`, 413);
    }
    chunks.push(value);
  }
  const buffer = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return buffer;
}

// ---------------------------------------------------------------------------
// Tipos mínimos das respostas usadas
// ---------------------------------------------------------------------------
export type InstallationInfo = { id: number; account: { login: string; type: string } | null };
export type InstallationRepo = { id: number; full_name: string; default_branch: string; private: boolean; html_url: string };
export type Artifact = { id: number; name: string; size_in_bytes: number; expired: boolean };

export async function getInstallation(installationId: number): Promise<InstallationInfo> {
  return appRequest<InstallationInfo>(`/app/installations/${installationId}`);
}

export async function listInstallationRepos(installationId: number): Promise<InstallationRepo[]> {
  const repos: InstallationRepo[] = [];
  for (let page = 1; page <= 10; page++) {
    const data = await installationRequest<{ repositories: InstallationRepo[]; total_count: number }>(
      installationId,
      `/installation/repositories?per_page=100&page=${page}`,
    );
    repos.push(...data.repositories);
    if (repos.length >= data.total_count || data.repositories.length === 0) break;
  }
  return repos;
}
