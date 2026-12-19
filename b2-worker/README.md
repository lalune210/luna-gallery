# Luna Vault — Backblaze B2 Cloudflare Worker

ตัวกลาง (Proxy) ขนาดเบาบน Cloudflare Workers แผนฟรี สำหรับเชื่อมเว็บแอป **Luna Vault** เข้ากับ **Backblaze B2 Private Bucket** (ฟรี 10 GB ไม่ต้องผูกบัตร) โดยเก็บคีย์ Backblaze B2 ไว้เป็นความลับฝั่งเซิร์ฟเวอร์

## จุดเด่นด้านความปลอดภัย
- ลงนามคำขอ **AWS SigV4** ด้วย Web Crypto API ในตัว (ไม่พึ่งไลบรารีหนัก)
- ล็อกสิทธิ์เข้าถึงด้วยหัวข้อ `X-Vault-Token` (`VAULT_ACCESS_TOKEN`) และจำกัด CORS เฉพาะ `https://lalune210.github.io`
- ไฟล์ที่ส่งผ่าน Worker ทั้งหมดถูกเข้ารหัส **AES-256-GCM** มาจากเครื่องผู้ใช้แล้ว (Zero-Knowledge)

## ขั้นตอน Deploy ขึ้น Cloudflare Workers (ฟรี)
1. แก้ไขไฟล์ `wrangler.toml` ใส่ค่า `B2_ENDPOINT`, `B2_REGION` และ `B2_BUCKET` จากหน้า Backblaze B2 ของคุณ
2. ตั้งค่าความลับ 3 ตัว (ห้ามใส่ในโค้ด):
   ```bash
   npx wrangler secret put B2_KEY_ID
   npx wrangler secret put B2_APP_KEY
   npx wrangler secret put VAULT_ACCESS_TOKEN
   ```
   *(สำหรับ `VAULT_ACCESS_TOKEN` ให้ตั้งรหัสผ่านสุ่มยาว ๆ ของคุณเอง แล้วนำไปกรอกในหน้าตั้งค่าของแอป Luna Vault)*
3. Deploy ขึ้น Cloudflare:
   ```bash
   npx wrangler deploy
   ```
4. นำ URL ที่ได้ (เช่น `https://luna-vault-b2-worker.xxx.workers.dev`) และ `VAULT_ACCESS_TOKEN` ไปใส่ที่ **ตั้งค่า → เชื่อมต่อคลาวด์ Backblaze B2** ในแอป Luna Vault

## ทดสอบอัตโนมัติ
```bash
npm test
```
