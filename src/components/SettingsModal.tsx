import React, { useState } from 'react';
import { Cloud, CloudUpload, HardDrive, RefreshCw, Save, Shield, X } from 'lucide-react';
import { B2WorkerBackend, LocalIndexedDBBackend, migrateLocalToB2 } from '../lib/storage';
import type { AppSettings } from '../lib/types';

interface SettingsModalProps {
  settings: AppSettings;
  onSave: (next: AppSettings) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ settings, onSave, onClose }) => {
  const [draft, setDraft] = useState<AppSettings>({ ...settings });
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [migrating, setMigrating] = useState(false);
  const [migrateStatus, setMigrateStatus] = useState<string | null>(null);

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const b2 = new B2WorkerBackend(draft.workerUrl, draft.accessToken);
      const res = await b2.healthCheck();
      setTestResult({ ok: res.ok, message: res.message });
    } finally {
      setTesting(false);
    }
  };

  const handleMigrate = async () => {
    if (!draft.workerUrl.trim()) {
      setTestResult({ ok: false, message: 'กรุณาระบุ Worker URL ก่อนซิงค์ข้อมูล' });
      return;
    }
    setMigrating(true);
    setMigrateStatus('กำลังเตรียมรายการไฟล์เข้ารหัส...');
    try {
      const local = new LocalIndexedDBBackend();
      const b2 = new B2WorkerBackend(draft.workerUrl, draft.accessToken);
      const res = await migrateLocalToB2(local, b2, (done, total, key) => {
        setMigrateStatus(`กำลังส่งไฟล์ขึ้น B2 (${done}/${total}): ${key}`);
      });
      setMigrateStatus(`ซิงค์เสร็จสิ้น: สำเร็จ ${res.migrated} ไฟล์${res.failed ? `, ล้มเหลว ${res.failed} ไฟล์` : ''}`);
    } catch (err) {
      setMigrateStatus(`เกิดข้อผิดพลาด: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setMigrating(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="ตั้งค่าระบบและคลาวด์">
        <div className="modal-header">
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Shield size={20} /> ตั้งค่าความปลอดภัย & คลาวด์ B2
          </h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="field">
          <label>ล็อกอัตโนมัติเมื่อไม่ได้ใช้งาน (Auto-Lock)</label>
          <select
            className="select"
            value={draft.autoLockMinutes}
            onChange={(e) => setDraft({ ...draft, autoLockMinutes: Number(e.target.value) })}
          >
            <option value={5}>5 นาที</option>
            <option value={10}>10 นาที (แนะนำ)</option>
            <option value={15}>15 นาที</option>
            <option value={30}>30 นาที</option>
            <option value={0}>ปิดการล็อกอัตโนมัติ</option>
          </select>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
          <label className="toggle-chip">
            <input
              type="checkbox"
              checked={draft.defaultUploadCompress}
              onChange={(e) => setDraft({ ...draft, defaultUploadCompress: e.target.checked })}
            />
            บีบอัด WebP คุณภาพสูงเป็นค่าเริ่มต้น
          </label>
          <label className="toggle-chip">
            <input
              type="checkbox"
              checked={draft.defaultStripExif}
              onChange={(e) => setDraft({ ...draft, defaultStripExif: e.target.checked })}
            />
            ล้างพิกัด GPS / EXIF อัตโนมัติ
          </label>
        </div>

        <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '14px 0' }} />

        <div className="field">
          <label>โหมดจัดเก็บไฟล์เข้ารหัส</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className={`btn btn-sm ${draft.storageMode === 'local' ? 'btn-primary' : 'btn-secondary'}`}
              style={{ flex: 1 }}
              onClick={() => setDraft({ ...draft, storageMode: 'local' })}
            >
              <HardDrive size={15} /> ในเครื่อง (IndexedDB)
            </button>
            <button
              type="button"
              className={`btn btn-sm ${draft.storageMode === 'b2' ? 'btn-primary' : 'btn-secondary'}`}
              style={{ flex: 1 }}
              onClick={() => setDraft({ ...draft, storageMode: 'b2' })}
            >
              <Cloud size={15} /> คลาวด์ Backblaze B2
            </button>
          </div>
        </div>

        <div className="alert alert-info" style={{ fontSize: 12.5 }}>
          <strong>วิธีเปิดซิงค์คลาวด์บนเครื่องนี้ (2 ขั้นตอน):</strong>
          <ol style={{ margin: '6px 0 0', paddingLeft: 20, lineHeight: 1.6 }}>
            <li>
              เลือก <strong>คลาวด์ Backblaze B2</strong> ด้านบน แล้ววาง <strong>Vault Access Token</strong> ในช่องด้านล่าง
              (Worker URL ใส่ไว้ให้แล้ว)
            </li>
            <li>
              กด <strong>ทดสอบการเชื่อมต่อ</strong> ให้ขึ้นว่าสำเร็จ จากนั้นกด <strong>ย้ายข้อมูลจากเครื่องขึ้นคลาวด์</strong> แล้วกด <strong>บันทึกการตั้งค่า</strong>
            </li>
          </ol>
          <div style={{ marginTop: 6 }}>
            ไฟล์ทั้งหมดถูกเข้ารหัส AES-256-GCM บนเครื่องก่อนส่งขึ้น Backblaze B2 (Bucket <code>lune-vault</code>, ฟรี 10 GB) เสมอ
          </div>
        </div>

        <div className="field">
          <label>Cloudflare Worker URL</label>
          <input
            className="input"
            type="url"
            placeholder="https://luna-gallery-b2.clipboard-k7m2.workers.dev"
            value={draft.workerUrl}
            onChange={(e) => setDraft({ ...draft, workerUrl: e.target.value })}
          />
        </div>

        <div className="field">
          <label>Vault Access Token (X-Vault-Token)</label>
          <input
            className="input"
            type="password"
            placeholder="วาง Vault Access Token ที่นี่"
            data-testid="b2-access-token"
            value={draft.accessToken}
            onChange={(e) => setDraft({ ...draft, accessToken: e.target.value })}
          />
        </div>

        {testResult && (
          <div className={`alert ${testResult.ok ? 'alert-info' : 'alert-error'}`}>
            {testResult.message}
          </div>
        )}

        {migrateStatus && <div className="alert alert-info">{migrateStatus}</div>}

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
          <button type="button" className="btn btn-secondary btn-sm" disabled={testing} onClick={handleTest} data-testid="test-b2-connection">
            <RefreshCw size={14} /> {testing ? 'กำลังทดสอบ...' : 'ทดสอบการเชื่อมต่อ'}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={migrating} onClick={handleMigrate} data-testid="migrate-to-b2">
            <CloudUpload size={14} /> {migrating ? 'กำลังย้ายข้อมูล...' : 'ย้ายข้อมูลจากเครื่องขึ้นคลาวด์'}
          </button>
        </div>

        <button
          type="button"
          className="btn btn-primary w-full"
          onClick={() => {
            onSave(draft);
            onClose();
          }}
        >
          <Save size={16} /> บันทึกการตั้งค่า
        </button>
      </div>
    </div>
  );
};
