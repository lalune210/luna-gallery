import React, { useRef, useState } from 'react';
import { Music, Play, Square, Trash2, Upload, Volume2, X } from 'lucide-react';
import { audioEngine, BUILTIN_TRACKS } from '../lib/audioEngine';
import { formatBytes, type StorageBackend } from '../lib/storage';
import type { BuiltinTrackId, MusicItem } from '../lib/types';
import { loadDecryptedMusicBlob } from '../lib/vaultService';

interface MusicDrawerModalProps {
  musicLibrary: MusicItem[];
  backend: StorageBackend;
  dek: CryptoKey;
  onUploadFiles: (files: FileList) => Promise<void>;
  onDeleteTrack: (track: MusicItem) => Promise<void>;
  onClose: () => void;
}

export const MusicDrawerModal: React.FC<MusicDrawerModalProps> = ({
  musicLibrary,
  backend,
  dek,
  onUploadFiles,
  onDeleteTrack,
  onClose,
}) => {
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [volume, setVolume] = useState(audioEngine.getVolume());
  const fileRef = useRef<HTMLInputElement>(null);

  const handleStop = () => {
    audioEngine.stop();
    setPlayingId(null);
  };

  const handlePlayBuiltin = (id: BuiltinTrackId) => {
    if (playingId === id) {
      handleStop();
      return;
    }
    audioEngine.playBuiltin(id);
    setPlayingId(id);
  };

  const handlePlayCustom = async (track: MusicItem) => {
    if (playingId === track.id) {
      handleStop();
      return;
    }
    const blob = await loadDecryptedMusicBlob(backend, dek, track);
    await audioEngine.playCustomBlob(blob, false, () => setPlayingId(null));
    setPlayingId(track.id);
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      await onUploadFiles(files);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="คลังเพลงคลอ">
        <div className="modal-header">
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Music size={20} /> คลังเพลงคลอส่วนตัว
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              handleStop();
              onClose();
            }}
          >
            <X size={18} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <Volume2 size={16} />
          <span style={{ fontSize: 13 }}>ระดับเสียง</span>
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
            style={{ flex: 1, accentColor: 'var(--accent)' }}
          />
          {playingId && (
            <button type="button" className="btn btn-danger btn-sm" onClick={handleStop}>
              <Square size={14} /> หยุด
            </button>
          )}
        </div>

        <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 8 }}>
          เพลงคลอในตัว (ใช้งานได้ทันทีแบบออฟไลน์)
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 18 }}>
          {BUILTIN_TRACKS.map((t) => (
            <div
              key={t.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 12px',
                borderRadius: 12,
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border)',
              }}
            >
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>{t.name}</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{t.subtitle}</div>
              </div>
              <button
                type="button"
                className={`btn btn-sm ${playingId === t.id ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => handlePlayBuiltin(t.id)}
              >
                {playingId === t.id ? <Square size={14} /> : <Play size={14} />}
                {playingId === t.id ? 'หยุด' : 'ลองฟัง'}
              </button>
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-muted)' }}>
            เพลงส่วนตัวที่เข้ารหัสไว้ ({musicLibrary.length} เพลง)
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="audio/mpeg,audio/mp4,audio/ogg,audio/wav,.mp3,.m4a,.ogg,.wav"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => void handleFiles(e.target.files)}
          />
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
          >
            <Upload size={14} />
            {uploading ? 'กำลังเข้ารหัสเพลง...' : 'เพิ่มไฟล์เพลง (MP3/M4A/WAV)'}
          </button>
        </div>

        {musicLibrary.length === 0 ? (
          <div className="alert alert-info" style={{ marginBottom: 0 }}>
            ยังไม่มีเพลงส่วนตัว คุณสามารถอัปโหลด MP3 / M4A / OGG / WAV เพื่อเก็บเข้ารหัส AES-256 และใช้เปิดคลอในสไลด์โชว์ข้ามเครื่องได้
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {musicLibrary.map((track) => (
              <div
                key={track.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '9px 12px',
                  borderRadius: 12,
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border)',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    ♪ {track.title}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{formatBytes(track.size)}</div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${playingId === track.id ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => void handlePlayCustom(track)}
                  >
                    {playingId === track.id ? <Square size={14} /> : <Play size={14} />}
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => {
                      if (playingId === track.id) handleStop();
                      void onDeleteTrack(track);
                    }}
                    aria-label="ลบเพลง"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
