'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const mqtt = require('mqtt');

// =====================================================================
// 1. NẠP BIẾN MÔI TRƯỜNG TỪ .env (KHÔNG CẦN CÀI GÓI dotenv)
// =====================================================================
function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  content.split(/\r?\n/).forEach((rawLine) => {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) return;
    const eq = line.indexOf('=');
    if (eq <= 0) return;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  });
}

loadEnvFile(path.join(__dirname, '.env'));

const PORT = Number(process.env.PORT) || 3000;
const MQTT_URL = (process.env.MQTT_URL || '').trim();
const MQTT_USER = (process.env.MQTT_USER || '').trim();
const MQTT_PASS = process.env.MQTT_PASS || '';
const MQTT_CA_PATH = (process.env.MQTT_CA_PATH || '').trim();
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';

const DB_PATH = path.join(__dirname, 'database.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

const MAX_READINGS = 10000;
const MAX_COMMANDS = 2000;
const MAX_WIFI_REQS = 500;

const WIFI_SWITCH_TIMEOUT_MS = 90000; // 90 giây chờ kết quả đổi Wi-Fi
const CMD_ACK_TIMEOUT_MS = 12000;     // 12 giây chờ ACK bật/tắt đèn & cửa
const DEVICE_STALE_MS = 45000;        // Quá 45s không tín hiệu -> fallback offline (LWT xử lý ~22.5s)
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 giờ
const SESSION_TTL_SEC = Math.floor(SESSION_TTL_MS / 1000);
const COOKIE_NAME = 'btl_sid';

const DEFAULT_HW_CONFIG = {
  motorSpeed: 100,
  lightBrightness: 100,
  dhtMode: 'BOTH',
  s1Interval: 5000,
  s2Interval: 500
};

// =====================================================================
// 2. MÃ HÓA MẬT KHẨU (scrypt) & TIỆN ÍCH
// =====================================================================
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function genShortId(prefix = '') {
  return prefix + crypto.randomBytes(4).toString('hex');
}

function genRowId() {
  return crypto.randomBytes(6).toString('hex');
}

function safeParseJson(str) {
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}

function clampInt(val, min, max, fallback) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function isValidDeviceId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{2,40}$/.test(id);
}

function isValidUsername(name) {
  return typeof name === 'string' && /^[a-zA-Z0-9._-]{3,32}$/.test(name);
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  cookieHeader.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx < 0) return;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  });
  return out;
}

function setSessionCookie(res, token) {
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SEC}`
  ];
  if (COOKIE_SECURE) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res) {
  const parts = [`${COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (COOKIE_SECURE) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function csvCell(val) {
  let s = val === null || val === undefined ? '' : String(val);
  if (typeof val === 'string' && /^[=+\-@\t\r]/.test(s)) {
    s = "'" + s; // Chặn CSV formula injection khi mở bằng Excel
  }
  return `"${s.replace(/"/g, '""')}"`;
}

// =====================================================================
// 3. CƠ SỞ DỮ LIỆU NoSQL (database.json — 5 COLLECTIONS)
// =====================================================================
let db = {
  users: [],
  devices: [],
  readings: [],
  led_commands: [],
  wifi_requests: []
};

let saveTimer = null;

function saveDatabaseNow() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const tmpPath = DB_PATH + '.tmp';
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpPath, DB_PATH);
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      saveDatabaseNow();
    } catch (err) {
      console.error('[DB] Loi ghi database.json:', err.message);
    }
  }, 200);
}

function normalizeDevice(raw) {
  const hw = (raw && raw.config && typeof raw.config === 'object') ? raw.config : {};
  return {
    device_id: raw.device_id,
    name: raw.name || raw.device_id,
    status: 'offline', // Đợi tin mới sau khi máy chủ khởi động
    last_seen: raw.last_seen || null,
    wifi_ssid: raw.wifi_ssid || null,
    ip: raw.ip || null,
    rssi: typeof raw.rssi === 'number' ? raw.rssi : null,
    temp: typeof raw.temp === 'number' ? raw.temp : null,
    hum: typeof raw.hum === 'number' ? raw.hum : null,
    pir: raw.pir === 1 ? 1 : 0,
    door: raw.door === 1 ? 1 : 0,
    led: raw.led === 1 ? 1 : 0,
    err: Array.isArray(raw.err) ? raw.err : [],
    config: {
      motorSpeed: clampInt(hw.motorSpeed, 0, 100, DEFAULT_HW_CONFIG.motorSpeed),
      lightBrightness: clampInt(hw.lightBrightness, 0, 100, DEFAULT_HW_CONFIG.lightBrightness),
      dhtMode: ['BOTH', 'TEMP', 'HUM'].includes(hw.dhtMode) ? hw.dhtMode : DEFAULT_HW_CONFIG.dhtMode,
      s1Interval: clampInt(hw.s1Interval, 2000, 60000, DEFAULT_HW_CONFIG.s1Interval),
      s2Interval: clampInt(hw.s2Interval, 100, 30000, DEFAULT_HW_CONFIG.s2Interval)
    },
    created_at: raw.created_at || new Date().toISOString()
  };
}

