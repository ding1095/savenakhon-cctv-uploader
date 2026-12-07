#!/usr/bin/env node
// capture_and_upload.js
// ระบบจับภาพและอัปโหลดกล้อง CCTV อัตโนมัติ (รองรับทั้ง Windows PC, Linux VPS, Docker และ GitHub Actions Cloud)
// ไม่ต้องติดตั้ง npm package เพิ่ม (ใช้ Node.js 20+ native fetch, FormData, Blob, WebSocket)

const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BASE_DIR = __dirname;
const CONFIG_PATH = path.join(BASE_DIR, 'config.json');
const LOG_PATH = path.join(BASE_DIR, 'last_run.log');
const MAX_LOG_BYTES = 100 * 1024;
const NO_FILE_LOG = ['1', 'true', 'yes'].includes(String(process.env.NO_FILE_LOG || '').trim().toLowerCase());

function formatBangkokTime(d = new Date()) {
    try {
        return d.toLocaleString('sv-SE', { timeZone: 'Asia/Bangkok', hour12: false });
    } catch (e) {
        return d.toISOString();
    }
}

function logLine(msg) {
    const line = `[${formatBangkokTime()}] ${msg}`;
    console.log(line);
    if (NO_FILE_LOG) return;
    try {
        if (fs.existsSync(LOG_PATH)) {
            const st = fs.statSync(LOG_PATH);
            if (st.size > MAX_LOG_BYTES) {
                const buf = fs.readFileSync(LOG_PATH);
                const keep = buf.subarray(Math.max(0, buf.length - 50 * 1024));
                const firstNl = keep.indexOf('\n');
                fs.writeFileSync(LOG_PATH, firstNl >= 0 ? keep.subarray(firstNl + 1) : keep);
            }
        }
        fs.appendFileSync(LOG_PATH, line + '\n', 'utf8');
    } catch (e) {}
}

function parseEnvBool(name, fallback) {
    const raw = process.env[name];
    if (raw === undefined || String(raw).trim() === '') return fallback;
    const v = String(raw).trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(v)) return true;
    if (['0', 'false', 'no', 'off'].includes(v)) return false;
    return fallback;
}

function parseEnvNum(name, fallback) {
    const raw = process.env[name];
    if (raw === undefined || String(raw).trim() === '') return fallback;
    const n = Number(raw);
    return Number.isFinite(n) ? n : fallback;
}

function loadConfig(isDryRun) {
    const defaults = {
        site_url: 'https://nics-ai.cloud/savenakhon',
        upload_token: '',
        interval_minutes: 15,
        capture_rid_snapshots: true,
        capture_webrtc_streams: true,
        window_width: 960,
        window_height: 540,
        video_wait_ms: 14000,
        browser_path: ''
    };

    let fileCfg = {};
    if (fs.existsSync(CONFIG_PATH)) {
        try {
            fileCfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) || {};
        } catch (e) {
            console.error('❌ ไฟล์ config.json ไม่ถูกต้องตามรูปแบบ JSON:', e.message);
            process.exit(1);
        }
    }

    const merged = { ...defaults, ...fileCfg };
    const cfg = {
        site_url: String(process.env.SITE_URL || merged.site_url || defaults.site_url).trim().replace(/\/+$/, ''),
        upload_token: String(process.env.UPLOAD_TOKEN !== undefined && process.env.UPLOAD_TOKEN !== '' ? process.env.UPLOAD_TOKEN : (merged.upload_token || '')).trim(),
        interval_minutes: Math.max(1, parseEnvNum('INTERVAL_MINUTES', Number(merged.interval_minutes) || 15)),
        capture_rid_snapshots: parseEnvBool('CAPTURE_RID_SNAPSHOTS', merged.capture_rid_snapshots !== false),
        capture_webrtc_streams: parseEnvBool('CAPTURE_WEBRTC_STREAMS', merged.capture_webrtc_streams !== false),
        window_width: Math.max(320, parseEnvNum('WINDOW_WIDTH', Number(merged.window_width) || 960)),
        window_height: Math.max(240, parseEnvNum('WINDOW_HEIGHT', Number(merged.window_height) || 540)),
        video_wait_ms: Math.max(4000, parseEnvNum('VIDEO_WAIT_MS', Number(merged.video_wait_ms) || 14000)),
        browser_path: String(process.env.BROWSER_PATH !== undefined && process.env.BROWSER_PATH !== '' ? process.env.BROWSER_PATH : (merged.browser_path || '')).trim()
    };

    if (!isDryRun && (!cfg.upload_token || cfg.upload_token.includes('PASTE_UPLOAD_TOKEN'))) {
        console.error('❌ ยังไม่ได้ตั้งค่า UPLOAD_TOKEN (ใน Environment Variable หรือไฟล์ config.json)');
        console.error('   คัดลอก Upload Token จากหน้า Admin -> แท็บ 2 -> กล่อง Time-lapse 6 ชม.');
        process.exit(1);
    }

    return cfg;
}

