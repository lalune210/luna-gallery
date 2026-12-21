import { TEN_GB_BYTES, type AppSettings } from './types';

export interface StorageBackend {
  readonly mode: 'local' | 'b2';
  getObject(key: string): Promise<Uint8Array | null>;
  putObject(key: string, data: Uint8Array): Promise<void>;
  deleteObject(key: string): Promise<void>;
  listKeys(): Promise<{ key: string; size: number }[]>;
  getQuota(): Promise<{ usedBytes: number; limitBytes: number }>;
  healthCheck(): Promise<{ ok: boolean; mode: 'local' | 'b2'; message: string }>;
}

const SETTINGS_KEY = 'luna-vault-settings-v1';

/** Public URL of the deployed Luna Vault B2 Worker (no secret here — the Access Token is entered by the user). */
export const DEFAULT_WORKER_URL = 'https://luna-gallery-b2.clipboard-k7m2.workers.dev';

export const DEFAULT_SETTINGS: AppSettings = {
  storageMode: 'local',
  workerUrl: DEFAULT_WORKER_URL,
  accessToken: '',
  autoLockMinutes: 10,
  defaultUploadCompress: true,
  defaultStripExif: true,
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const merged = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } as AppSettings;
    if (!merged.workerUrl || !merged.workerUrl.trim()) merged.workerUrl = DEFAULT_WORKER_URL;
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function openIdb(dbName: string, storeName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(storeName)) {
        db.createObjectStore(storeName);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

interface StoredBlobRecord {
  data: ArrayBuffer;
  size: number;
  updatedAt: number;
}

export class LocalIndexedDBBackend implements StorageBackend {
  readonly mode = 'local' as const;
  private readonly dbName = 'luna-vault-store-v1';
  private readonly storeName = 'objects';

  private async db(): Promise<IDBDatabase> {
    return openIdb(this.dbName, this.storeName);
  }

  async getObject(key: string): Promise<Uint8Array | null> {
    const db = await this.db();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const req = tx.objectStore(this.storeName).get(key);
      req.onsuccess = () => {
        const rec = req.result as StoredBlobRecord | undefined;
        if (!rec) return resolve(null);
        resolve(new Uint8Array(rec.data));
      };
      req.onerror = () => reject(req.error);
    });
  }

  async putObject(key: string, data: Uint8Array): Promise<void> {
    const db = await this.db();
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    const rec: StoredBlobRecord = {
      data: copy.buffer,
      size: copy.byteLength,
      updatedAt: Date.now(),
    };
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).put(rec, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async deleteObject(key: string): Promise<void> {
    const db = await this.db();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async listKeys(): Promise<{ key: string; size: number }[]> {
    const db = await this.db();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const store = tx.objectStore(this.storeName);
      const out: { key: string; size: number }[] = [];
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return resolve(out);
        const rec = cursor.value as StoredBlobRecord;
        out.push({ key: String(cursor.key), size: rec?.size || 0 });
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
  }

  async getQuota(): Promise<{ usedBytes: number; limitBytes: number }> {
    const keys = await this.listKeys();
    const usedBytes = keys.reduce((acc, k) => acc + k.size, 0);
    return { usedBytes, limitBytes: TEN_GB_BYTES };
  }

  async healthCheck(): Promise<{ ok: boolean; mode: 'local'; message: string }> {
    await this.db();
    return {
      ok: true,
      mode: 'local',
      message: 'โหมดจัดเก็บเข้ารหัสในเครื่อง (IndexedDB) พร้อมใช้งาน',
    };
  }
}

/** Encrypted thumbnail cache in IndexedDB so B2 scrolling is fast & light on RAM */
export class EncryptedThumbCache {
  private readonly dbName = 'luna-vault-thumb-cache-v1';
  private readonly storeName = 'thumbs';

  private async db(): Promise<IDBDatabase> {
    return openIdb(this.dbName, this.storeName);
  }

  async get(key: string): Promise<Uint8Array | null> {
    try {
      const db = await this.db();
      return await new Promise((resolve) => {
        const tx = db.transaction(this.storeName, 'readonly');
        const req = tx.objectStore(this.storeName).get(key);
        req.onsuccess = () => {
          const buf = req.result as ArrayBuffer | undefined;
          resolve(buf ? new Uint8Array(buf) : null);
        };
        req.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  }

  async set(key: string, encryptedBytes: Uint8Array): Promise<void> {
    try {
      const db = await this.db();
      const copy = new Uint8Array(encryptedBytes.byteLength);
      copy.set(encryptedBytes);
      await new Promise<void>((resolve) => {
        const tx = db.transaction(this.storeName, 'readwrite');
        tx.objectStore(this.storeName).put(copy.buffer, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // ignore cache quota errors
    }
  }

  async remove(key: string): Promise<void> {
    try {
      const db = await this.db();
      await new Promise<void>((resolve) => {
        const tx = db.transaction(this.storeName, 'readwrite');
        tx.objectStore(this.storeName).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // ignore
    }
  }
}

export class B2WorkerBackend implements StorageBackend {
  readonly mode = 'b2' as const;
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(workerUrl: string, accessToken: string) {
    this.baseUrl = workerUrl.trim().replace(/\/+$/, '');
    this.token = accessToken.trim();
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    return {
      'X-Vault-Token': this.token,
      ...(extra || {}),
    };
  }

  private objUrl(key: string): string {
    const encoded = key
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    return `${this.baseUrl}/objects/${encoded}`;
  }

  async getObject(key: string): Promise<Uint8Array | null> {
    const res = await fetch(this.objUrl(key), {
      method: 'GET',
      headers: this.headers(),
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`ดึงข้อมูลจาก B2 ไม่สำเร็จ (HTTP ${res.status})`);
    }
    return new Uint8Array(await res.arrayBuffer());
  }

  async putObject(key: string, data: Uint8Array): Promise<void> {
    const res = await fetch(this.objUrl(key), {
      method: 'PUT',
      headers: this.headers({ 'Content-Type': 'application/octet-stream' }),
      body: data as BodyInit,
    });
    if (!res.ok) {
      throw new Error(`อัปโหลดขึ้น B2 ไม่สำเร็จ (HTTP ${res.status})`);
    }
  }

  async deleteObject(key: string): Promise<void> {
    const res = await fetch(this.objUrl(key), {
      method: 'DELETE',
      headers: this.headers(),
    });
    if (!res.ok && res.status !== 404) {
      throw new Error(`ลบไฟล์บน B2 ไม่สำเร็จ (HTTP ${res.status})`);
    }
  }

  async listKeys(): Promise<{ key: string; size: number }[]> {
    const res = await fetch(`${this.baseUrl}/quota?list=1`, {
      method: 'GET',
      headers: this.headers(),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { objects?: { key: string; size: number }[] };
    return data.objects || [];
  }

  async getQuota(): Promise<{ usedBytes: number; limitBytes: number }> {
    const res = await fetch(`${this.baseUrl}/quota`, {
      method: 'GET',
      headers: this.headers(),
    });
    if (!res.ok) {
      return { usedBytes: 0, limitBytes: TEN_GB_BYTES };
    }
    const data = (await res.json()) as { usedBytes?: number; limitBytes?: number };
    return {
      usedBytes: data.usedBytes || 0,
      limitBytes: data.limitBytes || TEN_GB_BYTES,
    };
  }

  async healthCheck(): Promise<{ ok: boolean; mode: 'b2'; message: string }> {
    if (!this.baseUrl) {
      return { ok: false, mode: 'b2', message: 'กรุณาระบุ URL ของ Cloudflare Worker' };
    }
    try {
      const res = await fetch(`${this.baseUrl}/health`, {
        method: 'GET',
        headers: this.headers(),
      });
      if (res.status === 401 || res.status === 403) {
        return { ok: false, mode: 'b2', message: 'Access Token ไม่ถูกต้อง (HTTP ' + res.status + ')' };
      }
      if (!res.ok) {
        return { ok: false, mode: 'b2', message: 'Worker ตอบกลับผิดพลาด (HTTP ' + res.status + ')' };
      }
      const data = (await res.json()) as { ok?: boolean; bucket?: string };
      return {
        ok: Boolean(data.ok),
        mode: 'b2',
        message: `เชื่อมต่อ Backblaze B2 สำเร็จ${data.bucket ? ` (Bucket: ${data.bucket})` : ''}`,
      };
    } catch (err) {
      return {
        ok: false,
        mode: 'b2',
        message: `เชื่อมต่อไม่สำเร็จ: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}

export function createStorageBackend(settings: AppSettings): StorageBackend {
  if (settings.storageMode === 'b2' && settings.workerUrl.trim()) {
    return new B2WorkerBackend(settings.workerUrl, settings.accessToken);
  }
  return new LocalIndexedDBBackend();
}

export async function migrateLocalToB2(
  local: LocalIndexedDBBackend,
  b2: B2WorkerBackend,
  onProgress?: (done: number, total: number, key: string) => void
): Promise<{ migrated: number; failed: number }> {
  const keys = await local.listKeys();
  let migrated = 0;
  let failed = 0;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i].key;
    onProgress?.(i, keys.length, k);
    try {
      const bytes = await local.getObject(k);
      if (bytes) {
        await b2.putObject(k, bytes);
        migrated++;
      }
    } catch {
      failed++;
    }
  }
  onProgress?.(keys.length, keys.length, 'เสร็จสิ้น');
  return { migrated, failed };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