function initDatabase() {
  if (fs.existsSync(DB_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
      db.users = Array.isArray(parsed.users) ? parsed.users : [];
      db.devices = Array.isArray(parsed.devices) ? parsed.devices.map(normalizeDevice) : [];
      db.readings = Array.isArray(parsed.readings) ? parsed.readings : [];
      db.led_commands = Array.isArray(parsed.led_commands) ? parsed.led_commands : [];
      // Xóa mọi field password cũ nếu database.json cũ từng lưu nhầm
      db.wifi_requests = Array.isArray(parsed.wifi_requests)
        ? parsed.wifi_requests.map(({ password, pass, ...rest }) => rest)
        : [];
    } catch (err) {
      console.error('[DB] Khong doc duoc database.json cu, tao moi:', err.message);
    }
  }

  let dirty = false;

  if (db.devices.length === 0) {
    db.devices.push(normalizeDevice({ device_id: 'esp32_01', name: 'Cửa chính (ESP32 #1)' }));
    dirty = true;
  }

  if (db.users.length === 0) {
    const adminPass = process.env.INIT_ADMIN_PASS;
    const userPass = process.env.INIT_USER_PASS;
    if (!adminPass || !userPass) {
      throw new Error("Hãy đặt INIT_ADMIN_PASS và INIT_USER_PASS trong .env trước khi tạo tài khoản lần đầu.");
    }
    const now = new Date().toISOString();
    db.users.push(
      { id: genRowId(), username: 'admin', password_hash: hashPassword(adminPass), role: 'admin', created_at: now },
      { id: genRowId(), username: 'user', password_hash: hashPassword(userPass), role: 'user', created_at: now }
    );
    dirty = true;
    console.log('[AUTH] Da khoi tao 2 tai khoan web mac dinh: admin & user (ma hoa scrypt).');
  }

  // Các yêu cầu đang pending từ lần chạy trước quá hạn -> chuyển timeout
  const nowMs = Date.now();
  db.wifi_requests.forEach((w) => {
    if (w.status === 'pending' && nowMs - new Date(w.created_at).getTime() >= WIFI_SWITCH_TIMEOUT_MS) {
      w.status = 'timeout';
      w.finished_at = new Date().toISOString();
      dirty = true;
    }
  });
  db.led_commands.forEach((c) => {
    if (c.status === 'pending' && nowMs - new Date(c.created_at).getTime() >= CMD_ACK_TIMEOUT_MS) {
      c.status = 'timeout';
      dirty = true;
    }
  });

  if (dirty || !fs.existsSync(DB_PATH)) saveDatabaseNow();
}

function getDevice(deviceId) {
  return db.devices.find((d) => d.device_id === deviceId) || null;
}

function getCollectionsSummary() {
  return {
    users: db.users.length,
    devices: db.devices.length,
    readings: db.readings.length,
    led_commands: db.led_commands.length,
    wifi_requests: db.wifi_requests.length
  };
}

initDatabase();

// =====================================================================
// 4. QUẢN LÝ SESSION, RBAC & GIỚI HẠN ĐĂNG NHẬP SAI
// =====================================================================
const sessions = new Map(); // token -> { userId, createdAt, expiresAt }
const loginAttempts = new Map(); // ip -> { count, resetAt }

function createSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  sessions.set(token, { userId: user.id, createdAt: now, expiresAt: now + SESSION_TTL_MS });
  return token;
}

function getSessionUserByToken(token) {
  if (!token) return null;
  const sess = sessions.get(token);
  if (!sess) return null;
  if (Date.now() > sess.expiresAt) {
    sessions.delete(token);
    return null;
  }
  const user = db.users.find((u) => u.id === sess.userId);
  if (!user) {
    sessions.delete(token);
    return null;
  }
  return user;
}

function getReqUser(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  return getSessionUserByToken(cookies[COOKIE_NAME]);
}

function revokeUserSessions(userId, message) {
  for (const [token, sess] of sessions.entries()) {
    if (sess.userId === userId) sessions.delete(token);
  }
  if (io) {
    for (const [, sock] of io.sockets.sockets) {
      if (sock.data.userId === userId) {
        sock.emit('auth_revoked', { message: message || 'Phiên đăng nhập đã hết hiệu lực.' });
        sock.disconnect(true);
      }
    }
  }
}

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) return true;
  return entry.count < 10;
}

function recordLoginFail(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 5 * 60 * 1000 });
  } else {
    entry.count++;
  }
}

function clearLoginFail(ip) {
  loginAttempts.delete(ip);
}

function requireApiAuth(req, res, next) {
  const user = getReqUser(req);
  if (!user) return res.status(401).json({ message: 'Vui lòng đăng nhập.' });
  req.user = user;
  next();
}

function requireApiAdmin(req, res, next) {
  const user = getReqUser(req);
  if (!user) return res.status(401).json({ message: 'Vui lòng đăng nhập.' });
  if (user.role !== 'admin') return res.status(403).json({ message: 'Chỉ tài khoản Admin mới có quyền thực hiện.' });
  req.user = user;
  next();
}

function requirePageAuth(req, res, next) {
  const user = getReqUser(req);
  if (!user) return res.redirect('/login');
  req.user = user;
  next();
}

function requirePageAdmin(req, res, next) {
  const user = getReqUser(req);
  if (!user) return res.redirect('/login');
  if (user.role !== 'admin') {
    return res.status(403).send(
      '<!DOCTYPE html><html lang="vi"><head><meta charset="UTF-8"><title>403</title></head>' +
      '<body style="font-family:sans-serif;padding:40px;text-align:center;">' +
      '<h2>403 - Không có quyền truy cập</h2>' +
      '<p>Trang này chỉ dành cho tài khoản Quản trị (Admin).</p>' +
      '<a href="/">Quay lại Dashboard</a></body></html>'
    );
  }
  req.user = user;
  next();
}

// =====================================================================
// 5. EXPRESS & SOCKET.IO (XÁC THỰC PHIÊN)
// =====================================================================
const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});
app.use(express.json({ limit: '64kb' }));

// Chỉ công khai CSS, mọi file HTML phải đi qua middleware phân quyền
app.get('/style.css', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'style.css')));
app.get('/login', (req, res) => {
  if (getReqUser(req)) return res.redirect('/');
  res.sendFile(path.join(PUBLIC_DIR, 'login.html'));
});
app.get('/', requirePageAuth, (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'dashboard.html')));
app.get('/report', requirePageAuth, (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'report.html')));
app.get('/config', requirePageAdmin, (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'config.html')));
app.get('/admin', requirePageAdmin, (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'admin.html')));