function findBrowserExecutable(configuredPath) {
    if (configuredPath && fs.existsSync(configuredPath)) {
        return configuredPath;
    }

    let candidates = [];
    if (process.platform === 'linux') {
        candidates = [
            '/usr/bin/google-chrome-stable',
            '/usr/bin/google-chrome',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
            '/snap/bin/chromium'
        ];
    } else if (process.platform === 'darwin') {
        candidates = [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/Applications/Chromium.app/Contents/MacOS/Chromium'
        ];
    } else {
        candidates = [
            path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
            path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
            path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
            path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe')
        ];
    }

    for (const p of candidates) {
        if (fs.existsSync(p)) return p;
    }
    return null;
}

function cleanStreamUrl(rawUrl, camName) {
    let raw = String(rawUrl || '').trim();
    for (let pass = 0; pass < 2; pass++) {
        raw = raw
            .replace(/&lt;/gi, '<')
            .replace(/&gt;/gi, '>')
            .replace(/&quot;/gi, '"')
            .replace(/&#0*39;/gi, "'")
            .replace(/&amp;/gi, '&');
    }
    const iframeMatch = raw.match(/src\s*=\s*["']([^"']+)["']/i);
    let actualUrl = (iframeMatch ? iframeMatch[1] : raw).trim();
    if (!/^https?:\/\//i.test(actualUrl)) {
        return '';
    }

    // Normalize generic or shorthand Municipal CCTV URLs
    if (/^https?:\/\/nstcctv\.nakhoncity\.org\/?$/i.test(actualUrl)) {
        const cname = String(camName || '');
        if (cname.includes('คลองท่าใหญ่')) {
            actualUrl = 'https://nstcctv.nakhoncity.org/cam/WL002_sub/';
        } else if (cname.includes('คลองหน้าเมือง')) {
            actualUrl = 'https://nstcctv.nakhoncity.org/cam/WL003_sub/';
        }
    } else {
        const shortNst = actualUrl.match(/^https?:\/\/nstcctv\.nakhoncity\.org\/([A-Za-z]{2}\d{3}(?:_sub)?)\/?$/i);
        if (shortNst) {
            actualUrl = `https://nstcctv.nakhoncity.org/cam/${shortNst[1]}/`;
        }
    }

    return actualUrl;
}

function isSnapshotUrl(url) {
    return /\.(jpeg|jpg|gif|png|webp)(\?.*)?$/i.test(url) ||
        url.includes('image.jpg') ||
        url.includes('telerid.rid.go.th');
}

function isYoutubeUrl(url) {
    return /(?:youtube\.com|youtu\.be)/i.test(url);
}

function buildCaptureTargetUrl(url) {
    if (/^https?:\/\/nstcctv\.nakhoncity\.org\//i.test(url)) {
        const base = url.replace(/\?.*$/, '');
        return `${base}?controls=false&muted=true&autoplay=true&playsinline=true`;
    }
    return url;
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function uploadCameraFrame(cfg, cam, jpegBuffer, force, isDryRun) {
    if (isDryRun) {
        logLine(`🧪 [DRY-RUN] #${cam.id} ${cam.name}: จับภาพสำเร็จ (${jpegBuffer.length} bytes)`);
        return { ok: true, dryRun: true };
    }

    for (let attempt = 1; attempt <= 2; attempt++) {
        try {
            const fd = new FormData();
            fd.append('camera_id', String(cam.id));
            fd.append('token', String(cfg.upload_token));
            fd.append('force', force ? '1' : '0');
            fd.append('image', new Blob([jpegBuffer], { type: 'image/jpeg' }), `cam_${cam.id}.jpg`);

            const endpoint = `${cfg.site_url}/api/cctv_timelapse.php?action=upload`;
            const res = await fetch(endpoint, {
                method: 'POST',
                body: fd,
                signal: AbortSignal.timeout(20000)
            });

            let data = null;
            try {
                data = await res.json();
            } catch (e) {}

            if (res.ok && data && data.success) {
                logLine(`✅ #${cam.id} ${cam.name}: บันทึกสำเร็จ (${data.count}/24 ภาพ)`);
                return { ok: true, count: data.count };
            }

            if (data && data.error === 'interval_not_elapsed') {
                logLine(`⏭️ #${cam.id} ${cam.name}: ข้ามรอบ (ยังไม่ครบ 15 นาที, มี ${data.count}/24 ภาพ)`);
                return { ok: true, skipped: true, count: data.count };
            }

            const errMsg = (data && data.error) ? data.error : `HTTP ${res.status}`;
            if (res.status >= 500 && attempt === 1) {
                await sleep(1000);
                continue;
            }
            logLine(`❌ #${cam.id} ${cam.name}: อัปโหลดไม่สำเร็จ (${errMsg})`);
            return { ok: false, error: errMsg };
        } catch (err) {
            if (attempt === 1) {
                await sleep(1000);
                continue;
            }
            logLine(`❌ #${cam.id} ${cam.name}: อัปโหลดล้มเหลว (${err.message})`);
            return { ok: false, error: err.message };
        }
    }
    return { ok: false, error: 'upload_failed' };
}

async function killBrowserSafe(proc, userDir) {
    if (proc && proc.exitCode === null) {
        try { proc.kill('SIGTERM'); } catch (e) {}
        await sleep(600);
        if (proc.exitCode === null && process.platform === 'win32' && proc.pid) {
            try {
                execFileSync('taskkill', ['/F', '/T', '/PID', String(proc.pid)], { stdio: 'ignore' });
            } catch (e) {}
        } else if (proc.exitCode === null) {
            try { proc.kill('SIGKILL'); } catch (e) {}
        }
    }
    if (userDir) {
        for (let i = 0; i < 3; i++) {
            await sleep(250);
            try {
                fs.rmSync(userDir, { recursive: true, force: true });
                break;
            } catch (e) {}
        }
    }
}

async function captureSingleStreamOnce(cdpSend, cfg, cam, maxPolls) {
    const targetUrl = buildCaptureTargetUrl(cam.cleanUrl);
    await cdpSend('Page.navigate', { url: targetUrl });

    let videoReady = false;
    let lastState = null;
    for (let p = 0; p < maxPolls; p++) {
        await sleep(500);
        const ev = await cdpSend('Runtime.evaluate', {
            expression: `(() => {
                const v = document.querySelector('video');
                if (!v) return { hasVideo: false };
                return { readyState: v.readyState, w: v.videoWidth, h: v.videoHeight, t: v.currentTime };
            })()`,
            returnByValue: true
        });
        lastState = ev && ev.result ? ev.result.value : null;
        if (lastState && lastState.readyState >= 2 && lastState.w > 0 && lastState.t > 0.1) {
            videoReady = true;
            break;
        }
    }

    if (!videoReady) {
        throw new Error(`วิดีโอยังไม่พร้อมภายใน ${cfg.video_wait_ms}ms (${JSON.stringify(lastState)})`);
    }

    await sleep(500); // รอ Keyframe คมชัด
    const shot = await cdpSend('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
    return Buffer.from(shot.data, 'base64');
}

async function captureWebRtcCameras(cfg, streamCams, force, isDryRun) {
    if (!streamCams.length) return;
    const browserPath = findBrowserExecutable(cfg.browser_path);
    if (!browserPath) {
        logLine('❌ ไม่พบ Google Chrome / Chromium / Microsoft Edge จึงจับภาพกล้องสตรีม WebRTC ไม่ได้');
        return;
    }

    const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'savenakhon_cctv_'));
    let proc = null;
    let ws = null;

    try {
        const browserArgs = [
            '--headless=new',
            '--disable-gpu',
            '--no-first-run',
            '--no-default-browser-check',
            '--autoplay-policy=no-user-gesture-required',
            '--mute-audio',
            '--remote-debugging-port=0',
            `--window-size=${cfg.window_width},${cfg.window_height}`,
            `--user-data-dir=${userDir}`
        ];
        if (process.platform === 'linux') {
            browserArgs.push(
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--disable-software-rasterizer'
            );
        }
        browserArgs.push('about:blank');

        proc = spawn(browserPath, browserArgs, { stdio: ['ignore', 'ignore', 'pipe'] });

        const wsUrl = await new Promise((resolve, reject) => {
            let stderr = '';
            const timer = setTimeout(() => reject(new Error('เปิด Headless Browser Timeout: ' + stderr.slice(-200))), 12000);
            proc.stderr.on('data', chunk => {
                stderr += chunk.toString();
                const m = stderr.match(/DevTools listening on (ws:\/\/[^\r\n]+)/);
                if (m) {
                    clearTimeout(timer);
                    resolve(m[1].trim());
                }
            });
            proc.on('exit', code => {
                clearTimeout(timer);
                reject(new Error(`Browser ปิดตัวก่อนกำหนด (exit ${code})`));
            });
        });

        const baseHttp = wsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*$/, '');
        const targets = await (await fetch(`${baseHttp}/json/list`)).json();
        const pageTarget = targets.find(t => t.type === 'page') || targets[0];
        if (!pageTarget || !pageTarget.webSocketDebuggerUrl) {
            throw new Error('ไม่พบ Page Target ของ DevTools');
        }

        ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
            const t = setTimeout(() => reject(new Error('เชื่อมต่อ CDP WebSocket Timeout')), 8000);
            ws.onopen = () => { clearTimeout(t); resolve(); };
            ws.onerror = () => { clearTimeout(t); reject(new Error('CDP WebSocket Error')); };
        });

        let seq = 1;
        const pending = new Map();
        ws.onmessage = (ev) => {
            const msg = JSON.parse(ev.data);
            if (msg.id && pending.has(msg.id)) {
                const { resolve, reject, timer } = pending.get(msg.id);
                clearTimeout(timer);
                pending.delete(msg.id);
                if (msg.error) reject(new Error(msg.error.message));
                else resolve(msg.result);
            }
        };

        const cdpSend = (method, params = {}, timeoutMs = 10000) => new Promise((resolve, reject) => {
            const id = seq++;
            const timer = setTimeout(() => {
                pending.delete(id);
                reject(new Error(`CDP timeout: ${method}`));
            }, timeoutMs);
            pending.set(id, { resolve, reject, timer });
            ws.send(JSON.stringify({ id, method, params }));
        });

        await cdpSend('Page.enable');
        await cdpSend('Runtime.enable');

        const maxPolls = Math.ceil(cfg.video_wait_ms / 500);
        for (const cam of streamCams) {
            let capturedBuf = null;
            let lastErr = null;

            for (let attempt = 1; attempt <= 2; attempt++) {
                try {
                    capturedBuf = await captureSingleStreamOnce(cdpSend, cfg, cam, maxPolls);
                    break;
                } catch (err) {
                    lastErr = err;
                    try {
                        await cdpSend('Page.navigate', { url: 'about:blank' });
                        await sleep(600);
                    } catch (e) {}
                }
            }

            if (capturedBuf) {
                await uploadCameraFrame(cfg, cam, capturedBuf, force, isDryRun);
            } else {
                logLine(`⚠️ #${cam.id} ${cam.name}: จับภาพสตรีมไม่สำเร็จ (${lastErr ? lastErr.message : 'unknown'})`);
            }

            // เคลียร์หน้าเว็บระหว่างกล้องเพื่อตัดการเชื่อมต่อ WebRTC เก่าทันที
            try {
                await cdpSend('Page.navigate', { url: 'about:blank' });
                await sleep(250);
            } catch (e) {}
        }
    } finally {
        try { if (ws) ws.close(); } catch (e) {}
        await killBrowserSafe(proc, userDir);
    }
}

