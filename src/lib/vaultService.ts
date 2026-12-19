import { zipSync } from 'fflate';
import {
  createVaultEnvelope,
  decryptBytes,
  decryptJson,
  encryptBytes,
  encryptJson,
  newObjectKey,
  randomId,
  rewrapVaultPassword,
  unlockVaultWithPassword,
  unlockVaultWithRecoveryKey,
} from './crypto';
import { processImageForUpload } from './imageProcess';
import { EncryptedThumbCache, type StorageBackend } from './storage';
import {
  createEmptyIndex,
  type MusicItem,
  type PhotoItem,
  type VaultIndex,
  type VaultMetaEnvelope,
  type VaultScope,
} from './types';

export function metaKeyFor(scope: VaultScope): string {
  return scope === 'normal' ? 'vault-meta.json' : 'hidden-meta.json';
}

export function indexKeyFor(scope: VaultScope): string {
  return scope === 'normal' ? 'index.enc' : 'hidden-index.enc';
}

export const thumbCache = new EncryptedThumbCache();

export async function loadVaultMeta(
  backend: StorageBackend,
  scope: VaultScope
): Promise<VaultMetaEnvelope | null> {
  const bytes = await backend.getObject(metaKeyFor(scope));
  if (!bytes) return null;
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as VaultMetaEnvelope;
  } catch {
    return null;
  }
}

export async function saveVaultMeta(
  backend: StorageBackend,
  scope: VaultScope,
  meta: VaultMetaEnvelope
): Promise<void> {
  const bytes = new TextEncoder().encode(JSON.stringify(meta));
  await backend.putObject(metaKeyFor(scope), bytes);
}

export async function setupNewVault(
  backend: StorageBackend,
  scope: VaultScope,
  password: string
): Promise<{ meta: VaultMetaEnvelope; dek: CryptoKey; index: VaultIndex; recoveryKey: string }> {
  const { envelope, dek, recoveryKey } = await createVaultEnvelope(scope, password);
  const index = createEmptyIndex();
  if (scope === 'normal') {
    index.folders = [
      { id: randomId(), name: 'ความทรงจำทั่วไป', createdAt: Date.now() },
      { id: randomId(), name: 'ทริปและสถานที่', createdAt: Date.now() + 1 },
    ];
  } else {
    index.folders = [{ id: randomId(), name: 'คลังส่วนตัวพิเศษ', createdAt: Date.now() }];
  }
  await saveVaultMeta(backend, scope, envelope);
  await saveVaultIndex(backend, scope, dek, index);
  return { meta: envelope, dek, index, recoveryKey };
}

export async function unlockVault(
  backend: StorageBackend,
  scope: VaultScope,
  password: string
): Promise<{ meta: VaultMetaEnvelope; dek: CryptoKey; index: VaultIndex }> {
  const meta = await loadVaultMeta(backend, scope);
  if (!meta) throw new Error('ยังไม่ได้สร้างคลังนี้');
  const dek = await unlockVaultWithPassword(meta, password);
  const index = await loadVaultIndex(backend, scope, dek);
  return { meta, dek, index };
}

export async function recoverVaultAndResetPassword(
  backend: StorageBackend,
  scope: VaultScope,
  recoveryKey: string,
  newPassword: string
): Promise<{ meta: VaultMetaEnvelope; dek: CryptoKey; index: VaultIndex }> {
  const meta = await loadVaultMeta(backend, scope);
  if (!meta) throw new Error('ไม่พบข้อมูลคลัง');
  const dek = await unlockVaultWithRecoveryKey(meta, recoveryKey);
  const updatedMeta = await rewrapVaultPassword(meta, dek, newPassword);
  await saveVaultMeta(backend, scope, updatedMeta);
  const index = await loadVaultIndex(backend, scope, dek);
  return { meta: updatedMeta, dek, index };
}

export async function loadVaultIndex(
  backend: StorageBackend,
  scope: VaultScope,
  dek: CryptoKey
): Promise<VaultIndex> {
  const cipher = await backend.getObject(indexKeyFor(scope));
  if (!cipher) return createEmptyIndex();
  const idx = await decryptJson<VaultIndex>(dek, cipher);
  return {
    version: 1,
    updatedAt: idx.updatedAt || Date.now(),
    folders: Array.isArray(idx.folders) ? idx.folders : [],
    photos: Array.isArray(idx.photos) ? idx.photos : [],
    music: Array.isArray(idx.music) ? idx.music : [],
  };
}