io.use((socket, next) => {
  const cookies = parseCookies(socket.handshake.headers.cookie || '');
  const token = cookies[COOKIE_NAME];
  const user = getSessionUserByToken(token);
  if (!user) return next(new Error('UNAUTHORIZED'));
  socket.data.userId = user.id;
  socket.data.role = user.role;
  next();
});

let mqttConnected = false;
const mqttTlsActive = /^mqtts:\/\//i.test(MQTT_URL) || /^wss:\/\//i.test(MQTT_URL);
const mqttAuthActive = MQTT_USER.length > 0;

io.on('connection', (socket) => {
  socket.emit('mqtt_status', mqttConnected);
});

// =====================================================================
// 6. KẾT NỐI MQTT OVER TLS & BỘ HẸN GIỜ LỆNH / WI-FI
// =====================================================================
const pendingWifiTimers = new Map(); // cmdId -> timeoutId
const pendingCmdTimers = new Map();  // cmdId -> timeoutId
let mqttClient = null;

function clearWifiTimer(cmdId) {
  const t = pendingWifiTimers.get(cmdId);
  if (t) {
    clearTimeout(t);
    pendingWifiTimers.delete(cmdId);
  }
}

function clearCmdTimer(cmdId) {
  const t = pendingCmdTimers.get(cmdId);
  if (t) {
    clearTimeout(t);
    pendingCmdTimers.delete(cmdId);
  }
}

function startWifiTimeout(cmdId, deviceId, delayMs = WIFI_SWITCH_TIMEOUT_MS) {
  clearWifiTimer(cmdId);
  const timer = setTimeout(() => {
    pendingWifiTimers.delete(cmdId);
    const reqRow = db.wifi_requests.find((w) => w.cmd_id === cmdId && w.device_id === deviceId);
    if (!reqRow || reqRow.status !== 'pending') return;
    reqRow.status = 'timeout';
    reqRow.reason = 'Quá 90 giây không nhận được phản hồi từ ESP32';
    reqRow.finished_at = new Date().toISOString();
    scheduleSave();
    io.emit('wifi_result', {
      deviceId,
      status: 'timeout',
      message: `Quá 90 giây chưa có phản hồi đổi Wi-Fi tới "${reqRow.ssid}".`
    });
  }, delayMs);
  pendingWifiTimers.set(cmdId, timer);
}

function startCmdTimeout(cmdId, deviceId, delayMs = CMD_ACK_TIMEOUT_MS) {
  clearCmdTimer(cmdId);
  const timer = setTimeout(() => {
    pendingCmdTimers.delete(cmdId);
    const row = db.led_commands.find((c) => c.cmd_id === cmdId && c.device_id === deviceId);
    if (!row || row.status !== 'pending') return;
    row.status = 'timeout';
    scheduleSave();
    io.emit('command_update', row);
  }, delayMs);
  pendingCmdTimers.set(cmdId, timer);
}

// Sau khi khởi động lại, các bản ghi chưa hết hạn chỉ được chờ phần thời gian còn lại.
function restoreTimers(rows, limit, start) {
  for (const row of rows) {
    if (row.status !== 'pending') continue;
    const remaining = Date.parse(row.created_at) + limit - Date.now();
    start(row.cmd_id, row.device_id, Math.max(0, Math.min(limit, remaining || 0)));
  }
}
restoreTimers(db.led_commands, CMD_ACK_TIMEOUT_MS, startCmdTimeout);
restoreTimers(db.wifi_requests, WIFI_SWITCH_TIMEOUT_MS, startWifiTimeout);

function publishHardwareConfig(device) {
  if (!mqttClient || !mqttConnected) return;
  const hw = device.config;
  const id = device.device_id;
  mqttClient.publish(`btl/${id}/config/motor`, String(hw.motorSpeed), { qos: 1, retain: true });
  mqttClient.publish(`btl/${id}/config/light`, String(hw.lightBrightness), { qos: 1, retain: true });
  // Chuỗi ngắn gọn để vừa bộ đệm I2C 32 byte của Arduino Uno
  mqttClient.publish(`btl/${id}/config/sensor`, `${hw.dhtMode},${hw.s1Interval},${hw.s2Interval}`, { qos: 1, retain: true });
}

