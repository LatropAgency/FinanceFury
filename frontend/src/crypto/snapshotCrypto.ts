/**
 * Snapshot crypto: AES-256-GCM + key management.
 *
 * Threat model (honest): the key lives in localStorage — encryption protects the
 * DRIVE-SIDE copy only (Drive-account compromise, Google-side breach, accidental
 * sharing). It does NOT protect against same-origin XSS or device theft. Real XSS
 * controls are CSP + dependency hygiene. Losing localStorage (browser reinstall /
 * profile wipe) loses every snapshot unless the user stored the exported key.
 */

const KEY_STORAGE_KEY = "capital.encryption.key"; // base64(32 bytes)
const KEY_META_PREFIX = "capital.key.";

export interface KeyMaterial {
  keyB64: string;
  fingerprint: string; // sha256(key)[0:16] hex — stored in snapshot appProperties
}

function b64encode(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function b64decode(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function loadKey(keyB64: string): Promise<CryptoKey> {
  const raw = b64decode(keyB64);
  if (raw.length !== 32) throw new Error("Encryption key must be 256 bits");
  return crypto.subtle.importKey("raw", raw as BufferSource, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function generateKey(): Promise<KeyMaterial> {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const keyB64 = b64encode(raw);
  const fingerprint = await keyFingerprint(keyB64);
  return { keyB64, fingerprint };
}

export async function keyFingerprint(keyB64: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", b64decode(keyB64) as BufferSource);
  return Array.from(new Uint8Array(digest).slice(0, 8))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function hasStoredKey(): boolean {
  return localStorage.getItem(KEY_STORAGE_KEY) !== null;
}

export function getStoredKey(): string | null {
  return localStorage.getItem(KEY_STORAGE_KEY);
}

export async function storeKey(keyB64: string): Promise<void> {
  const fingerprint = await keyFingerprint(keyB64);
  localStorage.setItem(KEY_STORAGE_KEY, keyB64);
  localStorage.setItem(`${KEY_META_PREFIX}fingerprint`, fingerprint);
}

export function storedKeyFingerprint(): string | null {
  return localStorage.getItem(`${KEY_META_PREFIX}fingerprint`);
}

/** User-facing export: base64 key shown once for offline storage. */
export function exportKey(): string {
  const key = getStoredKey();
  if (!key) throw new Error("No encryption key on this device");
  return key;
}

/** User-facing import on a new device. Validates + stores. */
export async function importKey(keyB64: string): Promise<void> {
  const trimmed = keyB64.trim();
  await loadKey(trimmed); // throws on invalid length/base64
  await storeKey(trimmed);
}

/** Fresh 96-bit nonce per snapshot — NEVER reuse. AAD binds filename+timestamp. */
export interface EncryptedBlob {
  ivB64: string;
  tagB64: string;
  ciphertextB64: string;
}

export async function encryptSnapshot(
  plaintext: string,
  aad: string,
  keyB64?: string,
): Promise<EncryptedBlob> {
  const key = await loadKey(keyB64 ?? getStoredKey() ?? "");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource, additionalData: new TextEncoder().encode(aad) as BufferSource, tagLength: 128 },
    key,
    new TextEncoder().encode(plaintext) as BufferSource,
  );
  const buf = new Uint8Array(encrypted);
  // WebCrypto appends the 16-byte tag to the ciphertext.
  const ciphertext = buf.slice(0, buf.length - 16);
  const tag = buf.slice(buf.length - 16);
  return { ivB64: b64encode(iv), tagB64: b64encode(tag), ciphertextB64: b64encode(ciphertext) };
}

export async function decryptSnapshot(blob: EncryptedBlob, aad: string, keyB64?: string): Promise<string> {
  const key = await loadKey(keyB64 ?? getStoredKey() ?? "");
  const ciphertext = b64decode(blob.ciphertextB64);
  const combined = new Uint8Array(ciphertext.length + 16);
  combined.set(ciphertext, 0);
  combined.set(b64decode(blob.tagB64), ciphertext.length);
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64decode(blob.ivB64) as BufferSource, additionalData: new TextEncoder().encode(aad) as BufferSource, tagLength: 128 },
    key,
    combined as BufferSource,
  );
  return new TextDecoder().decode(decrypted);
}