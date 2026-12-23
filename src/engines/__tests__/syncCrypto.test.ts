import { describe, expect, it } from "vitest";
import { decryptPayload, deriveTopicId, E2EE_PREFIX, encryptPayload, sha256Hex } from "../syncCrypto";

const ROOM = "TABLE-TEST1";
const PIN = "1234";
const SECRET = "AbCdEfGhIjKlMnOpQrStUv";

describe("syncCrypto", () => {
  it("round-trips plaintext through AES-256-GCM", async () => {
    const plaintext = JSON.stringify({ type: "utterance", text: "Hello everyone" });
    const encrypted = await encryptPayload(plaintext, ROOM, PIN);
    expect(encrypted.startsWith(E2EE_PREFIX)).toBe(true);
    expect(encrypted).not.toContain("Hello everyone");
    const decrypted = await decryptPayload(encrypted, ROOM, PIN);
    expect(decrypted).toBe(plaintext);
  });

  it("uses a unique IV per encryption", async () => {
    const a = await encryptPayload("same message", ROOM, PIN);
    const b = await encryptPayload("same message", ROOM, PIN);
    expect(a).not.toBe(b);
    expect(await decryptPayload(a, ROOM, PIN)).toBe("same message");
    expect(await decryptPayload(b, ROOM, PIN)).toBe("same message");
  });

  it("rejects decryption with a wrong PIN", async () => {
    const encrypted = await encryptPayload("secret speech", ROOM, PIN);
    expect(await decryptPayload(encrypted, ROOM, "9999")).toBeNull();
  });

  it("rejects tampered ciphertext", async () => {
    const encrypted = await encryptPayload("secret speech", ROOM, PIN);
    const b64 = encrypted.slice(E2EE_PREFIX.length);
    const tamperedChar = b64.endsWith("A") ? "B" : "A";
    const tampered = E2EE_PREFIX + b64.slice(0, -1) + tamperedChar;
    expect(await decryptPayload(tampered, ROOM, PIN)).toBeNull();
  });

  it("passes through legacy plaintext payloads without the prefix", async () => {
    const legacy = JSON.stringify({ type: "join", senderName: "Alice" });
    expect(await decryptPayload(legacy, ROOM, PIN)).toBe(legacy);
  });

  it("falls back to plaintext when Web Crypto subtle is unavailable", async () => {
    const origCrypto = globalThis.crypto;
    Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true, writable: true });
    try {
      expect(await encryptPayload("plain fallback", ROOM, PIN)).toBe("plain fallback");
    } finally {
      Object.defineProperty(globalThis, "crypto", { value: origCrypto, configurable: true, writable: true });
    }
  });

  it("computes correct SHA-256 hex digests across empty, short, and multi-block inputs", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex("The quick brown fox jumps over the lazy dog")).toBe(
      "d7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592"
    );
    expect(sha256Hex("a".repeat(64))).toBe("ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb");
  });

  it("derives opaque topic IDs that exclude room, pin, and secret when secret is provided", () => {
    expect(deriveTopicId("TABLE-H7K2M9", "1234")).toBe("vb-tableh7k2m9-1234");

    const opaque = deriveTopicId("TABLE-H7K2M9", "1234", SECRET);
    expect(opaque).toMatch(/^vb-[0-9a-f]{32}$/);
    expect(opaque.toLowerCase()).not.toContain("table");
    expect(opaque.toLowerCase()).not.toContain("h7k2m9");
    expect(opaque).not.toContain("1234");
    expect(opaque).not.toContain(SECRET);
    expect(opaque).not.toContain(SECRET.toLowerCase());

    expect(deriveTopicId("OTHER-ROOM", "9999", SECRET)).toBe(opaque);
    expect(deriveTopicId("TABLE-H7K2M9", "1234", "DifferentSecretValue1234")).not.toBe(opaque);
  });

  it("round-trips v2 secret-based encryption and rejects wrong or missing secret", async () => {
    const plaintext = JSON.stringify({ type: "utterance", text: "Private family dinner" });
    const encrypted = await encryptPayload(plaintext, ROOM, PIN, SECRET);
    expect(encrypted.startsWith(E2EE_PREFIX)).toBe(true);
    expect(encrypted).not.toContain("Private family dinner");

    expect(await decryptPayload(encrypted, ROOM, PIN, SECRET)).toBe(plaintext);
    expect(await decryptPayload(encrypted, "OTHER-ROOM", "9999", SECRET)).toBe(plaintext);
    expect(await decryptPayload(encrypted, ROOM, PIN, "WrongSecretKey12345678")).toBeNull();
    expect(await decryptPayload(encrypted, ROOM, PIN)).toBeNull();

    const v1Encrypted = await encryptPayload(plaintext, ROOM, PIN);
    expect(await decryptPayload(v1Encrypted, ROOM, PIN, SECRET)).toBeNull();
  });
});