function handleMqttMessage(topic, payloadBuf, packet = {}) {
  const raw = payloadBuf.toString('utf8').trim();
  const parts = topic.split('/');
  if (parts.length < 3 || parts[0] !== 'btl') return;

  const deviceId = parts[1];
  const subTopic = parts.slice(2).join('/');
  const dev = getDevice(deviceId);
  if (!dev) {
    console.warn(`[MQTT] Bo qua thiet bi chua khai bao: ${deviceId}`);
    return;
  }

  // Khi đăng ký lại, bản tin giữ lại có thể cũ hơn lần mất kết nối gần nhất.
  if (packet.retain && !(subTopic === 'status' && raw === 'offline')) return;
  const nowIso = new Date().toISOString();

  if (subTopic === 'status') {
    const newStatus = raw === 'online' ? 'online' : 'offline';
    dev.status = newStatus;
    if (newStatus === 'online') dev.last_seen = nowIso;
    scheduleSave();
    io.emit('device_update', dev);
    return;
  }

  if (subTopic === 'wifi/info') {
    const data = safeParseJson(raw);
    if (!data) return;
    dev.wifi_ssid = typeof data.ssid === 'string' ? data.ssid : dev.wifi_ssid;
    dev.ip = typeof data.ip === 'string' ? data.ip : dev.ip;
    dev.rssi = typeof data.rssi === 'number' ? data.rssi : dev.rssi;
    // SSID, IP và RSSI chỉ là thông tin mạng, không xác nhận thiết bị còn online.
    scheduleSave();
    io.emit('device_update', dev);
    return;
  }

  if (subTopic === 'sensor') {
    const data = safeParseJson(raw);
    if (!data) return;
    if (Array.isArray(data.err) && data.err.includes('i2c')) {
      // ESP32 vẫn liên lạc được. Không ghi mẫu giả hoặc đổi trạng thái cửa, đèn.
      dev.err = ['i2c'];
      dev.temp = null;
      dev.hum = null;
      dev.status = 'online';
      dev.last_seen = nowIso;
      scheduleSave();
      io.emit('device_update', dev);
      return;
    }
    if (![data.pir, data.door, data.led].every(v => v === 0 || v === 1)) return;
    const temp = typeof data.temp === 'number' && Number.isFinite(data.temp) ? data.temp : null;
    const hum = typeof data.hum === 'number' && Number.isFinite(data.hum) ? data.hum : null;
    const pir = Number(data.pir) === 1 ? 1 : 0;
    const door = Number(data.door) === 1 ? 1 : 0;
    const led = Number(data.led) === 1 ? 1 : 0;
    const err = Array.isArray(data.err) ? data.err.filter((e) => typeof e === 'string') : [];

    dev.temp = temp;
    dev.hum = hum;
    dev.pir = pir;
    dev.door = door;
    dev.led = led;
    dev.err = err;
    dev.status = 'online';
    dev.last_seen = nowIso;

    const reading = { id: genRowId(), device_id: deviceId, temp, hum, pir, door, led, err, ts: nowIso };
    db.readings.push(reading);
    if (db.readings.length > MAX_READINGS) {
      db.readings.splice(0, db.readings.length - MAX_READINGS);
    }

    scheduleSave();
    io.emit('device_update', dev);
    io.emit('sensor_update', reading);
    return;
  }

  if (subTopic === 'led/state' || subTopic === 'door/state') {
    const data = safeParseJson(raw);
    if (!data) return;
    const type = subTopic === 'led/state' ? 'led' : 'door';
    const cmdId = typeof data.cmdId === 'string' ? data.cmdId : 'manual';
    if (data.state !== 0 && data.state !== 1) return;
    const actualState = data.state;
    const local = cmdId === 'btn' || cmdId === 'pir';
    if (!local && cmdId !== 'sync' && cmdId !== 'manual') {
      const row = db.led_commands.find(c => c.cmd_id === cmdId && c.device_id === deviceId && c.type === type);
      if (!row || row.acked_at || row.late_acked_at) return;
      clearCmdTimer(cmdId);
      // Kiểm tra luôn mốc thời gian phòng trường hợp callback hẹn giờ chưa chạy.
      if (row.status === 'timeout' || Date.parse(nowIso) - Date.parse(row.created_at) >= CMD_ACK_TIMEOUT_MS) {
        row.status = 'timeout';
        row.late_acked_at = nowIso;
        row.late_state = actualState;
        scheduleSave();
        io.emit('command_update', row);
        return; // ACK cũ không được thay đổi trạng thái hiện tại.
      }
      if (row.status !== 'pending') return;
      row.actual_state = actualState;
      row.status = row.requested_state === actualState ? 'acked' : 'failed';
      row.acked_at = nowIso;
      io.emit('command_update', row);
    }

    const prevState = dev[type];
    dev[type] = actualState;
    dev.status = 'online';
    dev.last_seen = nowIso;
    if (local && prevState !== actualState) {
      const autoRow = {
        id: genRowId(),
        cmd_id: genShortId(cmdId + '_'),
        device_id: deviceId,
        type,
        requested_state: actualState,
        actual_state: actualState,
        status: 'acked',
        requested_by: cmdId === 'btn' ? 'physical_btn' : 'pir_auto',
        created_at: nowIso,
        acked_at: nowIso
      };
      db.led_commands.push(autoRow);
      if (db.led_commands.length > MAX_COMMANDS) {
        db.led_commands.splice(0, db.led_commands.length - MAX_COMMANDS);
      }
      io.emit('command_update', autoRow);
    }

    scheduleSave();
    io.emit('device_update', dev);
    return;
  }

  if (subTopic === 'wifi/result') {
    const data = safeParseJson(raw);
    if (!data) return;
    const cmdId = typeof data.cmdId === 'string' ? data.cmdId : '';
    const ok = Boolean(data.ok);

    if (cmdId === 'reset') {
      io.emit('wifi_result', {
        deviceId,
        status: ok ? 'success' : 'failed',
        message: ok
          ? 'ESP32 đã nhận lệnh Reset Wi-Fi và đang mở AP cấu hình tại 192.168.4.1.'
          : 'Reset Wi-Fi thất bại.'
      });
      return;
    }

    const reqRow = db.wifi_requests.find((w) => w.cmd_id === cmdId && w.device_id === deviceId);
    if (!reqRow || reqRow.status !== 'pending') return;
    clearWifiTimer(cmdId);
    const status = ok ? 'success' : 'failed';
    const message = ok
      ? `Đã chuyển sang Wi-Fi "${data.ssid || (reqRow && reqRow.ssid) || ''}" (IP: ${data.ip || '--'}).`
      : `Đổi Wi-Fi thất bại (${data.reason || 'không rõ nguyên nhân'}) — ESP32 đã quay về mạng cũ.`;

    if (reqRow) {
      reqRow.status = status;
      reqRow.reason = ok ? null : (data.reason || 'failed');
      reqRow.finished_at = nowIso;
      scheduleSave();
    }

    io.emit('wifi_result', { deviceId, status, message });
  }
}

