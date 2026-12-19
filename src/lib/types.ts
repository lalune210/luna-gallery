export type VaultScope = 'normal' | 'hidden';

export interface FolderItem {
  id: string;
  name: string;
  createdAt: number;
  accent?: string;
}

export interface PhotoItem {
  id: string;
  title: string;
  folderId: string | null;
  objKey: string;
  thumbKey: string;
  mimeType: string;
  size: number;
  thumbSize: number;
  width: number;
  height: number;
  createdAt: number;
  favorite: boolean;
  tags: string[];
  note: string;
  trashedAt: number | null;
  strippedExif: boolean;
  compressed: boolean;
}

export interface MusicItem {
  id: string;
  title: string;
  objKey: string;
  mimeType: string;
  size: number;
  createdAt: number;
}

export interface VaultIndex {
  version: 1;
  updatedAt: number;
  folders: FolderItem[];
  photos: PhotoItem[];
  music: MusicItem[];
}

export interface VaultMetaEnvelope {
  version: 1;
  scope: VaultScope;
  iterations: number;
  salt: string; // base64 16 bytes
  wrappedDekByPassword: string; // base64 IV(12) + ciphertext
  recoverySalt: string; // base64 16 bytes
  wrappedDekByRecovery: string; // base64 IV(12) + ciphertext
  createdAt: number;
  updatedAt: number;
}

export interface AppSettings {
  storageMode: 'local' | 'b2';
  workerUrl: string;
  accessToken: string;
  autoLockMinutes: number; // 0 = off, 5, 10, 15, 30
  defaultUploadCompress: boolean;
  defaultStripExif: boolean;
}

export type SortMode = 'newest' | 'oldest' | 'name' | 'size';

export type BuiltinTrackId = 'builtin:moonlight' | 'builtin:rain' | 'builtin:breeze';
export type MusicPlayMode = 'off' | BuiltinTrackId | 'custom:playlist' | 'custom:shuffle' | `custom:track:${string}`;

export interface UploadProgressItem {
  id: string;
  fileName: string;
  status: 'processing' | 'encrypting' | 'uploading' | 'done' | 'error';
  progress: number;
  error?: string;
}

export function createEmptyIndex(): VaultIndex {
  return {
    version: 1,
    updatedAt: Date.now(),
    folders: [],
    photos: [],
    music: [],
  };
}

export const TEN_GB_BYTES = 10 * 1024 * 1024 * 1024;