async function captureRidCameraWithRetry(cfg, cam, force, isDryRun) {
    let lastErr = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
        try {
            const imgRes = await fetch(cam.cleanUrl, { signal: AbortSignal.timeout(10000) });
            if (!imgRes.ok) throw new Error(`HTTP ${imgRes.status}`);
            const buf = Buffer.from(await imgRes.arrayBuffer());
            if (buf.length <= 128) throw new Error('ไฟล์ภาพเล็กผิดปกติ');
            await uploadCameraFrame(cfg, cam, buf, force, isDryRun);
            return;
        } catch (err) {
            lastErr = err;
            if (attempt === 1) await sleep(1000);
        }
    }
    logLine(`⚠️ #${cam.id} ${cam.name}: ดึงภาพ RID ไม่สำเร็จ (${lastErr ? lastErr.message : 'timeout'})`);
}

async function runCaptureCycle(cfg, force = false, isDryRun = false) {
    logLine(`🚀 เริ่มรอบจับภาพกล้อง CCTV (force=${force ? '1' : '0'}${isDryRun ? ', DRY-RUN' : ''})`);
    let mapData = null;
    try {
        const res = await fetch(`${cfg.site_url}/api/get_map_data.php?_t=${Date.now()}`, {
            signal: AbortSignal.timeout(15000)
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        mapData = await res.json();
    } catch (e) {
        logLine(`❌ ดึงรายชื่อกล้องจาก ${cfg.site_url}/api/get_map_data.php ไม่สำเร็จ: ${e.message}`);
        return;
    }

    const rawCams = Array.isArray(mapData.cctv_cameras) ? mapData.cctv_cameras : [];
    const ridCams = [];
    const streamCams = [];

    for (const c of rawCams) {
        const id = Number(c.id || 0);
        const name = String(c.name || `Camera #${id}`);
        const cleanUrl = cleanStreamUrl(c.stream_url, name);
        if (!id || !cleanUrl || isYoutubeUrl(cleanUrl)) continue;

        const camObj = { id, name, cleanUrl };
        if (isSnapshotUrl(cleanUrl)) {
            ridCams.push(camObj);
        } else {
            streamCams.push(camObj);
        }
    }

    if (cfg.capture_rid_snapshots && ridCams.length > 0) {
        await Promise.allSettled(ridCams.map(cam => captureRidCameraWithRetry(cfg, cam, force, isDryRun)));
    }

    if (cfg.capture_webrtc_streams && streamCams.length > 0) {
        await captureWebRtcCameras(cfg, streamCams, force, isDryRun);
    }

    logLine('✨ จบรอบจับภาพเรียบร้อย');
}

(async () => {
    const args = new Set(process.argv.slice(2));
    const isOnce = args.has('--once') || args.has('--dry-run');
    const isForce = args.has('--force') || ['1', 'true', 'yes'].includes(String(process.env.FORCE_UPLOAD || '').trim().toLowerCase());
    const isDryRun = args.has('--dry-run');
    const cfg = loadConfig(isDryRun);

    if (isOnce) {
        await runCaptureCycle(cfg, isForce, isDryRun);
        return;
    }

    // โหมด Daemon: รันทันที 1 รอบ แล้วตั้งเวลารอบละ interval_minutes
    let inProgress = false;
    const executeSafe = async (forceFirst) => {
        if (inProgress) return;
        inProgress = true;
        try {
            await runCaptureCycle(cfg, forceFirst, false);
        } finally {
            inProgress = false;
        }
    };

    await executeSafe(isForce);
    const intervalMs = cfg.interval_minutes * 60 * 1000;
    logLine(`⏱️ โหมดอัตโนมัติพร้อมทำงาน รอบถัดไปในอีก ${cfg.interval_minutes} นาที (กด Ctrl+C เพื่อหยุด)`);

    const timer = setInterval(() => {
        executeSafe(false);
    }, intervalMs);

    const shutdown = () => {
        clearInterval(timer);
        logLine('🛑 หยุดระบบอัปโหลดอัตโนมัติแล้ว');
        process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
})();