function connectMqtt() {
  if (!MQTT_URL) {
    console.error('[MQTT] Thieu bien MQTT_URL trong file .env!');
    return;
  }

  console.log(`[MQTT] Dang ket noi toi Broker: ${MQTT_URL} (TLS: ${mqttTlsActive ? 'BAT' : 'TAT'}, Auth: ${mqttAuthActive ? 'CO' : 'KHONG'})`);

  const opts = {
    clientId: 'WebServer_' + crypto.randomBytes(4).toString('hex'),
    keepalive: 30,
    reconnectPeriod: 5000,
    connectTimeout: 10000
  };
  if (mqttAuthActive) {
    opts.username = MQTT_USER;
    opts.password = MQTT_PASS;
  }
  if (mqttTlsActive) {
    opts.rejectUnauthorized = true;
    if (MQTT_CA_PATH && fs.existsSync(MQTT_CA_PATH)) {
      opts.ca = fs.readFileSync(MQTT_CA_PATH);
    }
  }

  mqttClient = mqtt.connect(MQTT_URL, opts);

  mqttClient.on('connect', () => {
    mqttConnected = true;
    console.log('[MQTT] Da ket noi thanh cong!');
    mqttClient.subscribe([
      'btl/+/sensor',
      'btl/+/led/state',
      'btl/+/door/state',
      'btl/+/wifi/result',
      'btl/+/wifi/info',
      'btl/+/status'
    ], (err) => {
      if (err) console.error('[MQTT] Loi subscribe:', err.message);
    });
    // Khôi phục cả cấu hình đã lưu khi mất MQTT hoặc máy chủ khởi động lại.
    db.devices.forEach(publishHardwareConfig);
    io.emit('mqtt_status', true);
  });

  mqttClient.on('message', handleMqttMessage);

  mqttClient.on('reconnect', () => {
    console.log('[MQTT] Dang thu ket noi lai...');
  });

  function onDisconnect() {
    if (!mqttConnected) return;
    mqttConnected = false;
    io.emit('mqtt_status', false);
    for (const dev of db.devices) {
      if (dev.status === 'offline') continue;
      dev.status = 'offline';
      io.emit('device_update', dev);
      scheduleSave();
    }
  }
  mqttClient.on('offline', onDisconnect);
  mqttClient.on('close', onDisconnect);

  mqttClient.on('error', (err) => {
    console.error('[MQTT] Loi:', err.message);
  });
}

// Kiểm tra dự phòng nếu mất tín hiệu bất thường quá 45s
setInterval(() => {
  const now = Date.now();
  let changed = false;
  db.devices.forEach((dev) => {
    if (dev.status === 'online' && dev.last_seen) {
      if (now - new Date(dev.last_seen).getTime() > DEVICE_STALE_MS) {
        dev.status = 'offline';
        changed = true;
        io.emit('device_update', dev);
      }
    }
  });
  if (changed) scheduleSave();
}, 10000);

// =====================================================================
// 7. REST API — ĐĂNG NHẬP & PHIÊN
// =====================================================================
app.post('/api/auth/login', (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkLoginRateLimit(ip)) {
    return res.status(429).json({ message: 'Thử đăng nhập sai quá nhiều lần. Vui lòng chờ 5 phút.' });
  }

  const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const user = db.users.find((u) => u.username === username);

  if (!user || !verifyPassword(password, user.password_hash)) {
    recordLoginFail(ip);
    return res.status(401).json({ message: 'Sai tên đăng nhập hoặc mật khẩu.' });
  }

  clearLoginFail(ip);
  const token = createSession(user);
  setSessionCookie(res, token);
  res.json({ ok: true, user: { username: user.username, role: user.role } });
});

