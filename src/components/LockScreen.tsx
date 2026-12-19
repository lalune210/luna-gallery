import React, { useState } from 'react';
import { KeyRound, Lock, ShieldCheck, Settings, ArrowLeft, Eye, EyeOff } from 'lucide-react';
import type { VaultScope } from '../lib/types';

interface LockScreenProps {
  scope: VaultScope;
  hasExistingVault: boolean;
  onSetup: (password: string) => Promise<void>;
  onUnlock: (password: string) => Promise<void>;
  onRecover: (recoveryKey: string, newPassword: string) => Promise<void>;
  onCancelHidden?: () => void;
  onOpenSettings?: () => void;
  storageMode: 'local' | 'b2';
}

export const LockScreen: React.FC<LockScreenProps> = ({
  scope,
  hasExistingVault,
  onSetup,
  onUnlock,
  onRecover,
  onCancelHidden,
  onOpenSettings,
  storageMode,
}) => {
  const [mode, setMode] = useState<'main' | 'recover'>('main');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSecret = scope === 'hidden';
  const mascotSrc = isSecret ? 'art/mascot-secret.webp' : 'art/mascot-day.webp';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'recover') {
      if (!recoveryKey.trim()) {
        setError('กรุณากรอกรหัสกู้คืน (Recovery Key)');
        return;
      }
      if (password.length < 4) {
        setError('รหัสผ่านใหม่ต้องยาวอย่างน้อย 4 ตัวอักษร');
        return;
      }
      if (password !== confirmPassword) {
        setError('รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน');
        return;
      }
      setBusy(true);
      try {
        await onRecover(recoveryKey.trim(), password);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'รหัสกู้คืนไม่ถูกต้อง');
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!hasExistingVault) {
      if (password.length < 4) {
        setError('รหัสผ่านควรยาวอย่างน้อย 4 ตัวอักษร');
        return;
      }
      if (password !== confirmPassword) {
        setError('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
        return;
      }
      setBusy(true);
      try {
        await onSetup(password);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'สร้างคลังไม่สำเร็จ');
      } finally {
        setBusy(false);
      }
    } else {
      if (!password) {
        setError('กรุณากรอกรหัสผ่าน');
        return;
      }
      setBusy(true);
      try {
        await onUnlock(password);
      } catch {
        setError('รหัสผ่านไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง');
      } finally {
        setBusy(false);
      }
    }
  };

  return (
    <div className="lock-page" data-theme={isSecret ? 'secret' : 'day'}>
      <div className="lock-card">
        <div className="lock-art-wrap">
          <img
            src={mascotSrc}
            alt={isSecret ? 'มูน ลูน่า และดับเบิ้ล ในห้องลับ' : 'มูน ลูน่า และดับเบิ้ล แกลเลอรีส่วนตัว'}
          />
          <span className="lock-art-badge">
            {isSecret ? 'ห้องลับเข้ารหัสชั้นที่ 2 (AES-256)' : 'Luna Vault • Zero-Knowledge E2EE'}
          </span>
        </div>

        <div className="lock-body">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <h1 className="lock-title">
              <Lock size={20} />
              {isSecret
                ? hasExistingVault
                  ? 'ปลดล็อกห้องลับ'
                  : 'สร้างรหัสผ่านห้องลับ'
                : hasExistingVault
                  ? 'ปลดล็อก Luna Vault'
                  : 'สร้างคลังภาพส่วนตัว'}
            </h1>
            {!isSecret && onOpenSettings && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={onOpenSettings}
                title="ตั้งค่าการเชื่อมต่อคลาวด์"
              >
                <Settings size={16} />
              </button>
            )}
          </div>

          <p className="lock-sub">
            {isSecret
              ? hasExistingVault
                ? 'กรอกรหัสผ่านเฉพาะของห้องลับ (แยกคีย์เข้ารหัสคนละชุดกับแกลเลอรีหลัก)'
                : 'ตั้งรหัสผ่านแยกสำหรับห้องลับ ภาพในห้องนี้จะถูกเข้ารหัสด้วยคีย์เฉพาะและไม่แสดงในหน้าปกติหรือผลค้นหา'
              : hasExistingVault
                ? `ภาพและโฟลเดอร์ทั้งหมดถูกเข้ารหัส AES-256-GCM ฝั่งเครื่อง (${storageMode === 'b2' ? 'เชื่อมต่อ Backblaze B2' : 'โหมดเข้ารหัสในเครื่อง'})`
                : 'ตั้งรหัสผ่านส่วนตัวสำหรับเข้ารหัสภาพและเพลงของคุณก่อนจัดเก็บ ไม่มีใครเปิดดูได้แม้แต่เซิร์ฟเวอร์'}
          </p>

          {error && <div className="alert alert-error">{error}</div>}

          <form onSubmit={handleSubmit}>
            {mode === 'recover' && (
              <div className="field">
                <label>รหัสกู้คืน (Recovery Key)</label>
                <input
                  className="input"
                  type="text"
                  placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                  value={recoveryKey}
                  onChange={(e) => setRecoveryKey(e.target.value)}
                  autoComplete="off"
                />
              </div>
            )}

            <div className="field">
              <label>
                {mode === 'recover'
                  ? 'ตั้งรหัสผ่านใหม่'
                  : hasExistingVault
                    ? isSecret
                      ? 'รหัสผ่านห้องลับ'
                      : 'รหัสผ่านคลังภาพ'
                    : isSecret
                      ? 'ตั้งรหัสผ่านห้องลับ'
                      : 'ตั้งรหัสผ่านคลังภาพ'}
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  className="input"
                  type={showPw ? 'text' : 'password'}
                  placeholder="กรอกรหัสผ่าน..."
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoFocus
                  style={{ paddingRight: 42 }}
                />
                <button
                  type="button"
                  onClick={() => setShowPw((v) => !v)}
                  style={{
                    position: 'absolute',
                    right: 8,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    padding: 6,
                    color: 'var(--text-muted)',
                  }}
                  aria-label="แสดงหรือซ่อนรหัสผ่าน"
                >
                  {showPw ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>

            {(!hasExistingVault || mode === 'recover') && (
              <div className="field">
                <label>ยืนยันรหัสผ่านอีกครั้ง</label>
                <input
                  className="input"
                  type={showPw ? 'text' : 'password'}
                  placeholder="กรอกรหัสผ่านเดิมอีกครั้ง..."
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </div>
            )}

            <button className="btn btn-primary w-full" type="submit" disabled={busy}>
              <ShieldCheck size={18} />
              {busy
                ? 'กำลังถอดรหัสคีย์ AES-256...'
                : mode === 'recover'
                  ? 'กู้คืนคลังและตั้งรหัสผ่านใหม่'
                  : hasExistingVault
                    ? isSecret
                      ? 'เข้าสู่ห้องลับ'
                      : 'ปลดล็อกแกลเลอรี'
                    : isSecret
                      ? 'สร้างห้องลับเข้ารหัส'
                      : 'สร้างคลังภาพและรับรหัสกู้คืน'}
            </button>
          </form>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginTop: 14,
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            {isSecret && onCancelHidden && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onCancelHidden}>
                <ArrowLeft size={15} />
                กลับแกลเลอรีปกติ
              </button>
            )}

            {hasExistingVault && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setMode((m) => (m === 'main' ? 'recover' : 'main'));
                  setError(null);
                  setPassword('');
                  setConfirmPassword('');
                }}
              >
                <KeyRound size={15} />
                {mode === 'main' ? 'ลืมรหัสผ่าน? ใช้รหัสกู้คืน' : 'กลับไปกรอกรหัสผ่าน'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
