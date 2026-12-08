import { createHmac, generateKeyPairSync, createVerify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { verifyWebhookSignature } = await import("@/lib/github/signature");
const { createAppJwt } = await import("@/lib/github/client");

describe("verifyWebhookSignature", () => {
  const secret = "segredo-de-teste-123456";
  const body = JSON.stringify({ hello: "mundo" });
  const sign = (b: string, s = secret) => `sha256=${createHmac("sha256", s).update(b).digest("hex")}`;

  it("aceita assinatura válida", () => {
    expect(verifyWebhookSignature(body, sign(body), secret)).toBe(true);
  });

  it("recusa corpo alterado, segredo errado, header ausente ou malformado", () => {
    expect(verifyWebhookSignature(body + " ", sign(body), secret)).toBe(false);
    expect(verifyWebhookSignature(body, sign(body, "outro-segredo-qualquer"), secret)).toBe(false);
    expect(verifyWebhookSignature(body, null, secret)).toBe(false);
    expect(verifyWebhookSignature(body, "sha1=abc", secret)).toBe(false);
    expect(verifyWebhookSignature(body, "sha256=curto", secret)).toBe(false);
  });
});

describe("createAppJwt", () => {
  it("gera JWT RS256 válido com iss e janela de expiração", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
    const now = 1_800_000_000;
    const jwt = createAppJwt("12345", pem, now);
    const [header, payload, signature] = jwt.split(".");

    expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
    expect(JSON.parse(Buffer.from(payload, "base64url").toString())).toEqual({ iat: now - 60, exp: now + 540, iss: "12345" });
    const valid = createVerify("RSA-SHA256").update(`${header}.${payload}`).verify(publicKey, Buffer.from(signature, "base64url"));
    expect(valid).toBe(true);
  });
});