app.post('/api/auth/logout', (req, res) => {
  const cookies = parseCookies(req.headers.cookie || '');
  const token = cookies[COOKIE_NAME];
  if (token) sessions.delete(token);
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireApiAuth, (req, res) => {
  res.json({ username: req.user.username, role: req.user.role });
});

// =====================================================================
// 8. REST API — DASHBOARD & ĐIỀU KHIỂN (USER & ADMIN)
// =====================================================================
app.get('/api/dashboard', requireApiAuth, (req, res) => {
  const reqId = typeof req.query.deviceId === 'string' ? req.query.deviceId : '';
  const device = getDevice(reqId) || db.devices[0];
  if (!device) return res.status(404).json({ message: 'Chưa có thiết bị nào được khai báo.' });

  const recentCommands = db.led_commands
    .filter((c) => c.device_id === device.device_id)
    .slice(-15)
    .reverse();

  const recentReadings = db.readings
    .filter((r) => r.device_id === device.device_id)
    .slice(-10)
    .reverse();

  res.json({
    user: { username: req.user.username, role: req.user.role },
    mqttConnected,
    mqttTlsActive,
    mqttAuthActive,
    devices: db.devices,
    device,
    recentCommands,
    recentReadings
  });
});

function handleDeviceControl(type, req, res) {
  const deviceId = typeof req.body.deviceId === 'string' ? req.body.deviceId.trim() : '';
  const dev = getDevice(deviceId);
  if (!dev) return res.status(404).json({ message: 'Không tìm thấy thiết bị.' });
  if (req.body.state !== 0 && req.body.state !== 1) {
    return res.status(400).json({ message: 'Trạng thái không hợp lệ (chỉ nhận 0 hoặc 1).' });
  }
  if (!mqttClient || !mqttConnected) {
    return res.status(503).json({ message: 'Mất kết nối tới MQTT Broker.' });
  }

  if (type === 'door' && dev.config.motorSpeed === 0) {
    return res.status(409).json({ message: 'Động cơ đang ở 0%. Hãy tăng tốc độ trước khi điều khiển cửa.' });
  }
  const state = req.body.state;
  const cmdId = genShortId(type === 'led' ? 'l' : 'd');
  const nowIso = new Date().toISOString();

  const row = {
    id: genRowId(),
    cmd_id: cmdId,
    device_id: deviceId,
    type,
    requested_state: state,
    actual_state: null,
    status: 'pending',
    requested_by: req.user.username,
    created_at: nowIso,
    acked_at: null
  };

  db.led_commands.push(row);
  if (db.led_commands.length > MAX_COMMANDS) {
    db.led_commands.splice(0, db.led_commands.length - MAX_COMMANDS);
  }
  scheduleSave();

  const topic = type === 'led' ? `btl/${deviceId}/led/set` : `btl/${deviceId}/door/set`;
  mqttClient.publish(topic, JSON.stringify({ cmdId, state }), { qos: 1 });
  startCmdTimeout(cmdId, deviceId);
  io.emit('command_update', row);

  res.json({ ok: true, command: row, message: `Đã gửi lệnh ${type === 'led' ? 'đèn' : 'cửa'} (chờ phản hồi)...` });
}

app.post('/api/control/led', requireApiAuth, (req, res) => handleDeviceControl('led', req, res));
app.post('/api/control/door', requireApiAuth, (req, res) => handleDeviceControl('door', req, res));

// =====================================================================
// 9. REST API — BÁO CÁO & XUẤT CSV (USER & ADMIN)
// =====================================================================
function filterReportData(query) {
  const reqId = typeof query.deviceId === 'string' ? query.deviceId.trim() : '';
  const device = (reqId && reqId !== 'ALL') ? getDevice(reqId) : null;
  const filterDevId = device ? device.device_id : (reqId === 'ALL' ? null : (db.devices[0] ? db.devices[0].device_id : null));

  const range = typeof query.range === 'string' ? query.range : '24h';
  const nowMs = Date.now();
  let fromMs = 0;
  let toMs = Number.MAX_SAFE_INTEGER;

  if (query.from) {
    const t = Date.parse(query.from);
    if (Number.isFinite(t)) fromMs = t;
  } else if (range === '15m') fromMs = nowMs - 15 * 60 * 1000;
  else if (range === '1h') fromMs = nowMs - 60 * 60 * 1000;
  else if (range === '24h') fromMs = nowMs - 24 * 60 * 60 * 1000;
  else if (range === '7d') fromMs = nowMs - 7 * 24 * 60 * 60 * 1000;

  if (query.to) {
    const t = Date.parse(query.to);
    if (Number.isFinite(t)) toMs = t;
  }

  const inRange = (iso) => {
    const t = Date.parse(iso);
    return Number.isFinite(t) && t >= fromMs && t <= toMs;
  };

  const readings = db.readings.filter((r) => (!filterDevId || r.device_id === filterDevId) && inRange(r.ts));
  const commands = db.led_commands.filter((c) => (!filterDevId || c.device_id === filterDevId) && inRange(c.created_at));
  const wifiRequests = db.wifi_requests.filter((w) => (!filterDevId || w.device_id === filterDevId) && inRange(w.created_at));

  return { filterDevId: filterDevId || 'ALL', readings, commands, wifiRequests };
}

function calcStats(readings, commands, wifiRequests) {
  const temps = readings.map((r) => r.temp).filter((v) => typeof v === 'number');
  const hums = readings.map((r) => r.hum).filter((v) => typeof v === 'number');
  const avg = (arr) => arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1)) : null;

  let pirEvents = 0;
  let prevPir = 0;
  readings.forEach((r) => {
    if (r.pir === 1 && prevPir === 0) pirEvents++;
    prevPir = r.pir;
  });

  const ackedCmds = commands.filter((c) => c.status === 'acked');
  const latencies = ackedCmds
    .filter((c) => c.acked_at && c.requested_by !== 'physical_btn' && c.requested_by !== 'pir_auto')
    .map((c) => Date.parse(c.acked_at) - Date.parse(c.created_at))
    .filter((ms) => Number.isFinite(ms) && ms >= 0);

  return {
    readingCount: readings.length,
    tempAvg: avg(temps),
    tempMin: temps.length ? Math.min(...temps) : null,
    tempMax: temps.length ? Math.max(...temps) : null,
    humAvg: avg(hums),
    humMin: hums.length ? Math.min(...hums) : null,
    humMax: hums.length ? Math.max(...hums) : null,
    pirEvents,
    dhtErrReadings: readings.filter(r => Array.isArray(r.err) && r.err.some(e => e === 'temp' || e === 'hum')).length,
    tempErrCount: readings.filter((r) => Array.isArray(r.err) && r.err.includes('temp')).length,
    humErrCount: readings.filter((r) => Array.isArray(r.err) && r.err.includes('hum')).length,
    cmdTotal: commands.length,
    cmdAcked: ackedCmds.length,
    cmdTimeout: commands.filter((c) => c.status === 'timeout').length,
    avgLatencyMs: latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null,
    wifiTotal: wifiRequests.length,
    wifiSuccess: wifiRequests.filter((w) => w.status === 'success').length,
    wifiFailed: wifiRequests.filter((w) => w.status === 'failed').length,
    wifiTimeout: wifiRequests.filter((w) => w.status === 'timeout').length
  };
}

app.get('/api/report', requireApiAuth, (req, res) => {
  const { filterDevId, readings, commands, wifiRequests } = filterReportData(req.query);
  const stats = calcStats(readings, commands, wifiRequests);

  // Giới hạn tối đa 300 điểm biểu đồ để vẽ mượt (lấy đều theo bước)
  let chartPoints = readings;
  if (readings.length > 300) {
    const step = Math.ceil(readings.length / 300);
    chartPoints = readings.filter((_, i) => i % step === 0 || i === readings.length - 1);
  }

  res.json({
    user: { username: req.user.username, role: req.user.role },
    mqttConnected,
    devices: db.devices.map((d) => ({ device_id: d.device_id, name: d.name, status: d.status })),
    selectedDeviceId: filterDevId,
    stats,
    chartPoints: chartPoints.map((r) => ({ ts: r.ts, temp: r.temp, hum: r.hum, pir: r.pir })),
    readingsTable: readings.slice(-100).reverse(),
    commandsTable: commands.slice(-100).reverse(),
    wifiTable: wifiRequests.slice(-50).reverse()
  });
});