export async function saveVaultIndex(
  backend: StorageBackend,
  scope: VaultScope,
  dek: CryptoKey,
  index: VaultIndex
): Promise<void> {
  const toSave: VaultIndex = { ...index, updatedAt: Date.now() };
  const cipher = await encryptJson(dek, toSave);
  await backend.putObject(indexKeyFor(scope), cipher);
}

export async function uploadEncryptedPhoto(
  backend: StorageBackend,
  dek: CryptoKey,
  file: File,
  folderId: string | null,
  options: { compressWebp: boolean; stripExif: boolean },
  onStage?: (stage: 'processing' | 'encrypting' | 'uploading') => void
): Promise<PhotoItem> {
  onStage?.('processing');
  const processed = await processImageForUpload(file, options);

  onStage?.('encrypting');
  const [encFull, encThumb] = await Promise.all([
    encryptBytes(dek, processed.fullBytes),
    encryptBytes(dek, processed.thumbBytes),
  ]);

  const objKey = newObjectKey();
  const thumbKey = newObjectKey();

  onStage?.('uploading');
  await Promise.all([
    backend.putObject(objKey, encFull),
    backend.putObject(thumbKey, encThumb),
  ]);

  // Cache encrypted thumbnail locally
  await thumbCache.set(thumbKey, encThumb);

  const cleanTitle = file.name.replace(/\.[^.]+$/, '') || 'รูปภาพใหม่';
  return {
    id: randomId(),
    title: cleanTitle,
    folderId,
    objKey,
    thumbKey,
    mimeType: processed.fullMime,
    size: processed.fullBytes.byteLength,
    thumbSize: processed.thumbBytes.byteLength,
    width: processed.width,
    height: processed.height,
    createdAt: Date.now(),
    favorite: false,
    tags: [],
    note: '',
    trashedAt: null,
    strippedExif: processed.strippedExif,
    compressed: processed.compressed,
  };
}

export async function loadDecryptedThumbUrl(
  backend: StorageBackend,
  dek: CryptoKey,
  photo: PhotoItem
): Promise<string> {
  let cipher = await thumbCache.get(photo.thumbKey);
  if (!cipher) {
    cipher = await backend.getObject(photo.thumbKey);
    if (!cipher) throw new Error('ไม่พบภาพย่อ');
    await thumbCache.set(photo.thumbKey, cipher);
  }
  const plain = await decryptBytes(dek, cipher);
  const blob = new Blob([plain as BlobPart], { type: 'image/webp' });
  return URL.createObjectURL(blob);
}

export async function loadDecryptedFullBytes(
  backend: StorageBackend,
  dek: CryptoKey,
  photo: PhotoItem
): Promise<Uint8Array> {
  const cipher = await backend.getObject(photo.objKey);
  if (!cipher) throw new Error('ไม่พบไฟล์ภาพต้นฉบับ');
  return decryptBytes(dek, cipher);
}

export async function loadDecryptedFullUrl(
  backend: StorageBackend,
  dek: CryptoKey,
  photo: PhotoItem
): Promise<string> {
  const plain = await loadDecryptedFullBytes(backend, dek, photo);
  const blob = new Blob([plain as BlobPart], { type: photo.mimeType || 'image/jpeg' });
  return URL.createObjectURL(blob);
}

/**
 * True cross-vault transfer: decrypts full image & thumbnail with source DEK,
 * re-encrypts with target DEK under brand-new random UUID keys, and deletes old objects!
 */
