import type { VaultMetaEnvelope, VaultScope } from './types';

const MAGIC = new Uint8Array([0x4c, 0x56, 0x30, 0x31]); // "LV01"
const PBKDF2_ITERATIONS = 210_000;

export function randomBytes(length: number): Uint8Array {
  const buf = new Uint8Array(length);
  crypto.getRandomValues(buf);
  return buf;
}

export function randomId(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function newObjectKey(): string {
  return `obj/${randomId()}.enc`;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars (no 0/O/1/I)

export function generateRecoveryKey(): string {
  const bytes = randomBytes(24);
  const chars: string[] = [];
  for (let i = 0; i < 24; i++) {
    chars.push(RECOVERY_ALPHABET[bytes[i] & 31]);
  }
  return chars.join('').match(/.{1,4}/g)!.join('-');
}

export function normalizeRecoveryKey(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

async function deriveKek(secret: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function generateDek(): Promise<CryptoKey> {
  return crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

async function wrapDek(dek: CryptoKey, kek: CryptoKey): Promise<string> {
  const rawDek = new Uint8Array(await crypto.subtle.exportKey('raw', dek));
  const iv = randomBytes(12);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, kek, rawDek)
  );
  const combined = new Uint8Array(12 + ct.length);
  combined.set(iv, 0);
  combined.set(ct, 12);
  return toBase64(combined);
}

async function unwrapDek(wrappedB64: string, kek: CryptoKey): Promise<CryptoKey> {
  const combined = fromBase64(wrappedB64);
  if (combined.length < 28) {
    throw new Error('ข้อมูลกุญแจเสียหาย');
  }
  const iv = combined.subarray(0, 12);
  const ct = combined.subarray(12);
  const rawDek = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    kek,
    ct as BufferSource
  );
  return crypto.subtle.importKey(
    'raw',
    rawDek,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

export async function createVaultEnvelope(
  scope: VaultScope,
  password: string
): Promise<{ envelope: VaultMetaEnvelope; dek: CryptoKey; recoveryKey: string }> {
  const dek = await generateDek();
  const recoveryKey = generateRecoveryKey();
  const salt = randomBytes(16);
  const recoverySalt = randomBytes(16);

  const [pwKek, recKek] = await Promise.all([
    deriveKek(password, salt, PBKDF2_ITERATIONS),
    deriveKek(normalizeRecoveryKey(recoveryKey), recoverySalt, PBKDF2_ITERATIONS),
  ]);

  const [wrappedDekByPassword, wrappedDekByRecovery] = await Promise.all([
    wrapDek(dek, pwKek),
    wrapDek(dek, recKek),
  ]);

  const now = Date.now();
  const envelope: VaultMetaEnvelope = {
    version: 1,
    scope,
    iterations: PBKDF2_ITERATIONS,
    salt: toBase64(salt),
    wrappedDekByPassword,
    recoverySalt: toBase64(recoverySalt),
    wrappedDekByRecovery,
    createdAt: now,
    updatedAt: now,
  };

  return { envelope, dek, recoveryKey };
}

export async function unlockVaultWithPassword(
  envelope: VaultMetaEnvelope,
  password: string
): Promise<CryptoKey> {
  const salt = fromBase64(envelope.salt);
  const kek = await deriveKek(password, salt, envelope.iterations || PBKDF2_ITERATIONS);
  return unwrapDek(envelope.wrappedDekByPassword, kek);
}

export async function unlockVaultWithRecoveryKey(
  envelope: VaultMetaEnvelope,
  recoveryKeyInput: string
): Promise<CryptoKey> {
  const salt = fromBase64(envelope.recoverySalt);
  const norm = normalizeRecoveryKey(recoveryKeyInput);
  const kek = await deriveKek(norm, salt, envelope.iterations || PBKDF2_ITERATIONS);
  return unwrapDek(envelope.wrappedDekByRecovery, kek);
}

export async function rewrapVaultPassword(
  envelope: VaultMetaEnvelope,
  dek: CryptoKey,
  newPassword: string
): Promise<VaultMetaEnvelope> {
  const newSalt = randomBytes(16);
  const kek = await deriveKek(newPassword, newSalt, PBKDF2_ITERATIONS);
  const wrappedDekByPassword = await wrapDek(dek, kek);
  return {
    ...envelope,
    iterations: PBKDF2_ITERATIONS,
    salt: toBase64(newSalt),
    wrappedDekByPassword,
    updatedAt: Date.now(),
  };
}

export async function encryptBytes(dek: CryptoKey, plain: Uint8Array): Promise<Uint8Array> {
  const iv = randomBytes(12);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      dek,
      plain as BufferSource
    )
  );
  const out = new Uint8Array(4 + 12 + ct.length);
  out.set(MAGIC, 0);
  out.set(iv, 4);
  out.set(ct, 16);
  return out;
}

export async function decryptBytes(dek: CryptoKey, cipher: Uint8Array): Promise<Uint8Array> {
  if (
    cipher.length < 32 ||
    cipher[0] !== MAGIC[0] ||
    cipher[1] !== MAGIC[1] ||
    cipher[2] !== MAGIC[2] ||
    cipher[3] !== MAGIC[3]
  ) {
    throw new Error('รูปแบบไฟล์เข้ารหัสไม่ถูกต้อง');
  }
  const iv = cipher.subarray(4, 16);
  const ct = cipher.subarray(16);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    dek,
    ct as BufferSource
  );
  return new Uint8Array(plain);
}

export async function encryptJson<T>(dek: CryptoKey, data: T): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  return encryptBytes(dek, bytes);
}

export async function decryptJson<T>(dek: CryptoKey, cipher: Uint8Array): Promise<T> {
  const plain = await decryptBytes(dek, cipher);
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}