app.get('/api/report/export', requireApiAuth, (req, res) => {
  const { filterDevId, readings } = filterReportData(req.query);
  const header = ['Thoi gian', 'Thiet bi', 'Nhiet do (C)', 'Do am (%)', 'PIR', 'Cua', 'Den', 'Loi cam bien'].map(csvCell).join(',');
  const lines = readings.map((r) => [
    new Date(r.ts).toLocaleString('vi-VN'),
    r.device_id,
    r.temp ?? '',
    r.hum ?? '',
    r.pir,
    r.door,
    r.led,
    Array.isArray(r.err) ? r.err.join(';') : ''
  ].map(csvCell).join(','));

  const bom = '\uFEFF';
  const fileName = `bao-cao-${filterDevId}-${new Date().toISOString().slice(0, 10)}.csv`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(bom + [header, ...lines].join('\r\n'));
});

// =====================================================================
// 10. REST API — CẤU HÌNH PHẦN CỨNG & WI-FI (ADMIN ONLY)
// =====================================================================
app.get('/api/config', requireApiAdmin, (req, res) => {
  const reqId = typeof req.query.deviceId === 'string' ? req.query.deviceId : '';
  const device = getDevice(reqId) || db.devices[0];
  if (!device) return res.status(404).json({ message: 'Chưa có thiết bị nào.' });

  const wifiRequests = db.wifi_requests
    .filter((w) => w.device_id === device.device_id)
    .slice(-20)
    .reverse();

  res.json({
    user: { username: req.user.username, role: req.user.role },
    mqttConnected,
    mqttTlsActive,
    mqttAuthActive,
    devices: db.devices,
    device,
    config: { hardware: device.config },
    wifiRequests,
    collectionsSummary: getCollectionsSummary()
  });
});

app.post('/api/config/hardware', requireApiAdmin, (req, res) => {
  const deviceId = typeof req.body.deviceId === 'string' ? req.body.deviceId.trim() : '';
  const dev = getDevice(deviceId);
  if (!dev) return res.status(404).json({ message: 'Không tìm thấy thiết bị.' });

  const motorSpeed = clampInt(req.body.motorSpeed, 0, 100, dev.config.motorSpeed);
  const lightBrightness = clampInt(req.body.lightBrightness, 0, 100, dev.config.lightBrightness);
  const dhtMode = ['BOTH', 'TEMP', 'HUM'].includes(req.body.dhtMode) ? req.body.dhtMode : dev.config.dhtMode;
  const s1Interval = clampInt(req.body.s1Interval, 2000, 60000, dev.config.s1Interval);
  const s2Interval = clampInt(req.body.s2Interval, 100, 30000, dev.config.s2Interval);

  dev.config = { motorSpeed, lightBrightness, dhtMode, s1Interval, s2Interval };
  saveDatabaseNow();
  io.emit('device_update', dev);

  if (mqttClient && mqttConnected) {
    publishHardwareConfig(dev);
    return res.json({ ok: true, message: `Đã lưu & gửi cấu hình xuống ${deviceId}.`, config: dev.config });
  }
  res.json({ ok: true, message: 'Đã lưu cấu hình. Máy chủ sẽ gửi lại khi kết nối MQTT phục hồi.', config: dev.config });
});

app.post('/api/config/wifi', requireApiAdmin, (req, res) => {
  const deviceId = typeof req.body.deviceId === 'string' ? req.body.deviceId.trim() : '';
  const ssid = typeof req.body.ssid === 'string' ? req.body.ssid.trim() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';

  const dev = getDevice(deviceId);
  if (!dev) return res.status(404).json({ message: 'Không tìm thấy thiết bị.' });
  if (!ssid || ssid.length > 64) return res.status(400).json({ message: 'SSID không hợp lệ.' });
  if (!mqttClient || !mqttConnected) return res.status(503).json({ message: 'MQTT Broker đang mất kết nối.' });

  const cmdId = genShortId('w');
  // CHỈ lưu SSID và trạng thái — TUYỆT ĐỐI KHÔNG lưu password Wi-Fi vào database.json
  const reqRow = {
    id: genRowId(),
    cmd_id: cmdId,
    device_id: deviceId,
    ssid,
    status: 'pending',
    reason: null,
    requested_by: req.user.username,
    created_at: new Date().toISOString(),
    finished_at: null
  };
  db.wifi_requests.push(reqRow);
  if (db.wifi_requests.length > MAX_WIFI_REQS) {
    db.wifi_requests.splice(0, db.wifi_requests.length - MAX_WIFI_REQS);
  }
  scheduleSave();

  mqttClient.publish(`btl/${deviceId}/wifi/set`, JSON.stringify({ cmdId, ssid, pass: password }), { qos: 1 });
  startWifiTimeout(cmdId, deviceId);

  res.json({ ok: true, message: `Đã gửi lệnh đổi sang Wi-Fi "${ssid}". Đang chờ phản hồi (tối đa 90s)...` });
});

