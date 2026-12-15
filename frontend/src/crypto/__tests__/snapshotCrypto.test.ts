/**
 * P3 gate: AES-256-GCM snapshot crypto round-trip + key management.
 * Data-loss path: encrypt/decrypt mismatch here means silently lost backups.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  generateKey,
  keyFingerprint,
  hasStoredKey,
  getStoredKey,
  storeKey,
  storedKeyFingerprint,
  exportKey,
  importKey,
  encryptSnapshot,
  decryptSnapshot,
} from "../snapshotCrypto";

function stubLocalStorage(): void {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  });
}

function b64Bytes(b64: string): number {
  return atob(b64).length;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("generateKey / keyFingerprint", () => {
  it("generates a 256-bit key with a 16-hex-char fingerprint", async () => {
    const { keyB64, fingerprint } = await generateKey();
    expect(b64Bytes(keyB64)).toBe(32);
    expect(fingerprint).toMatch(/^[0-9a-f]{16}$/);
  });

  it("fingerprint is deterministic for the same key", async () => {
    const { keyB64, fingerprint } = await generateKey();
    expect(await keyFingerprint(keyB64)).toBe(fingerprint);
  });

  it("different keys produce different fingerprints", async () => {
    const a = await generateKey();
    const b = await generateKey();
    expect(a.fingerprint).not.toBe(b.fingerprint);
  });
});

describe("encryptSnapshot / decryptSnapshot round-trip", () => {
  it("decrypts back to the exact plaintext", async () => {
    const { keyB64 } = await generateKey();
    const plaintext = JSON.stringify({ version: 1, accounts: [{ id: "a1" }], note: "юникод ✓" });
    const blob = await encryptSnapshot(plaintext, "file.enc|2026-12-15T00:00:00Z", keyB64);
    const restored = await decryptSnapshot(blob, "file.enc|2026-12-15T00:00:00Z", keyB64);
    expect(restored).toBe(plaintext);
  });

  it("uses a fresh IV per encryption (nonce never reused)", async () => {
    const { keyB64 } = await generateKey();
    const a = await encryptSnapshot("same", "aad", keyB64);
    const b = await encryptSnapshot("same", "aad", keyB64);
    expect(a.ivB64).not.toBe(b.ivB64);
    expect(a.ciphertextB64).not.toBe(b.ciphertextB64);
  });

  it("fails with the wrong key", async () => {
    const { keyB64 } = await generateKey();
    const other = await generateKey();
    const blob = await encryptSnapshot("secret", "aad", keyB64);
    await expect(decryptSnapshot(blob, "aad", other.keyB64)).rejects.toThrow();
  });

  it("fails when AAD does not match (file renamed/rolled back)", async () => {
    const { keyB64 } = await generateKey();
    const blob = await encryptSnapshot("secret", "name1|t1", keyB64);
    await expect(decryptSnapshot(blob, "name2|t1", keyB64)).rejects.toThrow();
  });

  it("fails when ciphertext is tampered", async () => {
    const { keyB64 } = await generateKey();
    const blob = await encryptSnapshot("secret", "aad", keyB64);
    const bytes = Uint8Array.from(atob(blob.ciphertextB64), (c) => c.charCodeAt(0));
    bytes[0] ^= 0xff;
    let tampered = "";
    for (const b of bytes) tampered += String.fromCharCode(b);
    await expect(
      decryptSnapshot({ ...blob, ciphertextB64: btoa(tampered) }, "aad", keyB64),
    ).rejects.toThrow();
  });

  it("rejects a key that is not 256 bits", async () => {
    const short = btoa("too-short");
    const blob = await (async () => {
      const { keyB64 } = await generateKey();
      return encryptSnapshot("x", "aad", keyB64);
    })();
    await expect(decryptSnapshot(blob, "aad", short)).rejects.toThrow("Encryption key must be 256 bits");
  });
});

describe("key storage (export/import)", () => {
  it("storeKey persists key + fingerprint; hasStoredKey/getStoredKey read them", async () => {
    stubLocalStorage();
    expect(hasStoredKey()).toBe(false);
    expect(getStoredKey()).toBeNull();
    const { keyB64, fingerprint } = await generateKey();
    await storeKey(keyB64);
    expect(hasStoredKey()).toBe(true);
    expect(getStoredKey()).toBe(keyB64);
    expect(storedKeyFingerprint()).toBe(fingerprint);
  });

  it("exportKey throws when no key is stored", () => {
    stubLocalStorage();
    expect(() => exportKey()).toThrow("No encryption key on this device");
  });

  it("importKey validates then stores; export returns the same key", async () => {
    stubLocalStorage();
    const { keyB64, fingerprint } = await generateKey();
    await importKey(keyB64);
    expect(getStoredKey()).toBe(keyB64);
    expect(storedKeyFingerprint()).toBe(fingerprint);
    expect(exportKey()).toBe(keyB64);
  });

  it("importKey rejects a key that is not 256 bits without storing it", async () => {
    stubLocalStorage();
    await expect(importKey(btoa("too short"))).rejects.toThrow("Encryption key must be 256 bits");
    expect(hasStoredKey()).toBe(false);
  });

  it("importKey rejects malformed base64 without storing it", async () => {
    stubLocalStorage();
    await expect(importKey("not-valid-base64!!")).rejects.toThrow();
    expect(hasStoredKey()).toBe(false);
  });

  it("encrypt/decrypt fall back to the stored key when none is passed", async () => {
    stubLocalStorage();
    const { keyB64 } = await generateKey();
    await storeKey(keyB64);
    const blob = await encryptSnapshot("payload", "aad");
    expect(await decryptSnapshot(blob, "aad")).toBe("payload");
  });
});
