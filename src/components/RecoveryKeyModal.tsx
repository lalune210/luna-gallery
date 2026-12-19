import React, { useState } from 'react';
import { Check, Copy, Download, KeyRound, ShieldAlert } from 'lucide-react';
import { downloadRecoveryKitTxt } from '../lib/vaultService';
import type { VaultScope } from '../lib/types';

interface RecoveryKeyModalProps {
  scope: VaultScope;
  recoveryKey: string;
  onConfirm: () => void;
}

export const RecoveryKeyModal: React.FC<RecoveryKeyModalProps> = ({
  scope,
  recoveryKey,
  onConfirm,
}) => {
  const [copied, setCopied] = useState(false);
  const [savedChecked, setSavedChecked] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(recoveryKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // fallback
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card" role="dialog" aria-modal="true" aria-label="ชุดรหัสกู้คืน">
        <div className="modal-header">
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <KeyRound size={20} />
            ชุดรหัสกู้คืน ({scope === 'normal' ? 'คลังหลัก' : 'ห้องลับ'})
          </h2>
        </div>

        <div className="alert alert-info" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          <ShieldAlert size={20} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            กรุณาจดหรือดาวน์โหลดรหัสนี้เก็บไว้ในที่ปลอดภัย รหัสนี้จะแสดงเพียงครั้งเดียว ใช้สำหรับกู้ภาพคืนหากคุณลืมรหัสผ่าน
          </div>
        </div>

        <div className="recovery-box" data-testid="recovery-key-value">
          {recoveryKey}
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
          <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={handleCopy}>
            {copied ? <Check size={16} /> : <Copy size={16} />}
            {copied ? 'คัดลอกแล้ว' : 'คัดลอกรหัส'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ flex: 1 }}
            onClick={() => downloadRecoveryKitTxt(scope, recoveryKey)}
          >
            <Download size={16} />
            ดาวน์โหลดไฟล์ .txt
          </button>
        </div>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 13.5,
            marginBottom: 16,
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={savedChecked}
            onChange={(e) => setSavedChecked(e.target.checked)}
            style={{ width: 17, height: 17, accentColor: 'var(--accent)' }}
          />
          ฉันได้จดหรือบันทึกรหัสกู้คืนนี้เก็บไว้เรียบร้อยแล้ว
        </label>

        <button
          type="button"
          className="btn btn-primary w-full"
          disabled={!savedChecked}
          onClick={onConfirm}
        >
          เริ่มใช้งาน{scope === 'normal' ? 'แกลเลอรี' : 'ห้องลับ'}
        </button>
      </div>
    </div>
  );
};