app.post('/api/config/wifi-reset', requireApiAdmin, (req, res) => {
  const deviceId = typeof req.body.deviceId === 'string' ? req.body.deviceId.trim() : '';
  const dev = getDevice(deviceId);
  if (!dev) return res.status(404).json({ message: 'Không tìm thấy thiết bị.' });
  if (!mqttClient || !mqttConnected) return res.status(503).json({ message: 'MQTT Broker đang mất kết nối.' });

  mqttClient.publish(`btl/${deviceId}/wifi/set`, 'RESET', { qos: 1 });
  res.json({ ok: true, message: `Đã gửi lệnh RESET Wi-Fi xuống ${deviceId}.` });
});

// =====================================================================
// 11. REST API — QUẢN TRỊ THIẾT BỊ & TÀI KHOẢN (ADMIN ONLY)
// =====================================================================
app.get('/api/admin/overview', requireApiAdmin, (req, res) => {
  res.json({
    user: { username: req.user.username, role: req.user.role },
    mqttConnected,
    mqttTlsActive,
    mqttAuthActive,
    activeSessions: sessions.size,
    collectionsSummary: getCollectionsSummary(),
    devices: db.devices,
    users: db.users.map(({ password_hash, ...safe }) => safe)
  });
});

app.post('/api/admin/devices', requireApiAdmin, (req, res) => {
  const deviceId = typeof req.body.device_id === 'string' ? req.body.device_id.trim() : '';
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : deviceId;
  if (!isValidDeviceId(deviceId)) {
    return res.status(400).json({ message: 'Mã thiết bị chỉ gồm chữ, số, _ hoặc - (2–40 ký tự).' });
  }
  if (getDevice(deviceId)) {
    return res.status(409).json({ message: `Thiết bị "${deviceId}" đã tồn tại.` });
  }
  const dev = normalizeDevice({ device_id: deviceId, name: name || deviceId });
  db.devices.push(dev);
  saveDatabaseNow();
  res.status(201).json({ ok: true, device: dev });
});

app.delete('/api/admin/devices/:deviceId', requireApiAdmin, (req, res) => {
  const deviceId = req.params.deviceId;
  if (db.devices.length <= 1) {
    return res.status(400).json({ message: 'Phải giữ lại ít nhất 1 thiết bị trong hệ thống.' });
  }
  const idx = db.devices.findIndex((d) => d.device_id === deviceId);
  if (idx < 0) return res.status(404).json({ message: 'Không tìm thấy thiết bị.' });
  db.devices.splice(idx, 1);
  saveDatabaseNow();
  res.json({ ok: true });
});

app.post('/api/admin/users', requireApiAdmin, (req, res) => {
  const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const role = req.body.role === 'admin' ? 'admin' : 'user';

  if (!isValidUsername(username)) {
    return res.status(400).json({ message: 'Tên đăng nhập gồm chữ, số, ., _, - (3–32 ký tự).' });
  }
  if (password.length < 6) {
    return res.status(400).json({ message: 'Mật khẩu phải từ 6 ký tự trở lên.' });
  }
  if (db.users.some((u) => u.username === username)) {
    return res.status(409).json({ message: `Tài khoản "${username}" đã tồn tại.` });
  }

  const newUser = {
    id: genRowId(),
    username,
    password_hash: hashPassword(password),
    role,
    created_at: new Date().toISOString()
  };
  db.users.push(newUser);
  saveDatabaseNow();
  const { password_hash, ...safe } = newUser;
  res.status(201).json({ ok: true, user: safe });
});

app.patch('/api/admin/users/:id', requireApiAdmin, (req, res) => {
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) return res.status(404).json({ message: 'Không tìm thấy tài khoản.' });

  const adminCount = db.users.filter((u) => u.role === 'admin').length;
  let changed = false;

  if (req.body.role && ['admin', 'user'].includes(req.body.role) && req.body.role !== target.role) {
    if (target.role === 'admin' && req.body.role === 'user' && adminCount <= 1) {
      return res.status(400).json({ message: 'Không thể hạ quyền tài khoản Admin cuối cùng.' });
    }
    target.role = req.body.role;
    changed = true;
  }

  if (typeof req.body.password === 'string' && req.body.password.length > 0) {
    if (req.body.password.length < 6) {
      return res.status(400).json({ message: 'Mật khẩu mới phải từ 6 ký tự trở lên.' });
    }
    target.password_hash = hashPassword(req.body.password);
    changed = true;
  }

  if (changed) {
    saveDatabaseNow();
    revokeUserSessions(target.id, 'Quyền hoặc mật khẩu tài khoản vừa được thay đổi. Vui lòng đăng nhập lại.');
  }

  const { password_hash, ...safe } = target;
  res.json({ ok: true, user: safe });
});

app.delete('/api/admin/users/:id', requireApiAdmin, (req, res) => {
  const target = db.users.find((u) => u.id === req.params.id);
  if (!target) return res.status(404).json({ message: 'Không tìm thấy tài khoản.' });
  if (target.id === req.user.id) {
    return res.status(400).json({ message: 'Không thể tự xóa tài khoản đang đăng nhập.' });
  }
  const adminCount = db.users.filter((u) => u.role === 'admin').length;
  if (target.role === 'admin' && adminCount <= 1) {
    return res.status(400).json({ message: 'Không thể xóa tài khoản Admin cuối cùng.' });
  }

  db.users = db.users.filter((u) => u.id !== target.id);
  saveDatabaseNow();
  revokeUserSessions(target.id, 'Tài khoản của bạn đã bị xóa.');
  res.json({ ok: true });
});

// =====================================================================
// 12. KHỞI CHẠY SERVER & LƯU SẠCH KHI TẮT
// =====================================================================
process.on('SIGINT', () => {
  try { saveDatabaseNow(); } catch {}
  process.exit(0);
});
process.on('SIGTERM', () => {
  try { saveDatabaseNow(); } catch {}
  process.exit(0);
});

connectMqtt();
server.listen(PORT, () => {
  console.log(`[WEB] Server dang chay tai: http://localhost:${PORT}`);
});