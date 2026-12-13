import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { isPrivateAddress } = await import("@/lib/net/ip");
const { assertSafeUrl, safeFetch, UnsafeUrlError } = await import("@/lib/net/safe-fetch");

describe("isPrivateAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.0.10",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1%eth0",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "64:ff9b::a00:1",
    "2001:db8::1",
    "::ffff:a00:1", // 10.0.0.1 em hex, forma normalizada pelo WHATWG URL
    "::ffff:7f00:1",
    "2002:7f00:1::1", // 6to4 de 127.0.0.1
    "não-é-ip",
  ])("bloqueia %s", (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "76.76.21.21", "2606:4700::1111", "::ffff:8.8.8.8", "::ffff:808:808", "2001:4860:4860::8888"])("permite %s", (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe("assertSafeUrl", () => {
  it("aceita https público", () => {
    expect(assertSafeUrl("https://meu-app.vercel.app/").hostname).toBe("meu-app.vercel.app");
    expect(assertSafeUrl("https://exemplo.com:443/x").pathname).toBe("/x");
  });

  it.each([
    ["http://exemplo.com", "https"],
    ["ftp://exemplo.com", "https"],
    ["https://user:senha@exemplo.com", "credenciais"],
    ["https://exemplo.com:8443", "porta"],
    ["https://localhost", "interno"],
    ["https://api.localhost", "interno"],
    ["https://metadata.google.internal", "interno"],
    ["https://impressora.local", "interno"],
    ["https://127.0.0.1", "privado"],
    ["https://2130706433", "privado"], // 127.0.0.1 em decimal
    ["https://0x7f.1", "privado"],
    ["https://169.254.169.254/latest/meta-data", "privado"],
    ["https://[::1]", "privado"],
    ["https://[::ffff:10.0.0.1]", "privado"],
    ["não é url", "inválida"],
  ])("recusa %s", (url, motivo) => {
    expect(() => assertSafeUrl(url)).toThrow(UnsafeUrlError);
    expect(() => assertSafeUrl(url)).toThrow(new RegExp(motivo, "i"));
  });

  it("safeFetch recusa destino privado antes de abrir conexão", async () => {
    await expect(safeFetch("https://10.0.0.1/")).rejects.toBeInstanceOf(UnsafeUrlError);
  });
});
