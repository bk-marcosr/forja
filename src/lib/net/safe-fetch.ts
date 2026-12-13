import "server-only";
import { lookup } from "node:dns";
import { Agent, fetch as undiciFetch } from "undici";
import { isPrivateAddress } from "./ip";

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

export type SafeResponse = {
  status: number;
  url: string;
  headers: Record<string, string>;
  body: string;
  truncated: boolean;
  durationMs: number;
};

export type SafeFetchOptions = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
};

/**
 * Agent que valida o IP no momento da conexão (resolve + checa + conecta no mesmo IP),
 * o que fecha a brecha de DNS rebinding entre validação e conexão.
 */
const agent = new Agent({
  connect: {
    lookup(hostname, options, callback) {
      lookup(hostname, { ...options, all: true }, (error, addresses) => {
        if (error) return callback(error, []);
        const list = Array.isArray(addresses) ? addresses : [{ address: addresses as unknown as string, family: 4 }];
        const blocked = list.find((a) => isPrivateAddress(a.address));
        if (blocked || list.length === 0) {
          return callback(new UnsafeUrlError(`Destino não permitido: ${hostname}`), []);
        }
        callback(null, list);
      });
    },
  },
  headersTimeout: 15_000,
  bodyTimeout: 15_000,
});

export function assertSafeUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError("URL inválida.");
  }
  if (url.protocol !== "https:") throw new UnsafeUrlError("Só URLs https são permitidas.");
  if (url.username || url.password) throw new UnsafeUrlError("URL com credenciais não é permitida.");
  if (url.port && url.port !== "443") throw new UnsafeUrlError("Só a porta 443 é permitida.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) {
    throw new UnsafeUrlError("Host interno não é permitido.");
  }
  if (/^[\d.]+$/.test(host) || host.includes(":")) {
    if (isPrivateAddress(host)) throw new UnsafeUrlError("Endereço privado não é permitido.");
  }
  return url;
}

/** fetch para URLs de terceiros (deploy do usuário): https, IP público, redirects revalidados, corpo limitado. */
export async function safeFetch(rawUrl: string, options: SafeFetchOptions = {}): Promise<SafeResponse> {
  const { method = "GET", headers = {}, body, timeoutMs = 15_000, maxBytes = 512 * 1024, maxRedirects = 3 } = options;
  const started = Date.now();
  let current = assertSafeUrl(rawUrl);

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await undiciFetch(current, {
      method: hop === 0 ? method : "GET",
      headers: { "User-Agent": "forja-validator/1.0", ...headers },
      body: hop === 0 ? body : undefined,
      redirect: "manual",
      dispatcher: agent,
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      await res.body?.cancel();
      current = assertSafeUrl(new URL(res.headers.get("location")!, current).toString());
      continue;
    }

    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    let truncated = false;
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          truncated = true;
          chunks.push(value.subarray(0, value.byteLength - (size - maxBytes)));
          await reader.cancel();
          break;
        }
        chunks.push(value);
      }
    }
    const text = new TextDecoder().decode(Buffer.concat(chunks));
    return {
      status: res.status,
      url: current.toString(),
      headers: Object.fromEntries(res.headers.entries()),
      body: text,
      truncated,
      durationMs: Date.now() - started,
    };
  }
  throw new UnsafeUrlError("Redirecionamentos demais.");
}
