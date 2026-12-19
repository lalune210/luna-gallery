import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  CheckSquare,
  Edit3,
  Folder,
  FolderPlus,
  Heart,
  Image as ImageIcon,
  Lock,
  Menu,
  Music,
  Play,
  RotateCcw,
  Search,
  Settings,
  Shield,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { LightboxModal } from './components/LightboxModal';
import { LockScreen } from './components/LockScreen';
import { MusicDrawerModal } from './components/MusicDrawerModal';
import { PhotoCard } from './components/PhotoCard';
import { RecoveryKeyModal } from './components/RecoveryKeyModal';
import { SettingsModal } from './components/SettingsModal';
import { SlideshowModal } from './components/SlideshowModal';
import { audioEngine } from './lib/audioEngine';
import { randomId } from './lib/crypto';
import {
  createStorageBackend,
  formatBytes,
  loadSettings,
  saveSettings,
} from './lib/storage';
import {
  TEN_GB_BYTES,
  type AppSettings,
  type FolderItem,
  type MusicItem,
  type PhotoItem,
  type SortMode,
  type UploadProgressItem,
  type VaultIndex,
  type VaultScope,
} from './lib/types';
import {
  exportPhotosAsZip,
  loadVaultMeta,
  recoverVaultAndResetPassword,
  saveVaultIndex,
  setupNewVault,
  thumbCache,
  transferPhotoBetweenVaults,
  unlockVault,
  uploadEncryptedMusic,
  uploadEncryptedPhoto,
} from './lib/vaultService';

type NavFilter = 'all' | 'favorites' | 'trash' | `folder:${string}`;

