import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Heart,
  Lock,
  RotateCcw,
  Save,
  Trash2,
  Unlock,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatBytes, type StorageBackend } from '../lib/storage';
import type { FolderItem, PhotoItem, VaultScope } from '../lib/types';
import { extFromMime, loadDecryptedFullBytes, loadDecryptedFullUrl } from '../lib/vaultService';

interface LightboxModalProps {
  photos: PhotoItem[];
  index: number;
  scope: VaultScope;
  folders: FolderItem[];
  backend: StorageBackend;
  dek: CryptoKey;
  onClose: () => void;
  onChangeIndex: (newIdx: number) => void;
  onUpdatePhoto: (photoId: string, patch: Partial<PhotoItem>) => Promise<void>;
  onTrashOrDelete: (photo: PhotoItem) => Promise<void>;
  onRestore?: (photo: PhotoItem) => Promise<void>;
  onMoveVault: (photo: PhotoItem) => Promise<void>;
}

export const LightboxModal: React.FC<LightboxModalProps> = ({
  photos,
  index,
  scope,
  folders,
  backend,
  dek,
  onClose,
  onChangeIndex,
  onUpdatePhoto,
  onTrashOrDelete,
  onRestore,
  onMoveVault,
}) => {
  const photo = photos[index];
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [zoom, setZoom] = useState(1);

  const [title, setTitle] = useState(photo?.title || '');
  const [folderId, setFolderId] = useState(photo?.folderId || '');
  const [tagsText, setTagsText] = useState((photo?.tags || []).join(', '));
  const [note, setNote] = useState(photo?.note || '');
  const [saving, setSaving] = useState(false);
  const [moving, setMoving] = useState(false);
  const touchStartX = useRef<number | null>(null);

  useEffect(() => {
    if (!photo) return;
    setTitle(photo.title);
    setFolderId(photo.folderId || '');
    setTagsText(photo.tags.join(', '));
    setNote(photo.note);
    setZoom(1);

    let revoked = false;
    let url: string | null = null;
    setLoading(true);
    setImgUrl(null);

    loadDecryptedFullUrl(backend, dek, photo)
      .then((u) => {
        if (revoked) {
          URL.revokeObjectURL(u);
          return;
        }
        url = u;
        setImgUrl(u);
      })
      .catch(() => {})
      .finally(() => {
        if (!revoked) setLoading(false);
      });

    return () => {
      revoked = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [photo?.id, backend, dek]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && index > 0) onChangeIndex(index - 1);
      if (e.key === 'ArrowRight' && index < photos.length - 1) onChangeIndex(index + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, photos.length, onClose, onChangeIndex]);

  if (!photo) return null;

  const handleSaveMeta = async () => {
    setSaving(true);
    try {
      const tags = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      await onUpdatePhoto(photo.id, {
        title: title.trim() || 'ไม่มีชื่อ',
        folderId: folderId || null,
        tags,
        note,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDownload = async () => {
    const bytes = await loadDecryptedFullBytes(backend, dek, photo);
    const blob = new Blob([bytes as BlobPart], { type: photo.mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${photo.title || 'photo'}.${extFromMime(photo.mimeType)}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const handleMoveCrossVault = async () => {
    setMoving(true);
    try {
      await onMoveVault(photo);
    } finally {
      setMoving(false);
    }
  };

  return (
    <div className="lightbox-backdrop" role="dialog" aria-modal="true" aria-label="ดูภาพเต็มจอ">
      <div className="lightbox-top">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button type="button" className="btn btn-ghost btn-sm" style={{ color: '#fff' }} onClick={onClose}>
            <X size={18} /> ปิด
          </button>
          <span style={{ fontSize: 13.5, opacity: 0.85 }}>
            {index + 1} / {photos.length} • {photo.title}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ color: '#fff' }}
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            title="ซูมออก"
          >
            <ZoomOut size={16} />
          </button>
          <span style={{ fontSize: 12, minWidth: 42, textAlign: 'center' }}>{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ color: '#fff' }}
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
            title="ซูมเข้า"
          >
            <ZoomIn size={16} />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ color: photo.favorite ? '#FF4D6D' : '#fff' }}
            onClick={() => onUpdatePhoto(photo.id, { favorite: !photo.favorite })}
          >
            <Heart size={16} fill={photo.favorite ? '#FF4D6D' : 'none'} />
            รายการโปรด
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleDownload}>
            <Download size={15} /> บันทึกภาพ
          </button>
        </div>
      </div>

      <div className="lightbox-body">
        <div
          className="lightbox-stage"
          onTouchStart={(e) => {
            touchStartX.current = e.touches[0].clientX;
          }}
          onTouchEnd={(e) => {
            if (touchStartX.current === null) return;
            const dx = e.changedTouches[0].clientX - touchStartX.current;
            touchStartX.current = null;
            if (dx > 55 && index > 0) onChangeIndex(index - 1);
            if (dx < -55 && index < photos.length - 1) onChangeIndex(index + 1);
          }}
        >
          {index > 0 && (
            <button
              type="button"
              className="lightbox-nav prev"
              onClick={() => onChangeIndex(index - 1)}
              aria-label="ภาพก่อนหน้า"
            >
              <ChevronLeft size={24} />
            </button>
          )}

          {loading ? (
            <div style={{ opacity: 0.75, fontSize: 14 }}>กำลังถอดรหัสภาพต้นฉบับ...</div>
          ) : imgUrl ? (
            <img src={imgUrl} alt={photo.title} style={{ transform: `scale(${zoom})` }} />
          ) : (
            <div style={{ color: '#FF6B81' }}>ไม่สามารถถอดรหัสภาพนี้ได้</div>
          )}

          {index < photos.length - 1 && (
            <button
              type="button"
              className="lightbox-nav next"
              onClick={() => onChangeIndex(index + 1)}
              aria-label="ภาพถัดไป"
            >
              <ChevronRight size={24} />
            </button>
          )}
        </div>

        <aside className="lightbox-side">
          <h3 style={{ margin: '0 0 12px', fontSize: 15 }}>รายละเอียดภาพ</h3>

          <div className="field">
            <label style={{ color: '#D4D4DD' }}>ชื่อภาพ</label>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>

          <div className="field">
            <label style={{ color: '#D4D4DD' }}>โฟลเดอร์</label>
            <select className="select" value={folderId} onChange={(e) => setFolderId(e.target.value)}>
              <option value="">ไม่มีโฟลเดอร์</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label style={{ color: '#D4D4DD' }}>แท็ก (คั่นด้วยลูกน้ำ ,)</label>
            <input
              className="input"
              placeholder="เช่น ทะเล, ครอบครัว, โปรด"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
            />
          </div>

          <div className="field">
            <label style={{ color: '#D4D4DD' }}>โน้ตสั้น ๆ</label>
            <textarea
              className="textarea"
              rows={3}
              placeholder="บันทึกความทรงจำเกี่ยวกับภาพนี้..."
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          <button type="button" className="btn btn-primary w-full" disabled={saving} onClick={handleSaveMeta}>
            <Save size={15} />
            {saving ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
          </button>

          <div style={{ marginTop: 14, fontSize: 12, color: '#A5A5B4', lineHeight: 1.7 }}>
            <div>ขนาดไฟล์: {formatBytes(photo.size)} ({photo.width}×{photo.height}px)</div>
            <div>วันที่เพิ่ม: {new Date(photo.createdAt).toLocaleString('th-TH')}</div>
            <div>EXIF/GPS: {photo.strippedExif ? 'ล้างออกแล้ว' : 'คงต้นฉบับ'}</div>
            <div>การบีบอัด: {photo.compressed ? 'WebP คุณภาพสูง' : 'ต้นฉบับ 100%'}</div>
          </div>

          <hr style={{ border: 'none', borderTop: '1px solid rgba(255,255,255,0.12)', margin: '14px 0' }} />

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button
              type="button"
              className={scope === 'normal' ? 'btn btn-secret-entry w-full' : 'btn btn-secondary w-full'}
              disabled={moving}
              onClick={handleMoveCrossVault}
            >
              {scope === 'normal' ? <Lock size={15} /> : <Unlock size={15} />}
              {moving
                ? 'กำลังถอดรหัสและเข้ารหัสใหม่...'
                : scope === 'normal'
                  ? 'ย้ายเข้าห้องลับ (เข้ารหัสใหม่)'
                  : 'ย้ายกลับแกลเลอรีปกติ'}
            </button>

            {photo.trashedAt && onRestore && (
              <button type="button" className="btn btn-secondary w-full" onClick={() => onRestore(photo)}>
                <RotateCcw size={15} /> กู้คืนจากถังขยะ
              </button>
            )}

            <button type="button" className="btn btn-danger w-full" onClick={() => onTrashOrDelete(photo)}>
              <Trash2 size={15} />
              {photo.trashedAt ? 'ลบถาวร (คืนพื้นที่)' : 'ย้ายไปถังขยะ'}
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
};
