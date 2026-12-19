import React, { useEffect, useRef, useState } from 'react';
import { Check, Heart, Image as ImageIcon } from 'lucide-react';
import { formatBytes, type StorageBackend } from '../lib/storage';
import type { PhotoItem } from '../lib/types';
import { loadDecryptedThumbUrl } from '../lib/vaultService';

interface PhotoCardProps {
  photo: PhotoItem;
  backend: StorageBackend;
  dek: CryptoKey;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onToggleFavorite: (photo: PhotoItem) => void;
  onOpen: () => void;
}

export const PhotoCard: React.FC<PhotoCardProps> = ({
  photo,
  backend,
  dek,
  selected,
  onToggleSelect,
  onToggleFavorite,
  onOpen,
}) => {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = cardRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: '180px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let url: string | null = null;

    loadDecryptedThumbUrl(backend, dek, photo)
      .then((u) => {
        if (cancelled) {
          URL.revokeObjectURL(u);
          return;
        }
        url = u;
        setThumbUrl(u);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [visible, photo.thumbKey, backend, dek]);

  return (
    <div
      ref={cardRef}
      className={`photo-card ${selected ? 'selected' : ''}`}
      onClick={onOpen}
      data-testid="photo-card"
    >
      <div className="photo-thumb-box">
        {thumbUrl ? (
          <img src={thumbUrl} alt={photo.title} loading="lazy" />
        ) : (
          <ImageIcon size={28} style={{ opacity: 0.3 }} />
        )}

        <button
          type="button"
          className={`photo-select-btn ${selected ? 'checked' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleSelect(photo.id);
          }}
          aria-label="เลือกภาพ"
        >
          {selected && <Check size={15} />}
        </button>

        <button
          type="button"
          className={`photo-fav-badge ${photo.favorite ? 'fav' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite(photo);
          }}
          aria-label="รายการโปรด"
        >
          <Heart size={15} fill={photo.favorite ? '#FF4D6D' : 'none'} />
        </button>
      </div>

      <div className="photo-meta">
        <div className="photo-title" title={photo.title}>
          {photo.title}
        </div>
        <div className="photo-sub">
          <span>{formatBytes(photo.size)}</span>
          <span>{new Date(photo.createdAt).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })}</span>
        </div>
        {photo.tags.length > 0 && (
          <div className="tag-row">
            {photo.tags.slice(0, 3).map((tag) => (
              <span key={tag} className="tag-pill">
                #{tag}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