export const App: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const backend = useMemo(() => createStorageBackend(settings), [settings]);

  // Vault state
  const [activeScope, setActiveScope] = useState<VaultScope>('normal');
  const [normalHasVault, setNormalHasVault] = useState<boolean | null>(null);
  const [hiddenHasVault, setHiddenHasVault] = useState<boolean>(false);

  const [normalDek, setNormalDek] = useState<CryptoKey | null>(null);
  const [normalIndex, setNormalIndex] = useState<VaultIndex | null>(null);

  const [hiddenDek, setHiddenDek] = useState<CryptoKey | null>(null);
  const [hiddenIndex, setHiddenIndex] = useState<VaultIndex | null>(null);

  // Prompting for Hidden Vault unlock (either to enter Hidden Vault OR to move a photo into it)
  const [showHiddenPrompt, setShowHiddenPrompt] = useState(false);
  const [pendingMoveToHiddenPhoto, setPendingMoveToHiddenPhoto] = useState<PhotoItem | null>(null);

  // Newly generated recovery key to display once
  const [pendingRecovery, setPendingRecovery] = useState<{ scope: VaultScope; key: string } | null>(null);

  // UI state
  const [navFilter, setNavFilter] = useState<NavFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('newest');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dragging, setDragging] = useState(false);

  // Upload options
  const [compressWebp, setCompressWebp] = useState(settings.defaultUploadCompress);
  const [stripExif, setStripExif] = useState(settings.defaultStripExif);
  const [uploadQueue, setUploadQueue] = useState<UploadProgressItem[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Modals
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [showSlideshow, setShowSlideshow] = useState(false);
  const [showMusicDrawer, setShowMusicDrawer] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [exportingZip, setExportingZip] = useState(false);

  // Quota
  const [quota, setQuota] = useState<{ usedBytes: number; limitBytes: number }>({
    usedBytes: 0,
    limitBytes: TEN_GB_BYTES,
  });

  const activeDek = activeScope === 'normal' ? normalDek : hiddenDek;
  const activeIndex = activeScope === 'normal' ? normalIndex : hiddenIndex;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 3200);
  }, []);

  // Theme sync on <html> and <meta name="theme-color">
  useEffect(() => {
    const theme = activeScope === 'hidden' || showHiddenPrompt ? 'secret' : 'day';
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.getElementById('meta-theme-color');
    if (meta) {
      meta.setAttribute('content', theme === 'secret' ? '#07070A' : '#FAF8F4');
    }
  }, [activeScope, showHiddenPrompt]);

  // Check if vaults exist on backend
  const refreshVaultExistence = useCallback(async () => {
    try {
      const [nMeta, hMeta] = await Promise.all([
        loadVaultMeta(backend, 'normal'),
        loadVaultMeta(backend, 'hidden'),
      ]);
      setNormalHasVault(Boolean(nMeta));
      setHiddenHasVault(Boolean(hMeta));
    } catch {
      setNormalHasVault(false);
      setHiddenHasVault(false);
    }
  }, [backend]);

  useEffect(() => {
    void refreshVaultExistence();
  }, [refreshVaultExistence]);

  const refreshQuota = useCallback(async () => {
    try {
      const q = await backend.getQuota();
      setQuota(q);
    } catch {
      // ignore
    }
  }, [backend]);

  useEffect(() => {
    if (normalDek) void refreshQuota();
  }, [normalDek, activeIndex?.updatedAt, refreshQuota]);

  // Instant Lock (clears all keys from RAM)
  const lockEverything = useCallback(() => {
    audioEngine.stop();
    setNormalDek(null);
    setNormalIndex(null);
    setHiddenDek(null);
    setHiddenIndex(null);
    setActiveScope('normal');
    setShowHiddenPrompt(false);
    setPendingMoveToHiddenPhoto(null);
    setLightboxIdx(null);
    setShowSlideshow(false);
    setShowMusicDrawer(false);
    setSelectedIds(new Set());
  }, []);

  // Auto-lock idle timer
  useEffect(() => {
    if (!normalDek || settings.autoLockMinutes <= 0) return;
    let timer = window.setTimeout(lockEverything, settings.autoLockMinutes * 60 * 1000);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(lockEverything, settings.autoLockMinutes * 60 * 1000);
    };
    const events = ['mousemove', 'keydown', 'touchstart', 'click', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, reset, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, reset));
    };
  }, [normalDek, settings.autoLockMinutes, lockEverything]);

  // Exit Hidden Vault -> immediately wipe Hidden DEK from memory!
  const exitHiddenVault = useCallback(() => {
    audioEngine.stop();
    setHiddenDek(null);
    setHiddenIndex(null);
    setActiveScope('normal');
    setNavFilter('all');
    setSelectedIds(new Set());
    setLightboxIdx(null);
    setShowSlideshow(false);
    setSearchQuery('');
    showToast('ล็อกห้องลับเรียบร้อยแล้ว');
  }, [showToast]);

  const persistActiveIndex = useCallback(
    async (nextIndex: VaultIndex, scopeOverride?: VaultScope, dekOverride?: CryptoKey) => {
      const targetScope = scopeOverride || activeScope;
      const targetDek = dekOverride || (targetScope === 'normal' ? normalDek : hiddenDek);
      if (!targetDek) return;
      const updated = { ...nextIndex, updatedAt: Date.now() };
      if (targetScope === 'normal') setNormalIndex(updated);
      else setHiddenIndex(updated);
      await saveVaultIndex(backend, targetScope, targetDek, updated);
    },
    [activeScope, normalDek, hiddenDek, backend]
  );

  // Handlers for Normal Vault Setup / Unlock / Recover
  const handleNormalSetup = async (password: string) => {
    const res = await setupNewVault(backend, 'normal', password);
    setNormalHasVault(true);
    setNormalDek(res.dek);
    setNormalIndex(res.index);
    setPendingRecovery({ scope: 'normal', key: res.recoveryKey });
    void refreshQuota();
  };

  const handleNormalUnlock = async (password: string) => {
    const res = await unlockVault(backend, 'normal', password);
    setNormalDek(res.dek);
    setNormalIndex(res.index);
    void refreshQuota();
  };

  const handleNormalRecover = async (recoveryKey: string, newPassword: string) => {
    const res = await recoverVaultAndResetPassword(backend, 'normal', recoveryKey, newPassword);
    setNormalDek(res.dek);
    setNormalIndex(res.index);
    showToast('กู้คืนคลังและเปลี่ยนรหัสผ่านใหม่เรียบร้อยแล้ว');
  };

  // Handlers for Hidden Vault Setup / Unlock / Recover
  const finishHiddenAuth = async (hDek: CryptoKey, hIdx: VaultIndex, recoveryKey?: string) => {
    setHiddenHasVault(true);
    setShowHiddenPrompt(false);

    if (pendingMoveToHiddenPhoto && normalDek && normalIndex) {
      const photoToMove = pendingMoveToHiddenPhoto;
      setPendingMoveToHiddenPhoto(null);
      const targetFolderId = hIdx.folders[0]?.id || null;
      const moved = await transferPhotoBetweenVaults(backend, photoToMove, normalDek, hDek, targetFolderId);
      const nextHiddenIdx: VaultIndex = { ...hIdx, photos: [moved, ...hIdx.photos] };
      await saveVaultIndex(backend, 'hidden', hDek, nextHiddenIdx);

      const nextNormalIdx: VaultIndex = {
        ...normalIndex,
        photos: normalIndex.photos.filter((p) => p.id !== photoToMove.id),
      };
      await persistActiveIndex(nextNormalIdx, 'normal', normalDek);
      setLightboxIdx(null);

      // If user also just created Hidden Vault, show recovery key; keep Hidden Vault locked since we're in Normal
      if (recoveryKey) {
        setPendingRecovery({ scope: 'hidden', key: recoveryKey });
      }
      showToast(`ย้าย "${photoToMove.title}" เข้าห้องลับและเข้ารหัสใหม่แล้ว`);
      void refreshQuota();
      return;
    }

    setHiddenDek(hDek);
    setHiddenIndex(hIdx);
    setActiveScope('hidden');
    setNavFilter('all');
    setSelectedIds(new Set());
    setSearchQuery('');
    if (recoveryKey) {
      setPendingRecovery({ scope: 'hidden', key: recoveryKey });
    }
  };

  const handleHiddenSetup = async (password: string) => {
    const res = await setupNewVault(backend, 'hidden', password);
    await finishHiddenAuth(res.dek, res.index, res.recoveryKey);
  };

  const handleHiddenUnlock = async (password: string) => {
    const res = await unlockVault(backend, 'hidden', password);
    await finishHiddenAuth(res.dek, res.index);
  };

  const handleHiddenRecover = async (recoveryKey: string, newPassword: string) => {
    const res = await recoverVaultAndResetPassword(backend, 'hidden', recoveryKey, newPassword);
    await finishHiddenAuth(res.dek, res.index);
    showToast('กู้คืนห้องลับและตั้งรหัสผ่านใหม่แล้ว');
  };

  // Filtered & sorted photos strictly from activeIndex (Hidden Vault never mixes with Normal!)
  const filteredPhotos = useMemo(() => {
    if (!activeIndex) return [];
    let list = activeIndex.photos;

    if (navFilter === 'trash') {
      list = list.filter((p) => p.trashedAt !== null);
    } else {
      list = list.filter((p) => p.trashedAt === null);
      if (navFilter === 'favorites') {
        list = list.filter((p) => p.favorite);
      } else if (navFilter.startsWith('folder:')) {
        const fid = navFilter.slice('folder:'.length);
        list = list.filter((p) => p.folderId === fid);
      }
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.note.toLowerCase().includes(q) ||
          p.tags.some((t) => t.toLowerCase().includes(q))
      );
    }

    const sorted = [...list];
    if (sortMode === 'newest') sorted.sort((a, b) => b.createdAt - a.createdAt);
    else if (sortMode === 'oldest') sorted.sort((a, b) => a.createdAt - b.createdAt);
    else if (sortMode === 'name') sorted.sort((a, b) => a.title.localeCompare(b.title, 'th'));
    else if (sortMode === 'size') sorted.sort((a, b) => b.size - a.size);
    return sorted;
  }, [activeIndex, navFilter, searchQuery, sortMode]);

  // Upload multiple photos
  const handleUploadFiles = async (files: FileList | File[]) => {
    if (!activeDek || !activeIndex) return;
    const imageFiles = Array.from(files).filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name));
    if (imageFiles.length === 0) {
      showToast('กรุณาเลือกไฟล์รูปภาพ');
      return;
    }

    const targetFolderId = navFilter.startsWith('folder:') ? navFilter.slice('folder:'.length) : null;
    const initialQueue: UploadProgressItem[] = imageFiles.map((f) => ({
      id: randomId(),
      fileName: f.name,
      status: 'processing',
      progress: 10,
    }));
    setUploadQueue(initialQueue);

    const addedPhotos: PhotoItem[] = [];
    for (let i = 0; i < imageFiles.length; i++) {
      const file = imageFiles[i];
      const qid = initialQueue[i].id;
      try {
        const photo = await uploadEncryptedPhoto(
          backend,
          activeDek,
          file,
          targetFolderId,
          { compressWebp, stripExif },
          (stage) => {
            const pct = stage === 'processing' ? 30 : stage === 'encrypting' ? 65 : 88;
            setUploadQueue((prev) =>
              prev.map((item) => (item.id === qid ? { ...item, status: stage, progress: pct } : item))
            );
          }
        );
        addedPhotos.push(photo);
        setUploadQueue((prev) =>
          prev.map((item) => (item.id === qid ? { ...item, status: 'done', progress: 100 } : item))
        );
      } catch (err) {
        setUploadQueue((prev) =>
          prev.map((item) =>
            item.id === qid
              ? { ...item, status: 'error', error: err instanceof Error ? err.message : 'ล้มเหลว' }
              : item
          )
        );
      }
    }

    if (addedPhotos.length > 0) {
      await persistActiveIndex({
        ...activeIndex,
        photos: [...addedPhotos.reverse(), ...activeIndex.photos],
      });
      showToast(`เข้ารหัสและบันทึก ${addedPhotos.length} ภาพเรียบร้อยแล้ว`);
      void refreshQuota();
    }

    window.setTimeout(() => setUploadQueue([]), 2400);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Folder CRUD
  const handleCreateFolder = async () => {
    if (!activeIndex) return;
    const name = window.prompt('ตั้งชื่อโฟลเดอร์ใหม่:');
    if (!name || !name.trim()) return;
    const folder: FolderItem = { id: randomId(), name: name.trim(), createdAt: Date.now() };
    await persistActiveIndex({ ...activeIndex, folders: [...activeIndex.folders, folder] });
    setNavFilter(`folder:${folder.id}`);
    showToast(`สร้างโฟลเดอร์ "${folder.name}" แล้ว`);
  };

  const handleRenameFolder = async (folder: FolderItem) => {
    if (!activeIndex) return;
    const name = window.prompt('เปลี่ยนชื่อโฟลเดอร์:', folder.name);
    if (!name || !name.trim()) return;
    await persistActiveIndex({
      ...activeIndex,
      folders: activeIndex.folders.map((f) => (f.id === folder.id ? { ...f, name: name.trim() } : f)),
    });
  };

  const handleDeleteFolder = async (folder: FolderItem) => {
    if (!activeIndex) return;
    if (!window.confirm(`ลบโฟลเดอร์ "${folder.name}"? (ภาพข้างในจะยังคงอยู่ในคลังทั้งหมด)`)) return;
    await persistActiveIndex({
      ...activeIndex,
      folders: activeIndex.folders.filter((f) => f.id !== folder.id),
      photos: activeIndex.photos.map((p) => (p.folderId === folder.id ? { ...p, folderId: null } : p)),
    });
    if (navFilter === `folder:${folder.id}`) setNavFilter('all');
  };

  // Photo updates / Trash / Permanent Delete
  const handleUpdatePhoto = async (photoId: string, patch: Partial<PhotoItem>) => {
    if (!activeIndex) return;
    await persistActiveIndex({
      ...activeIndex,
      photos: activeIndex.photos.map((p) => (p.id === photoId ? { ...p, ...patch } : p)),
    });
  };

  const handleTrashOrDelete = async (photo: PhotoItem) => {
    if (!activeIndex) return;
    if (photo.trashedAt) {
      if (!window.confirm(`ลบภาพ "${photo.title}" ถาวร? จะไม่สามารถกู้คืนได้`)) return;
      await Promise.all([
        backend.deleteObject(photo.objKey),
        backend.deleteObject(photo.thumbKey),
        thumbCache.remove(photo.thumbKey),
      ]);
      await persistActiveIndex({
        ...activeIndex,
        photos: activeIndex.photos.filter((p) => p.id !== photo.id),
      });
      setLightboxIdx(null);
      showToast('ลบภาพถาวรและคืนพื้นที่แล้ว');
      void refreshQuota();
    } else {
      await handleUpdatePhoto(photo.id, { trashedAt: Date.now() });
      setLightboxIdx(null);
      showToast('ย้ายภาพไปถังขยะแล้ว');
    }
  };

  const handleRestorePhoto = async (photo: PhotoItem) => {
    await handleUpdatePhoto(photo.id, { trashedAt: null });
    setLightboxIdx(null);
    showToast('กู้คืนภาพแล้ว');
  };

  // Move photo between Normal <-> Hidden Vault
  const handleMoveCrossVault = async (photo: PhotoItem) => {
    if (activeScope === 'normal') {
      // Need Hidden Vault DEK -> open Hidden Vault password/setup prompt
      setPendingMoveToHiddenPhoto(photo);
      setShowHiddenPrompt(true);
    } else if (activeScope === 'hidden' && hiddenDek && hiddenIndex && normalDek && normalIndex) {
      const moved = await transferPhotoBetweenVaults(backend, photo, hiddenDek, normalDek, null);
      const nextNormalIdx: VaultIndex = { ...normalIndex, photos: [moved, ...normalIndex.photos] };
      await saveVaultIndex(backend, 'normal', normalDek, nextNormalIdx);
      setNormalIndex(nextNormalIdx);

      const nextHiddenIdx: VaultIndex = {
        ...hiddenIndex,
        photos: hiddenIndex.photos.filter((p) => p.id !== photo.id),
      };
      await persistActiveIndex(nextHiddenIdx, 'hidden', hiddenDek);
      setLightboxIdx(null);
      showToast(`ย้าย "${photo.title}" กลับแกลเลอรีปกติแล้ว`);
      void refreshQuota();
    }
  };

  // Bulk actions
  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleExportZip = async (photosToExport: PhotoItem[], label: string) => {
    if (!activeDek || photosToExport.length === 0) return;
    setExportingZip(true);
    try {
      await exportPhotosAsZip(backend, activeDek, photosToExport, `luna-vault-${label}.zip`);
      showToast(`ส่งออกไฟล์ ZIP (${photosToExport.length} ภาพ) เรียบร้อยแล้ว`);
    } catch (err) {
      showToast(`ส่งออก ZIP ไม่สำเร็จ: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setExportingZip(false);
    }
  };

  const handleBulkMoveFolder = async (folderId: string) => {
    if (!activeIndex || selectedIds.size === 0) return;
    await persistActiveIndex({
      ...activeIndex,
      photos: activeIndex.photos.map((p) =>
        selectedIds.has(p.id) ? { ...p, folderId: folderId || null } : p
      ),
    });
    setSelectedIds(new Set());
    showToast('ย้ายโฟลเดอร์เรียบร้อยแล้ว');
  };

  const handleBulkTrashOrDelete = async () => {
    if (!activeIndex || selectedIds.size === 0) return;
    const isTrashView = navFilter === 'trash';
    if (isTrashView) {
      if (!window.confirm(`ลบถาวร ${selectedIds.size} ภาพ?`)) return;
      const targets = activeIndex.photos.filter((p) => selectedIds.has(p.id));
      for (const p of targets) {
        await Promise.all([
          backend.deleteObject(p.objKey),
          backend.deleteObject(p.thumbKey),
          thumbCache.remove(p.thumbKey),
        ]);
      }
      await persistActiveIndex({
        ...activeIndex,
        photos: activeIndex.photos.filter((p) => !selectedIds.has(p.id)),
      });
      showToast(`ลบถาวร ${targets.length} ภาพแล้ว`);
      void refreshQuota();
    } else {
      await persistActiveIndex({
        ...activeIndex,
        photos: activeIndex.photos.map((p) =>
          selectedIds.has(p.id) ? { ...p, trashedAt: Date.now() } : p
        ),
      });
      showToast(`ย้าย ${selectedIds.size} ภาพไปถังขยะแล้ว`);
    }
    setSelectedIds(new Set());
  };

  // Music library handlers
  const handleUploadMusic = async (files: FileList) => {
    if (!activeDek || !activeIndex) return;
    const added: MusicItem[] = [];
    for (const file of Array.from(files)) {
      const item = await uploadEncryptedMusic(backend, activeDek, file);
      added.push(item);
    }
    await persistActiveIndex({
      ...activeIndex,
      music: [...added, ...activeIndex.music],
    });
    showToast(`เพิ่มเพลงเข้ารหัส ${added.length} เพลงแล้ว`);
    void refreshQuota();
  };

  const handleDeleteMusic = async (track: MusicItem) => {
    if (!activeIndex) return;
    await backend.deleteObject(track.objKey);
    await persistActiveIndex({
      ...activeIndex,
      music: activeIndex.music.filter((m) => m.id !== track.id),
    });
    showToast('ลบเพลงแล้ว');
    void refreshQuota();
  };

  const handleSaveSettings = (next: AppSettings) => {
    saveSettings(next);
    setSettings(next);
    setCompressWebp(next.defaultUploadCompress);
    setStripExif(next.defaultStripExif);
    showToast('บันทึกการตั้งค่าแล้ว');
  };

  // Secret triple-tap on the main logo (within ~1200ms) opens the Hidden Vault prompt.
  const logoTapTimesRef = useRef<number[]>([]);
  const logoLastTouchRef = useRef(0);
  const registerLogoTap = useCallback(
    (fromTouch: boolean) => {
      if (activeScope !== 'normal') return;
      const now = Date.now();
      if (fromTouch) logoLastTouchRef.current = now;
      // iOS Safari may emit a synthetic click after a tap; ignore it to avoid double counting
      if (!fromTouch && now - logoLastTouchRef.current < 700) return;
      const recent = logoTapTimesRef.current.filter((ts) => now - ts <= 1200);
      recent.push(now);
      if (recent.length >= 3) {
        logoTapTimesRef.current = [];
        setPendingMoveToHiddenPhoto(null);
        setShowHiddenPrompt(true);
        setSidebarOpen(false);
      } else {
        logoTapTimesRef.current = recent;
      }
    },
    [activeScope]
  );
  const logoSecretProps = {
    onClick: () => registerLogoTap(false),
    onPointerUp: (e: React.PointerEvent) => {
      if (e.pointerType === 'touch' || e.pointerType === 'pen') registerLogoTap(true);
    },
    onDoubleClick: (e: React.MouseEvent) => e.preventDefault(),
  };

  // Loading initial meta check
  if (normalHasVault === null) {
    return (
      <div className="lock-page">
        <div style={{ fontSize: 15, color: 'var(--text-muted)' }}>กำลังเปิดคลังเข้ารหัส Luna Vault...</div>
      </div>
    );
  }

  // Normal Lock Screen
  if (!normalDek || !normalIndex) {
    return (
      <>
        <LockScreen
          scope="normal"
          hasExistingVault={normalHasVault}
          onSetup={handleNormalSetup}
          onUnlock={handleNormalUnlock}
          onRecover={handleNormalRecover}
          onOpenSettings={() => setShowSettings(true)}
          storageMode={settings.storageMode}
        />
        {showSettings && (
          <SettingsModal settings={settings} onSave={handleSaveSettings} onClose={() => setShowSettings(false)} />
        )}
      </>
    );
  }

  // Hidden Vault Password / Setup Prompt Screen
  if (showHiddenPrompt) {
    return (
      <LockScreen
        scope="hidden"
        hasExistingVault={hiddenHasVault}
        onSetup={handleHiddenSetup}
        onUnlock={handleHiddenUnlock}
        onRecover={handleHiddenRecover}
        onCancelHidden={() => {
          setShowHiddenPrompt(false);
          setPendingMoveToHiddenPhoto(null);
        }}
        storageMode={settings.storageMode}
      />
    );
  }

  const currentFolder = navFilter.startsWith('folder:')
    ? activeIndex?.folders.find((f) => f.id === navFilter.slice('folder:'.length)) || null
    : null;

  const currentTitle =
    navFilter === 'all'
      ? activeScope === 'hidden'
        ? 'ห้องลับทั้งหมด'
        : 'ภาพทั้งหมด'
      : navFilter === 'favorites'
        ? 'รายการโปรด'
        : navFilter === 'trash'
          ? 'ถังขยะ'
          : currentFolder?.name || 'โฟลเดอร์';

  const quotaPct = Math.min(100, (quota.usedBytes / Math.max(1, quota.limitBytes)) * 100);
  const activePhotosCount = activeIndex?.photos.filter((p) => !p.trashedAt).length || 0;
  const favCount = activeIndex?.photos.filter((p) => !p.trashedAt && p.favorite).length || 0;
  const trashCount = activeIndex?.photos.filter((p) => p.trashedAt !== null).length || 0;

  return (
    <div className="app-shell" data-theme={activeScope === 'hidden' ? 'secret' : 'day'}>
      <div
        className={`sidebar-backdrop ${sidebarOpen ? 'open' : ''}`}
        onClick={() => setSidebarOpen(false)}
      />

      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div
          className={"brand-card" + (activeScope === 'normal' ? " secret-logo-trigger" : "")}
          data-testid="main-logo"
          {...(activeScope === 'normal' ? logoSecretProps : {})}
        >
          <img
            src={activeScope === 'hidden' ? 'art/mascot-secret.webp' : 'art/mascot-day.webp'}
            alt="มูน ลูน่า และดับเบิ้ล"
          />
          <div className="brand-card-caption">
            <div className="brand-name">
              <span>{activeScope === 'hidden' ? 'ห้องลับ Luna Vault' : 'Luna Vault'}</span>
              <Shield size={15} />
            </div>
            <div className="brand-sub">
              {activeScope === 'hidden'
                ? 'เข้ารหัสแยกชั้นที่ 2 • โหมดดำแดง'
                : 'มูน • ลูน่า • ดับเบิ้ล (AES-256)'}
            </div>
          </div>
        </div>

        <nav style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <button
            type="button"
            className={`nav-item ${navFilter === 'all' ? 'active' : ''}`}
            onClick={() => {
              setNavFilter('all');
              setSelectedIds(new Set());
              setSidebarOpen(false);
            }}
          >
            <span className="nav-item-left">
              <ImageIcon size={17} /> <span className="nav-item-label">ภาพทั้งหมด</span>
            </span>
            <span className="nav-count">{activePhotosCount}</span>
          </button>

          <button
            type="button"
            className={`nav-item ${navFilter === 'favorites' ? 'active' : ''}`}
            onClick={() => {
              setNavFilter('favorites');
              setSelectedIds(new Set());
              setSidebarOpen(false);
            }}
          >
            <span className="nav-item-left">
              <Heart size={17} /> <span className="nav-item-label">รายการโปรด</span>
            </span>
            <span className="nav-count">{favCount}</span>
          </button>

          <button
            type="button"
            className={`nav-item ${navFilter === 'trash' ? 'active' : ''}`}
            onClick={() => {
              setNavFilter('trash');
              setSelectedIds(new Set());
              setSidebarOpen(false);
            }}
          >
            <span className="nav-item-left">
              <Trash2 size={17} /> <span className="nav-item-label">ถังขยะ</span>
            </span>
            <span className="nav-count">{trashCount}</span>
          </button>
        </nav>

        <div>
          <div className="nav-section-title">
            <span>โฟลเดอร์</span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ padding: '2px 6px', minHeight: 26 }}
              onClick={handleCreateFolder}
              title="สร้างโฟลเดอร์ใหม่"
            >
              <FolderPlus size={15} />
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {activeIndex?.folders.map((folder) => {
              const count = activeIndex.photos.filter(
                (p) => !p.trashedAt && p.folderId === folder.id
              ).length;
              const isAct = navFilter === `folder:${folder.id}`;
              return (
                <div key={folder.id} style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                  <button
                    type="button"
                    className={`nav-item ${isAct ? 'active' : ''}`}
                    style={{ flex: 1 }}
                    onClick={() => {
                      setNavFilter(`folder:${folder.id}`);
                      setSelectedIds(new Set());
                      setSidebarOpen(false);
                    }}
                  >
                    <span className="nav-item-left">
                      <Folder size={16} /> <span className="nav-item-label">{folder.name}</span>
                    </span>
                    <span className="nav-count">{count}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ padding: 5, minHeight: 28 }}
                    onClick={() => void handleRenameFolder(folder)}
                    title="เปลี่ยนชื่อโฟลเดอร์"
                  >
                    <Edit3 size={13} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ padding: 5, minHeight: 28 }}
                    onClick={() => void handleDeleteFolder(folder)}
                    title="ลบโฟลเดอร์"
                  >
                    <X size={13} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button
            type="button"
            className="btn btn-secondary w-full btn-sm"
            onClick={() => {
              setShowMusicDrawer(true);
              setSidebarOpen(false);
            }}
          >
            <Music size={15} /> คลังเพลงคลอ ({activeIndex?.music.length || 0})
          </button>

          {activeScope === 'hidden' && (
            <button
              type="button"
              className="btn btn-primary w-full btn-sm"
              data-testid="exit-hidden-vault-btn"
              onClick={exitHiddenVault}
            >
              <Unlock size={15} /> ออกและล็อกห้องลับทันที
            </button>
          )}
        </div>

        <div className="quota-box">
          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
            <span>พื้นที่ใช้งาน ({settings.storageMode === 'b2' ? 'Backblaze B2' : 'ในเครื่อง'})</span>
            <span>{quotaPct.toFixed(1)}%</span>
          </div>
          <div className="quota-track">
            <div
              className={`quota-fill ${quotaPct > 90 ? 'danger' : quotaPct > 80 ? 'warn' : ''}`}
              style={{ width: `${Math.max(2, quotaPct)}%` }}
            />
          </div>
          <div style={{ color: 'var(--text-muted)' }}>
            ใช้ไป {formatBytes(quota.usedBytes)} / 10 GB ฟรี
            {quotaPct > 80 && <span style={{ color: 'var(--warn)', fontWeight: 700 }}> • ใกล้เต็มแล้ว!</span>}
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <button
            type="button"
            className="btn btn-secondary btn-sm mobile-menu-btn"
            onClick={() => setSidebarOpen(true)}
            aria-label="เปิดเมนู"
          >
            <Menu size={18} />
          </button>

          <div
            className={"mobile-brand" + (activeScope === 'normal' ? " secret-logo-trigger" : "")}
            data-testid="mobile-main-logo"
            {...(activeScope === 'normal' ? logoSecretProps : {})}
          >
            <img
              src={activeScope === 'hidden' ? 'art/mascot-secret.webp' : 'art/mascot-day.webp'}
              alt="Luna Vault"
              draggable={false}
            />
            <span>{activeScope === 'hidden' ? 'ห้องลับ' : 'Luna Vault'}</span>
          </div>

          <div className="search-wrap">
            <Search size={16} />
            <input
              className="input"
              type="search"
              placeholder={
                activeScope === 'hidden'
                  ? 'ค้นหาในห้องลับ (ชื่อ, แท็ก, โน้ต)...'
                  : 'ค้นหาชื่อภาพ, แท็ก หรือโน้ต...'
              }
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <select
            className="select"
            aria-label="เรียงลำดับ"
            style={{ width: 'auto', minWidth: 130 }}
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as SortMode)}
          >
            <option value="newest">ใหม่สุดก่อน</option>
            <option value="oldest">เก่าสุดก่อน</option>
            <option value="name">เรียงตามชื่อ ก-ฮ</option>
            <option value="size">ขนาดไฟล์ใหญ่สุด</option>
          </select>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setShowSettings(true)}
            title="ตั้งค่าและเชื่อมต่อ Backblaze B2"
            data-testid="open-settings-btn"
          >
            <Settings size={16} /> <span className="hide-xs">ตั้งค่า</span>
          </button>

          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={lockEverything}
            title="ล็อกแอปและล้างคีย์จากหน่วยความจำทันที"
          >
            <Lock size={15} /> ล็อกทันที
          </button>
        </header>

        <div className="content-pad">
          {toast && <div className="alert alert-info">{toast}</div>}

          <section className="vault-banner">
            <div className="vault-banner-left">
              <img
                className="vault-banner-thumb"
                src={activeScope === 'hidden' ? 'art/mascot-secret.webp' : 'art/mascot-day.webp'}
                alt="มูน ลูน่า ดับเบิ้ล"
              />
              <div>
                <h1>{currentTitle}</h1>
                <p>
                  {activeScope === 'hidden'
                    ? `ห้องลับโทนดำแดงเรืองแสง • แยกคีย์ AES-256 อิสระ (${filteredPhotos.length} ภาพ)`
                    : `แกลเลอรีส่วนตัวเข้ารหัส AES-256-GCM (${filteredPhotos.length} ภาพ)`}
                </p>
              </div>
            </div>

            <div className="vault-banner-actions">
              {filteredPhotos.length > 0 && navFilter !== 'trash' && (
                <>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    data-testid="start-slideshow-btn"
                    onClick={() => setShowSlideshow(true)}
                  >
                    <Play size={15} /> สไลด์โชว์ + เพลง
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={exportingZip}
                    data-testid="export-folder-zip-btn"
                    onClick={() => void handleExportZip(filteredPhotos, currentTitle)}
                  >
                    <Archive size={15} /> {exportingZip ? 'กำลังบีบอัด ZIP...' : 'ส่งออก ZIP'}
                  </button>
                </>
              )}
            </div>
          </section>

          {navFilter !== 'trash' && (
            <section
              className={`upload-bar ${dragging ? 'dragging' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                if (e.dataTransfer.files?.length) {
                  void handleUploadFiles(e.dataTransfer.files);
                }
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  style={{ display: 'none' }}
                  data-testid="photo-upload-input"
                  onChange={(e) => {
                    if (e.target.files?.length) void handleUploadFiles(e.target.files);
                  }}
                />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={15} /> อัปโหลดภาพเข้ารหัส
                </button>
                <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                  หรือลากวางหลายภาพที่นี่
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <label className="toggle-chip">
                  <input
                    type="checkbox"
                    checked={compressWebp}
                    onChange={(e) => setCompressWebp(e.target.checked)}
                  />
                  บีบอัด WebP คุณภาพสูง (ประหยัดพื้นที่ 50–70%)
                </label>
                <label className="toggle-chip">
                  <input
                    type="checkbox"
                    checked={stripExif}
                    onChange={(e) => setStripExif(e.target.checked)}
                  />
                  ล้างพิกัด GPS / EXIF
                </label>
              </div>
            </section>
          )}

          {uploadQueue.length > 0 && (
            <div className="alert alert-info">
              {uploadQueue.map((u) => (
                <div key={u.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 4 }}>
                  <span>{u.fileName}</span>
                  <span>
                    {u.status === 'processing'
                      ? 'เตรียมภาพ...'
                      : u.status === 'encrypting'
                        ? 'เข้ารหัส AES-256...'
                        : u.status === 'uploading'
                          ? 'กำลังบันทึก...'
                          : u.status === 'done'
                            ? 'เสร็จสิ้น ✓'
                            : `ผิดพลาด: ${u.error}`}
                  </span>
                </div>
              ))}
            </div>
          )}

          {selectedIds.size > 0 && (
            <div className="selection-bar">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 13.5 }}>
                <CheckSquare size={17} /> เลือกอยู่ {selectedIds.size} ภาพ
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {navFilter !== 'trash' && (
                  <>
                    <select
                      className="select"
                      style={{ width: 'auto', padding: '5px 10px' }}
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value !== '__none__') {
                          void handleBulkMoveFolder(e.target.value);
                          e.target.value = '__none__';
                        }
                      }}
                    >
                      <option value="__none__">ย้ายไปโฟลเดอร์...</option>
                      <option value="">ไม่มีโฟลเดอร์</option>
                      {activeIndex?.folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={exportingZip}
                      onClick={() =>
                        void handleExportZip(
                          filteredPhotos.filter((p) => selectedIds.has(p.id)),
                          'selected'
                        )
                      }
                    >
                      <Archive size={14} /> ส่งออก ZIP ที่เลือก
                    </button>
                  </>
                )}
                {navFilter === 'trash' && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={async () => {
                      if (!activeIndex) return;
                      await persistActiveIndex({
                        ...activeIndex,
                        photos: activeIndex.photos.map((p) =>
                          selectedIds.has(p.id) ? { ...p, trashedAt: null } : p
                        ),
                      });
                      setSelectedIds(new Set());
                      showToast('กู้คืนภาพที่เลือกแล้ว');
                    }}
                  >
                    <RotateCcw size={14} /> กู้คืนที่เลือก
                  </button>
                )}
                <button type="button" className="btn btn-danger btn-sm" onClick={() => void handleBulkTrashOrDelete()}>
                  <Trash2 size={14} /> {navFilter === 'trash' ? 'ลบถาวร' : 'ย้ายไปถังขยะ'}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedIds(new Set())}>
                  ยกเลิก
                </button>
              </div>
            </div>
          )}

          {filteredPhotos.length === 0 ? (
            <div className="empty-state">
              <img
                src={activeScope === 'hidden' ? 'art/mascot-secret.webp' : 'art/mascot-day.webp'}
                alt="มูน ลูน่า และดับเบิ้ล"
              />
              <h3 style={{ margin: '0 0 6px', color: 'var(--text)' }}>
                {searchQuery
                  ? 'ไม่พบภาพที่ตรงกับคำค้นหา'
                  : navFilter === 'trash'
                    ? 'ถังขยะว่างเปล่า'
                    : activeScope === 'hidden'
                      ? 'ห้องลับยังไม่มีภาพ'
                      : 'ยังไม่มีภาพในหมวดนี้'}
              </h3>
              <p style={{ margin: 0, fontSize: 13.5 }}>
                {navFilter === 'trash'
                  ? 'ภาพที่คุณลบจะมาพักไว้ที่นี่ก่อน เพื่อให้กู้คืนหรือลบถาวรได้'
                  : 'กดปุ่ม "อัปโหลดภาพเข้ารหัส" ด้านบน หรือลากไฟล์ภาพมาวางเพื่อเริ่มเก็บแบบเข้ารหัส AES-256'}
              </p>
            </div>
          ) : (
            <div className="photo-grid">
              {filteredPhotos.map((photo, idx) => (
                <PhotoCard
                  key={photo.id}
                  photo={photo}
                  backend={backend}
                  dek={activeDek!}
                  selected={selectedIds.has(photo.id)}
                  onToggleSelect={toggleSelect}
                  onToggleFavorite={(p) => void handleUpdatePhoto(p.id, { favorite: !p.favorite })}
                  onOpen={() => setLightboxIdx(idx)}
                />
              ))}
            </div>
          )}
        </div>
      </main>

      {pendingRecovery && (
        <RecoveryKeyModal
          scope={pendingRecovery.scope}
          recoveryKey={pendingRecovery.key}
          onConfirm={() => setPendingRecovery(null)}
        />
      )}

      {lightboxIdx !== null && activeDek && activeIndex && filteredPhotos[lightboxIdx] && (
        <LightboxModal
          photos={filteredPhotos}
          index={lightboxIdx}
          scope={activeScope}
          folders={activeIndex.folders}
          backend={backend}
          dek={activeDek}
          onClose={() => setLightboxIdx(null)}
          onChangeIndex={(i) => setLightboxIdx(i)}
          onUpdatePhoto={handleUpdatePhoto}
          onTrashOrDelete={handleTrashOrDelete}
          onRestore={handleRestorePhoto}
          onMoveVault={handleMoveCrossVault}
        />
      )}

      {showSlideshow && activeDek && activeIndex && filteredPhotos.length > 0 && (
        <SlideshowModal
          photos={filteredPhotos}
          musicLibrary={activeIndex.music}
          backend={backend}
          dek={activeDek}
          onClose={() => setShowSlideshow(false)}
        />
      )}

      {showMusicDrawer && activeDek && activeIndex && (
        <MusicDrawerModal
          musicLibrary={activeIndex.music}
          backend={backend}
          dek={activeDek}
          onUploadFiles={handleUploadMusic}
          onDeleteTrack={handleDeleteMusic}
          onClose={() => setShowMusicDrawer(false)}
        />
      )}

      {showSettings && (
        <SettingsModal
          settings={settings}
          onSave={handleSaveSettings}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  );
};

export default App;
