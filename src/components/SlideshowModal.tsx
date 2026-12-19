import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Music,
  Pause,
  Play,
  Shuffle,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { audioEngine, BUILTIN_TRACKS } from '../lib/audioEngine';
import type { StorageBackend } from '../lib/storage';
import type { BuiltinTrackId, MusicItem, MusicPlayMode, PhotoItem } from '../lib/types';
import { loadDecryptedFullUrl, loadDecryptedMusicBlob } from '../lib/vaultService';

interface SlideshowModalProps {
  photos: PhotoItem[];
  musicLibrary: MusicItem[];
  backend: StorageBackend;
  dek: CryptoKey;
  onClose: () => void;
}

export const SlideshowModal: React.FC<SlideshowModalProps> = ({
  photos,
  musicLibrary,
  backend,
  dek,
  onClose,
}) => {
  const [playing, setPlaying] = useState(true);
  const [intervalSec, setIntervalSec] = useState(5);
  const [shuffle, setShuffle] = useState(false);
  const [showHud, setShowHud] = useState(true);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [musicMode, setMusicMode] = useState<MusicPlayMode>('builtin:moonlight');
  const [musicStarted, setMusicStarted] = useState(false);
  const [volume, setVolume] = useState(audioEngine.getVolume());
  const [muted, setMuted] = useState(audioEngine.isMuted());
  const [customTrackIdx, setCustomTrackIdx] = useState(0);

  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  const orderedPhotos = useMemo(() => {
    if (!shuffle) return photos;
    const copy = [...photos];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }, [photos, shuffle]);

  const activePhoto = orderedPhotos[currentIdx % Math.max(1, orderedPhotos.length)];

  // Screen Wake Lock
  useEffect(() => {
    const nav = navigator as unknown as { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } };
    if (nav.wakeLock) {
      nav.wakeLock
        .request('screen')
        .then((wl) => {
          wakeLockRef.current = wl;
        })
        .catch(() => {});
    }
    return () => {
      audioEngine.stop();
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
      }
    };
  }, []);

  // Load current slide full image
  useEffect(() => {
    if (!activePhoto) return;
    let cancelled = false;
    let url: string | null = null;
    loadDecryptedFullUrl(backend, dek, activePhoto)
      .then((u) => {
        if (cancelled) {
          URL.revokeObjectURL(u);
          return;
        }
        url = u;
        setImgUrl(u);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [activePhoto?.id, backend, dek]);

  // Auto-advance timer
  useEffect(() => {
    if (!playing || orderedPhotos.length <= 1) return;
    const id = window.setInterval(() => {
      setCurrentIdx((i) => (i + 1) % orderedPhotos.length);
    }, intervalSec * 1000);
    return () => window.clearInterval(id);
  }, [playing, intervalSec, orderedPhotos.length]);

  const startMusicSelection = async (mode: MusicPlayMode, trackIdxOverride?: number) => {
    setMusicMode(mode);
    if (mode === 'off') {
      audioEngine.stop();
      setMusicStarted(false);
      return;
    }

    setMusicStarted(true);
    if (mode.startsWith('builtin:')) {
      audioEngine.playBuiltin(mode as BuiltinTrackId);
      return;
    }

    if (musicLibrary.length === 0) {
      audioEngine.stop();
      return;
    }

    if (mode.startsWith('custom:track:')) {
      const id = mode.slice('custom:track:'.length);
      const track = musicLibrary.find((m) => m.id === id) || musicLibrary[0];
      const blob = await loadDecryptedMusicBlob(backend, dek, track);
      await audioEngine.playCustomBlob(blob, true);
      return;
    }

    const idx = trackIdxOverride !== undefined ? trackIdxOverride : customTrackIdx;
    const track = musicLibrary[idx % musicLibrary.length];
    const blob = await loadDecryptedMusicBlob(backend, dek, track);
    await audioEngine.playCustomBlob(blob, false, () => {
      const next =
        mode === 'custom:shuffle'
          ? Math.floor(Math.random() * musicLibrary.length)
          : (idx + 1) % musicLibrary.length;
      setCustomTrackIdx(next);
      void startMusicSelection(mode, next);
    });
  };

  // Start default gentle music immediately (since modal opened from user click!)
  useEffect(() => {
    void startMusicSelection('builtin:moonlight');
  }, []);

  if (!activePhoto) return null;

  return (
    <div
      className="slideshow-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="โหมดกรอบรูปสไลด์โชว์"
      onClick={() => setShowHud((v) => !v)}
    >
      {imgUrl && (
        <img key={activePhoto.id} className="slideshow-img" src={imgUrl} alt={activePhoto.title} />
      )}

      {showHud && (
        <div className="slideshow-top-pill" onClick={(e) => e.stopPropagation()}>
          <div>
            กรอบรูปสไลด์โชว์ • {activePhoto.title} ({(currentIdx % orderedPhotos.length) + 1}/{orderedPhotos.length})
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ color: '#fff', minHeight: 30, padding: '4px 10px' }}
            onClick={() => {
              audioEngine.stop();
              onClose();
            }}
          >
            <X size={16} /> ออก
          </button>
        </div>
      )}

      <div className={`slideshow-hud ${showHud ? '' : 'hidden'}`} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ background: 'rgba(255,255,255,0.12)', color: '#fff', borderColor: 'rgba(255,255,255,0.2)' }}
            onClick={() => setCurrentIdx((i) => (i - 1 + orderedPhotos.length) % orderedPhotos.length)}
            aria-label="ภาพก่อนหน้า"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setPlaying((p) => !p)}
          >
            {playing ? <Pause size={15} /> : <Play size={15} />}
            {playing ? 'พัก' : 'เล่นต่อ'}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ background: 'rgba(255,255,255,0.12)', color: '#fff', borderColor: 'rgba(255,255,255,0.2)' }}
            onClick={() => setCurrentIdx((i) => (i + 1) % orderedPhotos.length)}
            aria-label="ภาพถัดไป"
          >
            <ChevronRight size={16} />
          </button>
          <button
            type="button"
            className={`btn btn-sm ${shuffle ? 'btn-primary' : 'btn-secondary'}`}
            style={!shuffle ? { background: 'rgba(255,255,255,0.12)', color: '#fff', borderColor: 'rgba(255,255,255,0.2)' } : undefined}
            onClick={() => setShuffle((s) => !s)}
            title="สุ่มลำดับภาพ"
          >
            <Shuffle size={15} /> สุ่ม
          </button>
          <select
            className="select"
            aria-label="เวลาเปลี่ยนภาพ"
            style={{
              width: 'auto',
              padding: '6px 10px',
              background: '#1C1C26',
              color: '#fff',
              borderColor: 'rgba(255,255,255,0.2)',
            }}
            value={intervalSec}
            onChange={(e) => setIntervalSec(Number(e.target.value))}
          >
            <option value={3}>3 วินาที</option>
            <option value={5}>5 วินาที</option>
            <option value={10}>10 วินาที</option>
            <option value={30}>30 วินาที</option>
          </select>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Music size={16} />
          <select
            className="select"
            aria-label="เลือกเพลงคลอ"
            style={{
              width: 'auto',
              maxWidth: 230,
              padding: '6px 10px',
              background: '#1C1C26',
              color: '#fff',
              borderColor: 'rgba(255,255,255,0.2)',
            }}
            value={musicMode}
            onChange={(e) => void startMusicSelection(e.target.value as MusicPlayMode)}
          >
            <option value="off">ปิดเสียงเพลง</option>
            <optgroup label="เพลงคลอในตัว (ออฟไลน์)">
              {BUILTIN_TRACKS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </optgroup>
            {musicLibrary.length > 0 && (
              <optgroup label="คลังเพลงส่วนตัวของฉัน">
                <option value="custom:playlist">เล่นวนทั้งคลัง ({musicLibrary.length} เพลง)</option>
                <option value="custom:shuffle">สุ่มเพลงในคลัง</option>
                {musicLibrary.map((m) => (
                  <option key={m.id} value={`custom:track:${m.id}`}>
                    ♪ {m.title}
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ color: '#fff' }}
            onClick={() => {
              const next = !muted;
              setMuted(next);
              audioEngine.setMuted(next);
              if (!musicStarted && musicMode !== 'off') {
                void startMusicSelection(musicMode);
              }
            }}
            aria-label="ปิดหรือเปิดเสียง"
          >
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>

          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => {
              const v = Number(e.target.value);
              setVolume(v);
              audioEngine.setVolume(v);
            }}
            aria-label="ระดับเสียง"
            style={{ width: 78, accentColor: 'var(--accent)' }}
          />
        </div>
      </div>
    </div>
  );
};