export async function transferPhotoBetweenVaults(
  backend: StorageBackend,
  photo: PhotoItem,
  sourceDek: CryptoKey,
  targetDek: CryptoKey,
  targetFolderId: string | null
): Promise<PhotoItem> {
  const [cipherFull, cipherThumb] = await Promise.all([
    backend.getObject(photo.objKey),
    backend.getObject(photo.thumbKey),
  ]);
  if (!cipherFull || !cipherThumb) {
    throw new Error('ไม่พบไฟล์ต้นฉบับสำหรับย้ายคลัง');
  }
  const [plainFull, plainThumb] = await Promise.all([
    decryptBytes(sourceDek, cipherFull),
    decryptBytes(sourceDek, cipherThumb),
  ]);
  const [newEncFull, newEncThumb] = await Promise.all([
    encryptBytes(targetDek, plainFull),
    encryptBytes(targetDek, plainThumb),
  ]);

  const newObjKey = newObjectKey();
  const newThumbKey = newObjectKey();
  await Promise.all([
    backend.putObject(newObjKey, newEncFull),
    backend.putObject(newThumbKey, newEncThumb),
  ]);
  await thumbCache.set(newThumbKey, newEncThumb);

  // Delete old encrypted objects from storage & cache
  await Promise.all([
    backend.deleteObject(photo.objKey),
    backend.deleteObject(photo.thumbKey),
    thumbCache.remove(photo.thumbKey),
  ]);

  return {
    ...photo,
    id: randomId(),
    folderId: targetFolderId,
    objKey: newObjKey,
    thumbKey: newThumbKey,
    trashedAt: null,
  };
}

export async function uploadEncryptedMusic(
  backend: StorageBackend,
  dek: CryptoKey,
  file: File
): Promise<MusicItem> {
  const plain = new Uint8Array(await file.arrayBuffer());
  const cipher = await encryptBytes(dek, plain);
  const objKey = newObjectKey();
  await backend.putObject(objKey, cipher);
  const cleanTitle = file.name.replace(/\.[^.]+$/, '') || 'เพลงส่วนตัว';
  return {
    id: randomId(),
    title: cleanTitle,
    objKey,
    mimeType: file.type || 'audio/mpeg',
    size: plain.byteLength,
    createdAt: Date.now(),
  };
}

export async function loadDecryptedMusicBlob(
  backend: StorageBackend,
  dek: CryptoKey,
  track: MusicItem
): Promise<Blob> {
  const cipher = await backend.getObject(track.objKey);
  if (!cipher) throw new Error('ไม่พบไฟล์เพลง');
  const plain = await decryptBytes(dek, cipher);
  return new Blob([plain as BlobPart], { type: track.mimeType || 'audio/mpeg' });
}

export function extFromMime(mime: string): string {
  if (mime.includes('png')) return 'png';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('gif')) return 'gif';
  return 'jpg';
}

export async function exportPhotosAsZip(
  backend: StorageBackend,
  dek: CryptoKey,
  photos: PhotoItem[],
  zipFileName: string
): Promise<void> {
  const files: Record<string, Uint8Array> = {};
  const usedNames = new Set<string>();

  for (const photo of photos) {
    const bytes = await loadDecryptedFullBytes(backend, dek, photo);
    const ext = extFromMime(photo.mimeType);
    const safeBase = (photo.title || 'photo').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
    let name = `${safeBase}.${ext}`;
    let n = 1;
    while (usedNames.has(name)) {
      name = `${safeBase}_${n++}.${ext}`;
    }
    usedNames.add(name);
    files[name] = bytes;
  }

  const zipped = zipSync(files, { level: 0 }); // images are already compressed
  const blob = new Blob([zipped as BlobPart], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = zipFileName.endsWith('.zip') ? zipFileName : `${zipFileName}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function downloadRecoveryKitTxt(scope: VaultScope, recoveryKey: string): void {
  const label = scope === 'normal' ? 'คลังแกลเลอรีหลัก (Normal Vault)' : 'ห้องลับเข้ารหัสชั้นที่ 2 (Hidden Vault)';
  const content = [
    '========================================',
    'Luna Vault — ชุดรหัสกู้คืน (Recovery Kit)',
    '========================================',
    `ประเภทคลัง: ${label}`,
    `วันที่สร้าง: ${new Date().toLocaleString('th-TH')}`,
    '',
    'รหัสกู้คืน (Recovery Key):',
    recoveryKey,
    '',
    'คำเตือนสำคัญ:',
    '- เก็บรหัสนี้ไว้ในที่ปลอดภัยและเป็นส่วนตัวเท่านั้น',
    '- ระบบเป็นแบบ Zero-Knowledge ไม่มีใครกู้รหัสผ่านให้คุณได้หากทำทั้งรหัสผ่านและรหัสกู้คืนหาย',
    '========================================',
  ].join('\n');

  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = scope === 'normal' ? 'luna-vault-recovery-key.txt' : 'luna-vault-hidden-recovery-key.txt';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
