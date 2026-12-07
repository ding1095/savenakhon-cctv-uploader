#!/usr/bin/env bash
set -euo pipefail

# SaveNakhon CCTV 24/7 Auto-Uploader Installer for Ubuntu/Debian Linux VPS

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
    echo "กรุณารันด้วยสิทธิ์ root หรือ sudo: sudo bash install_linux_vps.sh"
    exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="/opt/savenakhon-cctv"
ENV_FILE="/etc/savenakhon-cctv.env"
SERVICE_FILE="/etc/systemd/system/savenakhon-cctv-uploader.service"

if [[ ! -f "${SCRIPT_DIR}/capture_and_upload.js" ]]; then
    echo "❌ ไม่พบไฟล์ ${SCRIPT_DIR}/capture_and_upload.js"
    exit 1
fi

echo "=== 1/4 ตรวจสอบและติดตั้ง Node.js 22 และ Chromium ==="
NEED_NODE=0
if ! command -v node >/dev/null 2>&1; then
    NEED_NODE=1
else
    NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)"
    if [[ "${NODE_MAJOR}" -lt 20 ]]; then
        NEED_NODE=1
    fi
fi

apt-get update -y
apt-get install -y ca-certificates curl gnupg

if [[ "${NEED_NODE}" -eq 1 ]]; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
    apt-get install -y nodejs
fi

BROWSER_BIN=""
for cand in /usr/bin/google-chrome-stable /usr/bin/google-chrome /usr/bin/chromium /usr/bin/chromium-browser /snap/bin/chromium; do
    if [[ -x "${cand}" ]]; then
        BROWSER_BIN="${cand}"
        break
    fi
done

if [[ -z "${BROWSER_BIN}" ]]; then
    apt-get install -y chromium || apt-get install -y chromium-browser
    for cand in /usr/bin/chromium /usr/bin/chromium-browser /usr/bin/google-chrome; do
        if [[ -x "${cand}" ]]; then
            BROWSER_BIN="${cand}"
            break
        fi
    done
fi

if [[ -z "${BROWSER_BIN}" ]]; then
    echo "❌ ติดตั้ง Chromium/Chrome ไม่สำเร็จ กรุณาติดตั้งด้วยตนเองแล้วตั้ง BROWSER_PATH ใน ${ENV_FILE}"
    exit 1
fi

echo "=== 2/4 ติดตั้งไฟล์สคริปต์ลง ${APP_DIR} ==="
mkdir -p "${APP_DIR}"
cp "${SCRIPT_DIR}/capture_and_upload.js" "${APP_DIR}/capture_and_upload.js"
chmod 755 "${APP_DIR}/capture_and_upload.js"

echo "=== 3/4 ตั้งค่า SITE_URL และ UPLOAD_TOKEN ==="
DEFAULT_SITE_URL="https://nics-ai.cloud/savenakhon"
read -r -p "URL เว็บไซต์ [${DEFAULT_SITE_URL}]: " INPUT_SITE_URL
SITE_URL="${INPUT_SITE_URL:-$DEFAULT_SITE_URL}"
SITE_URL="${SITE_URL%/}"

UPLOAD_TOKEN=""
while [[ -z "${UPLOAD_TOKEN}" ]]; do
    read -r -p "วาง Upload Token จากหน้า Admin: " RAW_TOK
    if [[ "${RAW_TOK}" =~ token=([a-fA-F0-9]{16,64}) ]]; then
        RAW_TOK="${BASH_REMATCH[1]}"
    fi
    if [[ "${RAW_TOK}" =~ ^[a-fA-F0-9]{16,64}$ ]]; then
        UPLOAD_TOKEN="${RAW_TOK}"
    else
        echo "⚠️ Token ไม่ถูกต้อง (ต้องเป็นตัวเลข/ตัวอักษร hex 16-64 ตัว)"
    fi
done

cat > "${ENV_FILE}" <<EOF
SITE_URL=${SITE_URL}
UPLOAD_TOKEN=${UPLOAD_TOKEN}
INTERVAL_MINUTES=15
CAPTURE_RID_SNAPSHOTS=true
CAPTURE_WEBRTC_STREAMS=true
WINDOW_WIDTH=960
WINDOW_HEIGHT=540
VIDEO_WAIT_MS=14000
BROWSER_PATH=${BROWSER_BIN}
NO_FILE_LOG=1
EOF
chmod 600 "${ENV_FILE}"

echo "=== 4/4 สร้างและเริ่ม systemd service (${SERVICE_FILE}) ==="
NODE_BIN="$(command -v node)"
cat > "${SERVICE_FILE}" <<EOF
[Unit]
Description=SaveNakhon CCTV 6-Hour Timelapse Auto-Uploader
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=${ENV_FILE}
WorkingDirectory=${APP_DIR}
ExecStart=${NODE_BIN} ${APP_DIR}/capture_and_upload.js --daemon
Restart=always
RestartSec=30

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now savenakhon-cctv-uploader.service

echo ""
echo "✅ ติดตั้งและเริ่มทำงาน 24 ชั่วโมงเรียบร้อยแล้ว!"
echo "   ตรวจสอบสถานะ: systemctl status savenakhon-cctv-uploader --no-pager"
echo "   ดู log สด:      journalctl -u savenakhon-cctv-uploader -f"
