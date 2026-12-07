# ระบบอัปโหลดภาพและวิดีโอกล้อง CCTV ขึ้นเว็บอัตโนมัติ 24 ชั่วโมง (ไม่ต้องเปิด PC ทิ้งไว้)

โฟลเดอร์ `cloud_uploader/` ถูกแยกออกมาให้พร้อมนำไปรันบน Cloud ได้ทันที **โดยไม่ต้องนำไฟล์ PHP หรือรหัสผ่านฐานข้อมูลของเว็บขึ้นไปด้วย**

---

## วิธีที่ 1: รันฟรีบน GitHub Actions (ไม่ต้องเช่าเซิร์ฟเวอร์ ไม่ต้องเปิดคอม)

เหมาะสำหรับจับภาพ **กล้องวิดีโอ WebRTC ของเทศบาลทั้ง 4 จุด** (`#1`, `#4`, `#10`, `#11`) อัตโนมัติทุก 15 นาที ตลอด 24 ชม. ฟรี

1. สร้าง Repository ใหม่บน GitHub (เลือก **Private** หรือ Public ก็ได้ — ห้ามใส่ Token ลงในโค้ด)
2. อัปโหลด **เฉพาะไฟล์ทั้งหมดในโฟลเดอร์ `cloud_uploader/`** ขึ้นไปที่ root ของ Repository นั้น (ให้ `.github/workflows/cctv_timelapse.yml` อยู่ที่ root ของ repo)
3. ไปที่ **Settings → Secrets and variables → Actions → New repository secret**:
   - `UPLOAD_TOKEN` = วาง Upload Token จากหน้า Admin (`https://nics-ai.cloud/savenakhon/admin/` → แท็บ 2 → กล่อง Time-lapse)
   - `SITE_URL` = `https://nics-ai.cloud/savenakhon` *(ไม่ใส่ก็ได้ ระบบตั้งเป็นค่านี้ให้อยู่แล้ว)*
4. ไปที่แท็บ **Actions → SaveNakhon CCTV 6-Hour Timelapse Auto-Uploader → Enable workflow → Run workflow** เพื่อทดสอบรอบแรกทันที
5. หลังจากนั้น GitHub Actions จะทำงานเองทุก 15 นาที (`*/15 * * * *`) แม้ปิดคอมพิวเตอร์แล้ว

> **หมายเหตุเรื่องกล้องกรมชลประทาน (`telerid.rid.go.th` จุด `#6`, `#7`, `#8`):**
> เซิร์ฟเวอร์ของกรมชลประทานอาจบล็อก IP จากต่างประเทศ (เช่น GitHub Actions ที่รันบน US Azure หรือ Hostinger) แต่ระบบหน้าเว็บมี **Thailand Browser Auto-Sync** ช่วยเก็บภาพ RID ให้อยู่แล้ว และหากต้องการให้ทุกกล้องทั้ง RID + เทศบาล รันจาก IP ในประเทศไทย 100% ตลอด 24 ชม. ให้ใช้วิธีที่ 2 ด้านล่าง

---

## วิธีที่ 2: รันบน VPS ในไทย หรือ Docker (24 ชม. ครบทั้งภาพ RID + วิดีโอเทศบาล)

### แบบ A: Linux VPS (Ubuntu / Debian) 1 คำสั่งจบ
อัปโหลดโฟลเดอร์ `cloud_uploader/` ขึ้น VPS แล้วรัน:
```bash
sudo bash install_linux_vps.sh
```
สคริปต์จะติดตั้ง Node.js 22 + Chromium + สร้าง systemd service (`savenakhon-cctv-uploader.service`) ที่รีสตาร์ทตัวเองอัตโนมัติ

### แบบ B: Docker Compose
```bash
cp .env.example .env
# แก้ไข .env เพื่อใส่ UPLOAD_TOKEN ของคุณ
docker compose up -d --build
```
ดู log การทำงาน:
```bash
docker logs -f savenakhon-cctv-uploader
```
