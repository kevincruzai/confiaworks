import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import path from 'path';
import http from 'http';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocketServer } from 'ws';
import multer from 'multer';
import { createRequire } from 'module';
import { readFileSync, existsSync } from 'fs';
import OpenAI from 'openai';
import Tesseract from 'tesseract.js';
import { initDb, seedData, all, get, run } from './db.js';

// ── Firebase Admin (for verifying phone OTP + Google tokens) ──────────────
const require = createRequire(import.meta.url);
const admin = require('firebase-admin');
const serviceAccount = JSON.parse(readFileSync(new URL('./serviceAccountKey.json', import.meta.url)));
if (!admin.apps.length) {
  admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 4600;
const JWT_SECRET = process.env.JWT_SECRET || 'confiaworks-secret-change-in-prod-2026';
const distPath = path.join(__dirname, '../frontend/dist');
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const openaiClient = OPENAI_API_KEY ? new OpenAI({ apiKey: OPENAI_API_KEY }) : null;
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || 'sk-10ac02c373214a12b66d0066b6a26ee0';
const deepseekClient = new OpenAI({ apiKey: DEEPSEEK_API_KEY, baseURL: 'https://api.deepseek.com' });
const WHATSAPP_TOKEN   = process.env.WHATSAPP_TOKEN   || '';
const WHATSAPP_PHONE_ID = process.env.WHATSAPP_PHONE_ID || '';

// In-memory cooldown to avoid spamming WhatsApp (10 min per sender-receiver pair)
const waCooldown = new Map();

async function sendWhatsAppNotification(toPhone, clientName, techFirstName) {
  if (!WHATSAPP_TOKEN || !WHATSAPP_PHONE_ID) return;
  let phone = String(toPhone).replace(/[^0-9]/g, '');
  if (phone.length === 8) phone = '503' + phone;           // bare SV number
  else if (phone.startsWith('0')) phone = phone.slice(1);  // remove leading 0 if any
  try {
    await fetch(`https://graph.facebook.com/v19.0/${WHATSAPP_PHONE_ID}/messages`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: phone,
        type: 'text',
        text: { body: `🔔 ¡Hola ${techFirstName}! Tienes un nuevo mensaje en ConfiaWork.\n\n👤 ${clientName} está buscando tus servicios y necesita tu ayuda.\n\n💬 Conéctate ahora para responderle:\nhttps://confiaworksv.com` },
      }),
    });
  } catch(e) { console.warn('[WhatsApp]', e.message); }
}

// ── Multer for KYC uploads ─────────────────────────────────────────────────
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, 'uploads')),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${Date.now()}-${crypto.randomUUID()}${ext}`);
  }
});
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 } });

// ── Middleware ─────────────────────────────────────────────────────────────
app.use(cors({ origin: process.env.CORS_ORIGIN?.split(',') || '*' }));
app.use(express.json({ limit: '10mb' }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.disable('x-powered-by');
initDb();
seedData().catch(() => {});

// ── Auth helpers ───────────────────────────────────────────────────────────
function signToken(user) {
  return jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '72h' });
}
function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!t) return res.status(401).json({ success: false, message: 'No autenticado' });
  try { req.user = jwt.verify(t, JWT_SECRET); next(); }
  catch { return res.status(401).json({ success: false, message: 'Token inválido' }); }
}
function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') return res.status(403).json({ success: false, message: 'Solo administradores' });
  next();
}
function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user?.role)) return res.status(403).json({ success: false, message: 'Sin permisos' });
    next();
  };
}

// ── WebSocket ──────────────────────────────────────────────────────────────
const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const wsClients = new Map();
wss.on('connection', (ws, req) => {
  const token = new URL(req.url, 'http://x').searchParams.get('token');
  if (!token) return ws.close();
  try {
    const u = jwt.verify(token, JWT_SECRET);
    ws.userId = u.id;
    wsClients.set(u.id, ws);
    // Only delete this specific socket — prevents race when a newer WS has already replaced it
    ws.on('close', () => { if (wsClients.get(u.id) === ws) wsClients.delete(u.id); });
    ws.on('message', async (raw) => {
      try {
        const data = JSON.parse(raw);
        if (data.type === 'chat' && data.to && data.text) {
          const text = String(data.text).slice(0, 2000);
          const saved = await run(
            'INSERT INTO chat_messages(sender_id,receiver_id,message) VALUES(?,?,?)',
            [u.id, data.to, text]
          );
          const msg = { type: 'chat', id: saved.lastID, from: u.id, to: data.to, text, ts: new Date().toISOString() };
          // Echo back to sender
          if (ws.readyState === 1) ws.send(JSON.stringify(msg));
          // Relay to receiver if online
          const recv = wsClients.get(data.to);
          if (recv?.readyState === 1) {
            recv.send(JSON.stringify(msg));
          } else {
            // Receiver is OFFLINE — bot auto-response + WhatsApp notification
            const cooldownKey = `${u.id}:${data.to}`;
            const lastNotif = waCooldown.get(cooldownKey) || 0;
            const waNotifDue = Date.now() - lastNotif > 10 * 60 * 1000;
            if (waNotifDue) waCooldown.set(cooldownKey, Date.now());
            // Always send the bot reply; only send WhatsApp notification when cooldown allows
            {
              const [techInfo, clientInfo] = await Promise.all([
                get('SELECT tp.full_name AS tech_name, u.phone, u.whatsapp FROM users u LEFT JOIN technician_profiles tp ON tp.user_id=u.id WHERE u.id=?', [data.to]),
                get('SELECT cp.full_name AS client_name FROM users u LEFT JOIN client_profiles cp ON cp.user_id=u.id WHERE u.id=?', [u.id]),
              ]);
              const techFirstName = (techInfo?.tech_name || 'el técnico').split(' ')[0];
              const clientName = clientInfo?.client_name || 'Un cliente';
              // Bot message sent via WS only (not stored in DB)
              const botText = `¡Hola! 👋 Soy el asistente de ConfiaWork. ${techFirstName} no está conectado en este momento, pero ya le envié una notificación sobre tu mensaje. ⏳ Por favor espera, pronto se pondrá en contacto contigo.`;
              const botMsg = { type: 'chat', id: Date.now(), from: 0, to: u.id, text: botText, ts: new Date().toISOString(), isBot: true };
              setTimeout(() => { if (ws.readyState === 1) ws.send(JSON.stringify(botMsg)); }, 1500);
              // WhatsApp notification to tech (only when cooldown allows)
              const phone = techInfo?.whatsapp || techInfo?.phone;
              if (phone && waNotifDue) sendWhatsAppNotification(phone, clientName, techFirstName);
            }
          }
        }
      } catch {}
    });
  } catch { ws.close(); }
});
function notifyUser(userId, data) {
  const ws = wsClients.get(userId);
  if (ws?.readyState === 1) ws.send(JSON.stringify(data));
}

// Check if a user is currently online (connected via WebSocket)
app.get('/api/users/:id/online', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  res.json({ online: wsClients.has(id) && wsClients.get(id)?.readyState === 1 });
});

function orderNum() {
  return 'CW-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 5).toUpperCase();
}

// ═══════════════════════════════════════════════════════════════════════════
//  HEALTH
// ═══════════════════════════════════════════════════════════════════════════
app.get('/api/health', (_req, res) => res.json({ ok: true, ts: new Date().toISOString() }));

// ═══════════════════════════════════════════════════════════════════════════
//  AUTH
// ═══════════════════════════════════════════════════════════════════════════
app.post('/api/auth/login', async (req, res) => {
  const { email, password, phone } = req.body || {};
  let user;
  if (phone) {
    const cleaned = String(phone).replace(/[^+\d]/g, '');
    const bare = cleaned.replace(/^\+503/, '');
    // Prefer exact full-format match first to avoid duplicate phone collisions
    user = await get('SELECT * FROM users WHERE phone=? OR phone=? ORDER BY CASE WHEN phone=? THEN 0 ELSE 1 END, id ASC LIMIT 1', [cleaned, bare, cleaned]);
  } else {
    user = await get('SELECT * FROM users WHERE lower(email)=lower(?)', [String(email || '')]);
  }
  if (!user) return res.status(401).json({ success: false, message: 'Credenciales inválidas' });
  if (user.status === 'suspended' || user.status === 'banned')
    return res.status(403).json({ success: false, message: 'Cuenta suspendida. Contacta soporte.' });
  const ok = await bcrypt.compare(String(password || ''), user.password_hash);
  if (!ok) return res.status(401).json({ success: false, message: 'Credenciales inválidas' });
  res.json({ success: true, token: signToken(user), user: { id: user.id, email: user.email, phone: user.phone, role: user.role } });
});

// Check if a phone number is already registered (before sending OTP)
app.get('/api/auth/check-phone', async (req, res) => {
  const raw = String(req.query.phone || '').replace(/[^0-9]/g, '');
  if (!raw) return res.status(400).json({ success: false, message: 'Teléfono requerido' });
  const full = '+503' + raw;
  const exists = await get(
    'SELECT id FROM users WHERE phone=? OR phone=? LIMIT 1',
    [full, raw]
  );
  res.json({ success: true, exists: !!exists });
});

// Phone-first registration (after Firebase OTP verification)
app.post('/api/auth/phone-register', async (req, res) => {
  const { idToken, name, password, role = 'client' } = req.body || {};
  if (!idToken || !name || !password) return res.status(400).json({ success: false, message: 'Faltan datos requeridos' });
  if (!['client', 'technician'].includes(role)) return res.status(400).json({ success: false, message: 'Rol inválido' });
  if (String(password).length < 6) return res.status(400).json({ success: false, message: 'La contraseña debe tener al menos 6 caracteres' });
  try {
    const decoded = await admin.auth().verifyIdToken(idToken);
    const phone = decoded.phone_number;
    if (!phone) return res.status(400).json({ success: false, message: 'Token no contiene número de teléfono' });
    const firebase_uid = decoded.uid;
    const existing = await get('SELECT id FROM users WHERE phone=? OR firebase_uid=?', [phone, firebase_uid]);
    if (existing) return res.status(409).json({ success: false, message: 'Este número ya está registrado. Inicia sesión.' });
    const hash = await bcrypt.hash(password, 10);
    const placeholderEmail = `phone_${phone.replace(/[^\d]/g, '')}@cw.internal`;
    const r = await run('INSERT INTO users(email,password_hash,role,phone,firebase_uid) VALUES(?,?,?,?,?)',
      [placeholderEmail, hash, role, phone, firebase_uid]);
    if (role === 'client') {
      await run('INSERT INTO client_profiles(user_id,full_name) VALUES(?,?)', [r.lastID, name]);
    } else {
      await run('INSERT INTO technician_profiles(user_id,full_name) VALUES(?,?)', [r.lastID, name]);
    }
    const user = await get('SELECT * FROM users WHERE id=?', [r.lastID]);
    res.json({ success: true, token: signToken(user), user: { id: user.id, phone: user.phone, role: user.role } });
  } catch (err) {
    if (err.code && err.code.startsWith('auth/')) return res.status(401).json({ success: false, message: 'Token Firebase inválido o expirado' });
    res.status(500).json({ success: false, message: err.message });
  }
});

// Google OAuth registration/login
app.post('/api/auth/google-auth', async (req, res) => {
  const { idToken, role = 'client' } = req.body || {};
  if (!idToken) return res.status(400).json({ success: false, message: 'Token requerido' });
  try {
    const decoded = await admin.auth().verifyIdToken(idToken);
    const { uid: firebase_uid, email, name: googleName, picture } = decoded;
    let user = await get('SELECT * FROM users WHERE firebase_uid=? OR (email IS NOT NULL AND lower(email)=lower(?))', [firebase_uid, email || '']);
    if (!user) {
      const hash = await bcrypt.hash(crypto.randomUUID(), 10);
      const r = await run('INSERT INTO users(email,password_hash,role,firebase_uid) VALUES(?,?,?,?)',
        [email || `google_${firebase_uid}@cw.internal`, hash, role, firebase_uid]);
      await run(role === 'client'
        ? 'INSERT INTO client_profiles(user_id,full_name,profile_image_url) VALUES(?,?,?)'
        : 'INSERT INTO technician_profiles(user_id,full_name,profile_image_url) VALUES(?,?,?)',
        [r.lastID, googleName || email || 'Usuario', picture || null]);
      user = await get('SELECT * FROM users WHERE id=?', [r.lastID]);
    } else if (!user.firebase_uid) {
      await run('UPDATE users SET firebase_uid=? WHERE id=?', [firebase_uid, user.id]);
    }
    if (user.status === 'suspended' || user.status === 'banned')
      return res.status(403).json({ success: false, message: 'Cuenta suspendida' });
    res.json({ success: true, token: signToken(user), user: { id: user.id, email: user.email, phone: user.phone, role: user.role } });
  } catch (err) {
    if (err.code && err.code.startsWith('auth/')) return res.status(401).json({ success: false, message: 'Token Google inválido' });
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/auth/phone-reset-password', async (req, res) => {
  const { idToken, new_password } = req.body || {};
  if (!idToken || !new_password) return res.status(400).json({ success: false, message: 'Faltan datos requeridos' });
  if (String(new_password).length < 6) return res.status(400).json({ success: false, message: 'La contraseña debe tener al menos 6 caracteres' });
  try {
    const decoded = await admin.auth().verifyIdToken(idToken);
    const phone = decoded.phone_number;
    if (!phone) return res.status(400).json({ success: false, message: 'Token no contiene número de teléfono' });
    const user = await get('SELECT * FROM users WHERE phone=?', [phone]);
    if (!user) return res.status(404).json({ success: false, message: 'No existe una cuenta con ese número de teléfono' });
    const hash = await bcrypt.hash(new_password, 10);
    await run('UPDATE users SET password_hash=? WHERE id=?', [hash, user.id]);
    const updated = await get('SELECT * FROM users WHERE id=?', [user.id]);
    res.json({ success: true, token: signToken(updated) });
  } catch (err) {
    if (err.code && err.code.startsWith('auth/')) return res.status(401).json({ success: false, message: 'Token Firebase inválido o expirado' });
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/auth/register', async (req, res) => {
  const { email, password, name, phone, role = 'client' } = req.body || {};
  if (!password || !name) return res.status(400).json({ success: false, message: 'Nombre y contraseña son requeridos' });
  if (!phone && !email) return res.status(400).json({ success: false, message: 'Ingresa un número de teléfono' });
  if (!['client', 'technician'].includes(role)) return res.status(400).json({ success: false, message: 'Rol inválido' });
  if (String(password).length < 6) return res.status(400).json({ success: false, message: 'La contraseña debe tener al menos 6 caracteres' });
  // Normalise phone
  const cleanPhone = phone ? String(phone).replace(/[^+\d]/g, '').replace(/^\+503/, '') : null;
  const fullPhone = cleanPhone ? '+503' + cleanPhone : null;
  // Check duplicates
  if (fullPhone) {
    const ex = await get('SELECT id FROM users WHERE phone=? OR phone=?', [fullPhone, cleanPhone]);
    if (ex) return res.status(409).json({ success: false, message: 'Este número ya está registrado. Inicia sesión.' });
  }
  if (email) {
    const ex = await get('SELECT id FROM users WHERE lower(email)=lower(?)', [email]);
    if (ex) return res.status(409).json({ success: false, message: 'Este correo ya está registrado.' });
  }
  const resolvedEmail = email ? String(email).toLowerCase() : `phone_${cleanPhone}@cw.internal`;
  const hash = await bcrypt.hash(password, 10);
  const r = await run('INSERT INTO users(email,password_hash,role,phone) VALUES(?,?,?,?)',
    [resolvedEmail, hash, role, fullPhone || null]);
  if (role === 'client') {
    await run('INSERT INTO client_profiles(user_id,full_name) VALUES(?,?)', [r.lastID, name]);
  } else {
    await run('INSERT INTO technician_profiles(user_id,full_name) VALUES(?,?)', [r.lastID, name]);
  }
  const user = await get('SELECT * FROM users WHERE id=?', [r.lastID]);
  res.json({ success: true, token: signToken(user), user: { id: user.id, phone: user.phone, email: user.email, role: user.role } });
});

app.get('/api/auth/me', requireAuth, async (req, res) => {
  const user = await get('SELECT id,email,role,status,phone,whatsapp,created_at FROM users WHERE id=?', [req.user.id]);
  if (!user) return res.status(404).json({ success: false });
  let profile = null;
  if (user.role === 'client') {
    profile = await get('SELECT * FROM client_profiles WHERE user_id=?', [user.id]);
  } else if (user.role === 'technician') {
    profile = await get('SELECT * FROM technician_profiles WHERE user_id=?', [user.id]);
    if (profile) {
      // Merge key profile fields into user so frontend AuthCtx has them
      Object.assign(user, {
        full_name: profile.full_name,
        bio: profile.bio,
        kyc_status: profile.kyc_status,
        kyc_rejection_reason: profile.kyc_rejection_reason,
        dui: profile.dui,
        dui_number: profile.dui_number,
        dui_name_extracted: profile.dui_name_extracted,
        dui_dob: profile.dui_dob,
        dui_expiry: profile.dui_expiry,
        dui_ai_verified: profile.dui_ai_verified,
        dui_ai_verified_at: profile.dui_ai_verified_at,
        city: profile.city,
        department: profile.department,
        availability_status: profile.availability_status,
        average_rating: profile.average_rating,
        completed_orders: profile.completed_orders,
        membership_level: profile.membership_level,
      });
    }
  }
  res.json({ success: true, user, profile });
});

app.patch('/api/auth/profile', requireAuth, async (req, res) => {
  const { name, phone, whatsapp, bio, city, department, address, specialties } = req.body || {};
  if (phone !== undefined) await run('UPDATE users SET phone=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [phone, req.user.id]);
  if (whatsapp !== undefined) await run('UPDATE users SET whatsapp=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [whatsapp, req.user.id]);
  if (req.user.role === 'client') {
    if (name) await run('UPDATE client_profiles SET full_name=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?', [name, req.user.id]);
    if (city !== undefined) await run('UPDATE client_profiles SET city=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?', [city, req.user.id]);
    if (department !== undefined) await run('UPDATE client_profiles SET department=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?', [department, req.user.id]);
    if (address !== undefined) await run('UPDATE client_profiles SET address=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?', [address, req.user.id]);
  } else if (req.user.role === 'technician') {
    if (name) await run('UPDATE technician_profiles SET full_name=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?', [name, req.user.id]);
    if (bio !== undefined) await run('UPDATE technician_profiles SET bio=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?', [bio, req.user.id]);
    if (city !== undefined) await run('UPDATE technician_profiles SET city=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?', [city, req.user.id]);
    if (department !== undefined) await run('UPDATE technician_profiles SET department=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?', [department, req.user.id]);
    if (specialties !== undefined) {
      const sp = Array.isArray(specialties) ? specialties.join(',') : specialties;
      await run('UPDATE technician_profiles SET specialties=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?', [sp, req.user.id]);
    }
  }
  res.json({ success: true });
});

// Profile photo upload (client + technician)
app.post('/api/auth/profile-photo', requireAuth, upload.single('photo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, message: 'No se recibió archivo' });
  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowedTypes.includes(req.file.mimetype)) {
    return res.status(400).json({ success: false, message: 'Solo JPG, PNG o WebP' });
  }
  const photoUrl = `/uploads/${req.file.filename}`;
  if (req.user.role === 'client') {
    await run('UPDATE client_profiles SET profile_image_url=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?', [photoUrl, req.user.id]);
  } else if (req.user.role === 'technician') {
    await run('UPDATE technician_profiles SET profile_image_url=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?', [photoUrl, req.user.id]);
  }
  res.json({ success: true, photoUrl });
});

app.patch('/api/auth/password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) return res.status(400).json({ success: false, message: 'Se requieren ambas contraseñas' });
  if (String(newPassword).length < 8) return res.status(400).json({ success: false, message: 'Mínimo 8 caracteres' });
  const user = await get('SELECT * FROM users WHERE id=?', [req.user.id]);
  const ok = await bcrypt.compare(currentPassword, user.password_hash);
  if (!ok) return res.status(401).json({ success: false, message: 'Contraseña actual incorrecta' });
  const hash = await bcrypt.hash(newPassword, 10);
  await run('UPDATE users SET password_hash=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [hash, req.user.id]);
  res.json({ success: true });
});

// ═══════════════════════════════════════════════════════════════════════════
//  PUBLIC CATALOG
// ═══════════════════════════════════════════════════════════════════════════
app.get('/api/catalog/categories', async (_req, res) => {
  const rows = await all('SELECT * FROM service_categories WHERE is_active=1 ORDER BY id ASC');
  res.json({ success: true, data: rows });
});

app.get('/api/catalog/services', async (req, res) => {
  const { category } = req.query;
  let sql = 'SELECT s.*,sc.name as category_name FROM services s JOIN service_categories sc ON sc.id=s.category_id WHERE s.is_active=1';
  const params = [];
  if (category) { sql += ' AND s.category_id=?'; params.push(category); }
  sql += ' ORDER BY sc.name, s.name';
  const rows = await all(sql, params);
  res.json({ success: true, data: rows });
});

app.get('/api/catalog/technicians', async (req, res) => {
  const { q, category_id } = req.query;
  let sql = `
    SELECT tp.id, tp.user_id, tp.full_name, tp.bio, tp.profile_image_url, tp.average_rating,
           tp.rating_count, tp.completed_orders, tp.membership_level, tp.trust_level,
           tp.city, tp.department, tp.availability_status,
           GROUP_CONCAT(DISTINCT sc.name) as specialties_names
    FROM technician_profiles tp
    JOIN users u ON u.id=tp.user_id
    LEFT JOIN technician_services tsv ON tsv.technician_id=tp.id
    LEFT JOIN services sv ON sv.id=tsv.service_id
    LEFT JOIN service_categories sc ON sc.id=sv.category_id
    WHERE tp.kyc_status='approved' AND u.status='active'
  `;
  const params = [];
  if (q) {
    sql += ` AND (tp.full_name LIKE ? OR tp.bio LIKE ? OR sc.name LIKE ?)`;
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (category_id) {
    sql += ` AND sc.id=?`;
    params.push(category_id);
  }
  sql += ` GROUP BY tp.id ORDER BY tp.average_rating DESC, tp.completed_orders DESC LIMIT 100`;
  const rows = await all(sql, params);
  res.json({ success: true, data: rows });
});

// ═══════════════════════════════════════════════════════════════════════════
//  CLIENT ENDPOINTS
// ═══════════════════════════════════════════════════════════════════════════
async function getClientProfile(userId) {
  return get('SELECT * FROM client_profiles WHERE user_id=?', [userId]);
}

app.get('/api/client/dashboard', requireAuth, requireRole('client', 'admin'), async (req, res) => {
  const cp = await getClientProfile(req.user.id);
  if (!cp) return res.status(404).json({ success: false });
  const totalOrders = await get('SELECT COUNT(*) as c FROM orders WHERE client_id=?', [cp.id]);
  const activeOrders = await get(`SELECT COUNT(*) as c FROM orders WHERE client_id=? AND status IN ('open','assigned','in_progress')`, [cp.id]);
  const completedOrders = await get(`SELECT COUNT(*) as c FROM orders WHERE client_id=? AND status='completed'`, [cp.id]);
  const recentOrders = await all(`
    SELECT o.*, sc.name as category_name, sc.icon as category_icon,
           tp.full_name as tech_name, tp.average_rating as tech_rating, s.name as service_name
    FROM orders o
    LEFT JOIN service_categories sc ON sc.id=o.category_id
    LEFT JOIN technician_profiles tp ON tp.id=o.technician_id
    LEFT JOIN services s ON s.id=o.service_id
    WHERE o.client_id=? ORDER BY o.created_at DESC LIMIT 5`, [cp.id]);
  const byStatus = await all(`SELECT status, COUNT(*) as count FROM orders WHERE client_id=? GROUP BY status`, [cp.id]);
  res.json({ success: true, data: {
    profile: cp,
    totalOrders: totalOrders?.c || 0,
    activeOrders: activeOrders?.c || 0,
    completedOrders: completedOrders?.c || 0,
    recentOrders, byStatus
  }});
});

app.get('/api/client/orders', requireAuth, requireRole('client', 'admin'), async (req, res) => {
  const cp = await getClientProfile(req.user.id);
  if (!cp) return res.status(404).json({ success: false });
  const { status } = req.query;
  let sql = `
    SELECT o.*, sc.name as category_name, sc.icon as category_icon, sc.color as category_color,
           tp.full_name as tech_name, tp.average_rating as tech_rating, tp.profile_image_url as tech_photo,
           s.name as service_name,
           (SELECT COUNT(*) FROM order_proposals WHERE order_id=o.id AND status='pending') as proposal_count
    FROM orders o
    LEFT JOIN service_categories sc ON sc.id=o.category_id
    LEFT JOIN technician_profiles tp ON tp.id=o.technician_id
    LEFT JOIN services s ON s.id=o.service_id
    WHERE o.client_id=?`;
  const params = [cp.id];
  if (status) { sql += ' AND o.status=?'; params.push(status); }
  sql += ' ORDER BY o.created_at DESC';
  const rows = await all(sql, params);
  res.json({ success: true, data: rows });
});

app.post('/api/client/orders', requireAuth, requireRole('client', 'admin'), async (req, res) => {
  const { title, description, category_id, service_id, address, city, department, scheduled_date, latitude, longitude } = req.body || {};
  if (!title || !address || !category_id) return res.status(400).json({ success: false, message: 'Título, categoría y dirección son requeridos' });
  const cp = await getClientProfile(req.user.id);
  if (!cp) return res.status(404).json({ success: false });
  const num = orderNum();
  const r = await run(`INSERT INTO orders(order_number,client_id,service_id,category_id,title,description,address,city,department,latitude,longitude,scheduled_date) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    [num, cp.id, service_id || null, category_id, title, description || '', address, city || '', department || '', latitude || null, longitude || null, scheduled_date || null]);
  // Notify technicians with matching services (simplified — notify all)
  res.json({ success: true, id: r.lastID, order_number: num });
});

app.get('/api/client/orders/:id', requireAuth, requireRole('client', 'admin'), async (req, res) => {
  const cp = await getClientProfile(req.user.id);
  const order = await get(`
    SELECT o.*, sc.name as category_name, sc.icon as category_icon,
           tp.full_name as tech_name, tp.average_rating as tech_rating, tp.profile_image_url as tech_photo, u2.phone as tech_phone,
           s.name as service_name, COALESCE(o.views_count,0) as views_count,
           or2.rating as my_rating, or2.comment as my_comment
    FROM orders o
    LEFT JOIN service_categories sc ON sc.id=o.category_id
    LEFT JOIN technician_profiles tp ON tp.id=o.technician_id
    LEFT JOIN users u2 ON u2.id=tp.user_id
    LEFT JOIN services s ON s.id=o.service_id
    LEFT JOIN order_ratings or2 ON or2.order_id=o.id
    WHERE o.id=? AND (o.client_id=? OR ?='admin')`, [req.params.id, cp?.id || 0, req.user.role]);
  if (!order) return res.status(404).json({ success: false, message: 'Orden no encontrada' });
  const proposals = await all(`
    SELECT op.*, tp.full_name as tech_name, tp.average_rating, tp.completed_orders,
           tp.profile_image_url, tp.trust_level, tp.membership_level, tp.kyc_status
    FROM order_proposals op
    JOIN technician_profiles tp ON tp.id=op.technician_id
    WHERE op.order_id=? ORDER BY op.created_at ASC`, [order.id]);
  res.json({ success: true, data: { ...order, proposals } });
});

app.post('/api/client/orders/:id/accept-proposal/:proposalId', requireAuth, requireRole('client'), async (req, res) => {
  const cp = await getClientProfile(req.user.id);
  const order = await get('SELECT * FROM orders WHERE id=? AND client_id=?', [req.params.id, cp?.id || 0]);
  if (!order) return res.status(404).json({ success: false, message: 'Orden no encontrada' });
  if (order.status !== 'open') return res.status(400).json({ success: false, message: 'La orden ya no está disponible' });
  const proposal = await get('SELECT * FROM order_proposals WHERE id=? AND order_id=? AND status="pending"', [req.params.proposalId, order.id]);
  if (!proposal) return res.status(404).json({ success: false, message: 'Propuesta no encontrada' });
  // Accept proposal, reject others, assign technician
  await run('UPDATE order_proposals SET status="accepted", updated_at=CURRENT_TIMESTAMP WHERE id=?', [proposal.id]);
  await run('UPDATE order_proposals SET status="rejected", updated_at=CURRENT_TIMESTAMP WHERE order_id=? AND id!=?', [order.id, proposal.id]);
  await run('UPDATE orders SET technician_id=?, estimated_price=?, status="assigned", updated_at=CURRENT_TIMESTAMP WHERE id=?',
    [proposal.technician_id, proposal.proposed_price, order.id]);
  // Notify technician
  const techUser = await get('SELECT user_id FROM technician_profiles WHERE id=?', [proposal.technician_id]);
  if (techUser) {
    await run('INSERT INTO notifications(user_id,type,title,message) VALUES(?,?,?,?)',
      [techUser.user_id, 'success', '¡Propuesta aceptada!', `Tu propuesta para "${order.title}" fue aceptada. Coordina con el cliente.`]);
    notifyUser(techUser.user_id, { type: 'notification', title: '¡Propuesta aceptada!' });
  }
  res.json({ success: true });
});

app.post('/api/client/orders/:id/rate', requireAuth, requireRole('client'), async (req, res) => {
  const { rating, comment } = req.body || {};
  if (!rating || rating < 1 || rating > 5) return res.status(400).json({ success: false, message: 'Rating debe ser entre 1 y 5' });
  const cp = await getClientProfile(req.user.id);
  const order = await get('SELECT * FROM orders WHERE id=? AND client_id=? AND status="completed"', [req.params.id, cp?.id || 0]);
  if (!order) return res.status(404).json({ success: false, message: 'Orden no encontrada o no completada' });
  const existing = await get('SELECT id FROM order_ratings WHERE order_id=?', [order.id]);
  if (existing) return res.status(409).json({ success: false, message: 'Ya calificaste esta orden' });
  await run('INSERT INTO order_ratings(order_id,client_id,technician_id,rating,comment) VALUES(?,?,?,?,?)',
    [order.id, cp.id, order.technician_id, rating, comment || '']);
  // Update technician avg rating
  const avg = await get('SELECT AVG(rating) as a, COUNT(*) as c FROM order_ratings WHERE technician_id=?', [order.technician_id]);
  await run('UPDATE technician_profiles SET average_rating=?, rating_count=?, updated_at=CURRENT_TIMESTAMP WHERE id=?',
    [Math.round((avg?.a || 0) * 100) / 100, avg?.c || 0, order.technician_id]);
  // Check medals
  await checkMedals(order.technician_id);
  res.json({ success: true });
});

app.post('/api/client/orders/:id/dispute', requireAuth, requireRole('client'), async (req, res) => {
  const { reason, description } = req.body || {};
  if (!reason) return res.status(400).json({ success: false, message: 'Razón requerida' });
  const cp = await getClientProfile(req.user.id);
  const order = await get('SELECT * FROM orders WHERE id=? AND client_id=?', [req.params.id, cp?.id || 0]);
  if (!order) return res.status(404).json({ success: false });
  await run('INSERT INTO disputes(order_id,reporter_id,reason,description) VALUES(?,?,?,?)',
    [order.id, req.user.id, reason, description || '']);
  await run('UPDATE orders SET status="disputed", updated_at=CURRENT_TIMESTAMP WHERE id=?', [order.id]);
  res.json({ success: true });
});

// ── GET /api/client/subscription ────────────────────────────────────────────
app.get('/api/client/subscription', requireAuth, requireRole('client', 'admin'), async (req, res) => {
  const cp = await getClientProfile(req.user.id);
  if (!cp) return res.status(404).json({ success: false });
  const sub = await get(
    `SELECT * FROM client_subscriptions WHERE client_id=? AND status='active' AND expires_at > CURRENT_TIMESTAMP ORDER BY expires_at DESC LIMIT 1`,
    [cp.id]
  );
  if (sub) {
    const daysRemaining = Math.max(0, Math.ceil((new Date(sub.expires_at) - new Date()) / 86400000));
    return res.json({ success: true, data: { active: true, plan: sub.plan, expires_at: sub.expires_at, days_remaining: daysRemaining, card_last4: sub.card_last4, card_brand: sub.card_brand } });
  }
  res.json({ success: true, data: { active: false } });
});

// ── POST /api/client/subscription/purchase ────────────────────────────────────
app.post('/api/client/subscription/purchase', requireAuth, requireRole('client', 'admin'), async (req, res) => {
  const { card_number, expiry, cvv, card_holder } = req.body || {};
  if (!card_number || !expiry || !cvv || !card_holder)
    return res.status(400).json({ success: false, message: 'Datos de tarjeta incompletos' });
  const digits = card_number.replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19)
    return res.status(400).json({ success: false, message: 'Número de tarjeta inválido' });
  const [expM, expY] = (expiry || '').split('/');
  const now = new Date();
  if (!expM || !expY || parseInt(expY) < (now.getFullYear() % 100) || (parseInt(expY) === (now.getFullYear() % 100) && parseInt(expM) < now.getMonth() + 1))
    return res.status(400).json({ success: false, message: 'Tarjeta vencida' });
  const cp = await getClientProfile(req.user.id);
  if (!cp) return res.status(404).json({ success: false });
  await run(`UPDATE client_subscriptions SET status='cancelled' WHERE client_id=? AND status='active'`, [cp.id]);
  const card_last4 = digits.slice(-4);
  const card_brand = digits[0] === '4' ? 'Visa' : digits[0] === '5' ? 'Mastercard' : digits[0] === '3' ? 'Amex' : 'Tarjeta';
  const txRef = `TXN-${Date.now()}-${Math.random().toString(36).slice(2,8).toUpperCase()}`;
  const expiresAt = new Date(); expiresAt.setDate(expiresAt.getDate() + 30);
  await run(
    `INSERT INTO client_subscriptions(client_id,plan,amount,card_last4,card_brand,transaction_ref,expires_at) VALUES(?,?,?,?,?,?,?)`,
    [cp.id, 'premium', 30.00, card_last4, card_brand, txRef, expiresAt.toISOString()]
  );
  await run(`UPDATE client_profiles SET membership_type='premium', membership_expires_at=? WHERE id=?`, [expiresAt.toISOString(), cp.id]);
  await run(
    `INSERT INTO platform_payments(user_id,transaction_id,amount,currency,status,payment_type,reference) VALUES(?,?,6.00,'USD','completed','subscription','cliente-premium')`,
    [req.user.id, txRef]
  );
  res.json({ success: true, expires_at: expiresAt.toISOString(), transaction_ref: txRef, card_brand, card_last4 });
});

// Client addresses
app.get('/api/client/addresses', requireAuth, requireRole('client'), async (req, res) => {
  const cp = await getClientProfile(req.user.id);
  const rows = await all('SELECT * FROM client_addresses WHERE client_id=? ORDER BY id DESC', [cp?.id || 0]);
  res.json({ success: true, data: rows });
});
app.post('/api/client/addresses', requireAuth, requireRole('client'), async (req, res) => {
  const { alias, address, city, department, latitude, longitude } = req.body || {};
  if (!alias || !address) return res.status(400).json({ success: false, message: 'Alias y dirección requeridos' });
  const cp = await getClientProfile(req.user.id);
  const r = await run('INSERT INTO client_addresses(client_id,alias,address,city,department,latitude,longitude) VALUES(?,?,?,?,?,?,?)',
    [cp.id, alias, address, city || '', department || '', latitude || null, longitude || null]);
  res.json({ success: true, id: r.lastID });
});
app.delete('/api/client/addresses/:id', requireAuth, requireRole('client'), async (req, res) => {
  const cp = await getClientProfile(req.user.id);
  await run('DELETE FROM client_addresses WHERE id=? AND client_id=?', [req.params.id, cp?.id || 0]);
  res.json({ success: true });
});

// ═══════════════════════════════════════════════════════════════════════════
//  TECHNICIAN ENDPOINTS
// ═══════════════════════════════════════════════════════════════════════════
async function getTechProfile(userId) {
  return get('SELECT * FROM technician_profiles WHERE user_id=?', [userId]);
}

async function checkMedals(techId) {
  const tech = await get('SELECT * FROM technician_profiles WHERE id=?', [techId]);
  if (!tech) return;
  const medals = [
    { type: 'primer_servicio', check: () => tech.completed_orders >= 1, progress: Math.min(tech.completed_orders, 1) },
    { type: 'cinco_servicios', check: () => tech.completed_orders >= 5, progress: Math.min(tech.completed_orders, 5) },
    { type: 'diez_servicios', check: () => tech.completed_orders >= 10, progress: Math.min(tech.completed_orders, 10) },
    { type: 'veinte_servicios', check: () => tech.completed_orders >= 20, progress: Math.min(tech.completed_orders, 20) },
    { type: 'cinco_estrellas', check: () => tech.average_rating >= 4.5 && tech.rating_count >= 5, progress: tech.rating_count >= 5 && tech.average_rating >= 4.5 ? 1 : 0 },
    { type: 'kyc_verificado', check: () => tech.kyc_status === 'approved', progress: tech.kyc_status === 'approved' ? 1 : 0 },
  ];
  for (const m of medals) {
    const obtained = m.check() ? 1 : 0;
    await run(`INSERT INTO technician_medals(technician_id,medal_type,progress,is_obtained,obtained_at) VALUES(?,?,?,?,?)
               ON CONFLICT(technician_id,medal_type) DO UPDATE SET progress=excluded.progress,is_obtained=excluded.is_obtained,obtained_at=CASE WHEN excluded.is_obtained=1 AND technician_medals.obtained_at IS NULL THEN CURRENT_TIMESTAMP ELSE technician_medals.obtained_at END`,
      [techId, m.type, m.progress, obtained, obtained ? new Date().toISOString() : null]);
  }
}

app.get('/api/technician/dashboard', requireAuth, requireRole('technician', 'admin'), async (req, res) => {
  const tp = await getTechProfile(req.user.id);
  if (!tp) return res.status(404).json({ success: false });
  const activeOrders = await get(`SELECT COUNT(*) as c FROM orders WHERE technician_id=? AND status IN ('assigned','in_progress')`, [tp.id]);
  const completedOrders = await get(`SELECT COUNT(*) as c FROM orders WHERE technician_id=? AND status='completed'`, [tp.id]);
  const pendingProposals = await get(`SELECT COUNT(*) as c FROM order_proposals WHERE technician_id=? AND status='pending'`, [tp.id]);
  const availableOrders = await get(`SELECT COUNT(*) as c FROM orders WHERE status='open'`, []);
  const recentActivity = await all(`
    SELECT o.id, o.order_number, o.title, o.status, o.created_at, sc.name as category_name, sc.icon
    FROM orders o LEFT JOIN service_categories sc ON sc.id=o.category_id
    WHERE o.technician_id=? ORDER BY o.updated_at DESC LIMIT 5`, [tp.id]);
  const medals = await all('SELECT * FROM technician_medals WHERE technician_id=?', [tp.id]);
  res.json({ success: true, data: {
    profile: tp,
    activeOrders: activeOrders?.c || 0,
    completedOrders: completedOrders?.c || 0,
    pendingProposals: pendingProposals?.c || 0,
    availableOrders: availableOrders?.c || 0,
    recentActivity, medals
  }});
});

app.get('/api/technician/available-orders', requireAuth, requireRole('technician'), async (req, res) => {
  const tp = await getTechProfile(req.user.id);
  if (!tp) return res.status(404).json({ success: false });
  const { category } = req.query;
  let sql = `
    SELECT o.*, sc.name as category_name, sc.icon as category_icon, sc.color as category_color,
           cp.full_name as client_name, cp.average_rating as client_rating,
           COALESCE(o.views_count,0) as views_count,
           (SELECT COUNT(*) FROM order_proposals WHERE order_id=o.id) as proposal_count,
           (SELECT id FROM order_proposals WHERE order_id=o.id AND technician_id=? AND status!='cancelled') as my_proposal_id
    FROM orders o
    LEFT JOIN service_categories sc ON sc.id=o.category_id
    LEFT JOIN client_profiles cp ON cp.id=o.client_id
    WHERE o.status='open'`;
  const params = [tp.id];
  if (category) { sql += ' AND o.category_id=?'; params.push(category); }
  sql += ' ORDER BY o.created_at DESC';
  const rows = await all(sql, params);
  res.json({ success: true, data: rows });
});

app.get('/api/technician/proposals', requireAuth, requireRole('technician'), async (req, res) => {
  const tp = await getTechProfile(req.user.id);
  const rows = await all(`
    SELECT op.*, o.title, o.order_number, o.status as order_status, o.address, o.city,
           sc.name as category_name, sc.icon, cp.full_name as client_name
    FROM order_proposals op
    JOIN orders o ON o.id=op.order_id
    LEFT JOIN service_categories sc ON sc.id=o.category_id
    LEFT JOIN client_profiles cp ON cp.id=o.client_id
    WHERE op.technician_id=? ORDER BY op.created_at DESC`, [tp?.id || 0]);
  res.json({ success: true, data: rows });
});

app.post('/api/technician/proposals', requireAuth, requireRole('technician'), async (req, res) => {
  const { order_id, proposed_price, comment, estimated_duration } = req.body || {};
  if (!order_id || !proposed_price) return res.status(400).json({ success: false, message: 'Orden y precio son requeridos' });
  const tp = await getTechProfile(req.user.id);
  if (!tp) return res.status(404).json({ success: false });
  if (tp.kyc_status !== 'approved') return res.status(403).json({ success: false, message: 'Debes completar la verificación KYC antes de hacer propuestas' });
  const order = await get('SELECT * FROM orders WHERE id=? AND status="open"', [order_id]);
  if (!order) return res.status(404).json({ success: false, message: 'Orden no encontrada o ya no está disponible' });
  const existing = await get('SELECT id FROM order_proposals WHERE order_id=? AND technician_id=? AND status!="cancelled"', [order_id, tp.id]);
  if (existing) return res.status(409).json({ success: false, message: 'Ya tienes una propuesta activa para esta orden' });
  const r = await run('INSERT INTO order_proposals(order_id,technician_id,proposed_price,comment,estimated_duration) VALUES(?,?,?,?,?)',
    [order_id, tp.id, proposed_price, comment || '', estimated_duration || '']);
  // Notify client
  const clientUser = await get('SELECT u.id FROM users u JOIN client_profiles cp ON cp.user_id=u.id WHERE cp.id=?', [order.client_id]);
  if (clientUser) {
    await run('INSERT INTO notifications(user_id,type,title,message) VALUES(?,?,?,?)',
      [clientUser.id, 'info', 'Nueva propuesta recibida', `Tienes una nueva propuesta para tu orden "${order.title}"`]);
    notifyUser(clientUser.id, { type: 'notification', title: 'Nueva propuesta' });
  }
  res.json({ success: true, id: r.lastID });
});

app.patch('/api/technician/proposals/:id', requireAuth, requireRole('technician'), async (req, res) => {
  const { proposed_price, comment, estimated_duration } = req.body || {};
  const tp = await getTechProfile(req.user.id);
  const prop = await get('SELECT * FROM order_proposals WHERE id=? AND technician_id=? AND status="pending"', [req.params.id, tp?.id || 0]);
  if (!prop) return res.status(404).json({ success: false });
  if (proposed_price) await run('UPDATE order_proposals SET proposed_price=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [proposed_price, prop.id]);
  if (comment !== undefined) await run('UPDATE order_proposals SET comment=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [comment, prop.id]);
  if (estimated_duration) await run('UPDATE order_proposals SET estimated_duration=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [estimated_duration, prop.id]);
  res.json({ success: true });
});

app.delete('/api/technician/proposals/:id', requireAuth, requireRole('technician'), async (req, res) => {
  const tp = await getTechProfile(req.user.id);
  await run('UPDATE order_proposals SET status="cancelled", updated_at=CURRENT_TIMESTAMP WHERE id=? AND technician_id=? AND status="pending"',
    [req.params.id, tp?.id || 0]);
  res.json({ success: true });
});

app.get('/api/technician/orders', requireAuth, requireRole('technician'), async (req, res) => {
  const tp = await getTechProfile(req.user.id);
  const { status } = req.query;
  let sql = `
    SELECT o.*, sc.name as category_name, sc.icon, sc.color, cp.full_name as client_name,
           u.phone as client_phone, u.whatsapp as client_whatsapp,
           or2.rating as client_rating, or2.comment as client_comment
    FROM orders o
    LEFT JOIN service_categories sc ON sc.id=o.category_id
    LEFT JOIN client_profiles cp ON cp.id=o.client_id
    LEFT JOIN users u ON u.id=cp.user_id
    LEFT JOIN order_ratings or2 ON or2.order_id=o.id
    WHERE o.technician_id=?`;
  const params = [tp?.id || 0];
  if (status) { sql += ' AND o.status=?'; params.push(status); }
  sql += ' ORDER BY o.updated_at DESC';
  const rows = await all(sql, params);
  res.json({ success: true, data: rows });
});

app.post('/api/technician/orders/:id/start', requireAuth, requireRole('technician'), async (req, res) => {
  const tp = await getTechProfile(req.user.id);
  await run('UPDATE orders SET status="in_progress", updated_at=CURRENT_TIMESTAMP WHERE id=? AND technician_id=? AND status="assigned"',
    [req.params.id, tp?.id || 0]);
  res.json({ success: true });
});

app.post('/api/technician/orders/:id/complete', requireAuth, requireRole('technician'), async (req, res) => {
  const { final_price } = req.body || {};
  const tp = await getTechProfile(req.user.id);
  const order = await get('SELECT * FROM orders WHERE id=? AND technician_id=? AND status IN ("assigned","in_progress")', [req.params.id, tp?.id || 0]);
  if (!order) return res.status(404).json({ success: false });
  await run('UPDATE orders SET status="completed", completed_date=CURRENT_TIMESTAMP, final_price=?, updated_at=CURRENT_TIMESTAMP WHERE id=?',
    [final_price || order.estimated_price, order.id]);
  await run('UPDATE technician_profiles SET completed_orders=completed_orders+1, updated_at=CURRENT_TIMESTAMP WHERE id=?', [tp.id]);
  await checkMedals(tp.id);
  // Notify client to rate
  const clientUser = await get('SELECT u.id FROM users u JOIN client_profiles cp ON cp.user_id=u.id WHERE cp.id=?', [order.client_id]);
  if (clientUser) {
    await run('INSERT INTO notifications(user_id,type,title,message) VALUES(?,?,?,?)',
      [clientUser.id, 'success', 'Servicio completado', `El servicio "${order.title}" fue completado. ¡No olvides calificar al técnico!`]);
    notifyUser(clientUser.id, { type: 'notification', title: 'Servicio completado' });
  }
  res.json({ success: true });
});

// Technician services
app.get('/api/technician/services', requireAuth, requireRole('technician'), async (req, res) => {
  const tp = await getTechProfile(req.user.id);
  const rows = await all(`
    SELECT ts.*, s.name, s.description, s.base_price, s.unit, sc.name as category_name
    FROM technician_services ts
    JOIN services s ON s.id=ts.service_id
    JOIN service_categories sc ON sc.id=s.category_id
    WHERE ts.technician_id=?`, [tp?.id || 0]);
  res.json({ success: true, data: rows });
});

app.post('/api/technician/services', requireAuth, requireRole('technician'), async (req, res) => {
  const { service_id, custom_price } = req.body || {};
  if (!service_id) return res.status(400).json({ success: false, message: 'service_id requerido' });
  const tp = await getTechProfile(req.user.id);
  await run('INSERT OR IGNORE INTO technician_services(technician_id,service_id,custom_price) VALUES(?,?,?)',
    [tp.id, service_id, custom_price || null]);
  res.json({ success: true });
});

app.delete('/api/technician/services/:serviceId', requireAuth, requireRole('technician'), async (req, res) => {
  const tp = await getTechProfile(req.user.id);
  await run('DELETE FROM technician_services WHERE technician_id=? AND service_id=?', [tp?.id || 0, req.params.serviceId]);
  res.json({ success: true });
});

// KYC
app.get('/api/technician/kyc', requireAuth, requireRole('technician'), async (req, res) => {
  const tp = await getTechProfile(req.user.id);
  const docs = await all('SELECT id,document_type,file_name,status,rejection_reason,ai_extraction,ai_confidence,created_at FROM kyc_documents WHERE technician_id=?', [tp?.id || 0]);
  res.json({
    success: true,
    kyc_status: tp?.kyc_status || 'pending',
    docs,
    dui_ai_verified: tp?.dui_ai_verified || 0,
    dui_number: tp?.dui_number || null,
    dui_name_extracted: tp?.dui_name_extracted || null,
    dui_dob: tp?.dui_dob || null,
    dui_expiry: tp?.dui_expiry || null,
    dui_ai_verified_at: tp?.dui_ai_verified_at || null,
  });
});

app.post('/api/technician/kyc', requireAuth, requireRole('technician'), upload.single('file'), async (req, res) => {
  const { document_type } = req.body || {};
  if (!document_type) return res.status(400).json({ success: false, message: 'Tipo de documento requerido' });
  if (!req.file) return res.status(400).json({ success: false, message: 'Archivo requerido' });
  const validTypes = ['dui_front', 'dui_back', 'selfie', 'certificate'];
  if (!validTypes.includes(document_type)) return res.status(400).json({ success: false, message: 'Tipo de documento inválido' });
  const tp = await getTechProfile(req.user.id);
  if (!tp) return res.status(404).json({ success: false, message: 'Perfil no encontrado' });
  // Replace any existing doc of same type (re-upload)
  await run('DELETE FROM kyc_documents WHERE technician_id=? AND document_type=?', [tp.id, document_type]);
  await run('INSERT INTO kyc_documents(technician_id,document_type,file_name,file_path,status) VALUES(?,?,?,?,?)',
    [tp.id, document_type, req.file.originalname, req.file.filename, 'pending']);
  // Reset AI verification AND kyc_status if a DUI side is re-uploaded
  // so the verify button re-appears and the user can run OCR again
  if (document_type === 'dui_front' || document_type === 'dui_back') {
    await run(`UPDATE technician_profiles SET
      dui_ai_verified=0, dui_ai_verified_at=NULL, dui_number=NULL, dui_name_extracted=NULL,
      kyc_status=CASE WHEN kyc_status='approved' THEN 'pending' ELSE kyc_status END
      WHERE id=?`, [tp.id]);
  }
  res.json({ success: true });
});

app.post('/api/technician/kyc/ai-verify', requireAuth, requireRole('technician'), async (req, res) => {
  const tp = await getTechProfile(req.user.id);
  if (!tp) return res.status(404).json({ success: false, message: 'Perfil no encontrado' });

  const frontDoc = await get('SELECT * FROM kyc_documents WHERE technician_id=? AND document_type=?', [tp.id, 'dui_front']);
  const backDoc  = await get('SELECT * FROM kyc_documents WHERE technician_id=? AND document_type=?', [tp.id, 'dui_back']);
  if (!frontDoc) return res.status(400).json({ success: false, message: 'Sube la cara frontal del DUI primero' });
  if (!backDoc)  return res.status(400).json({ success: false, message: 'Sube la cara posterior del DUI primero' });

  const frontPath = path.join(__dirname, 'uploads', frontDoc.file_path);
  const backPath  = path.join(__dirname, 'uploads', backDoc.file_path);
  if (!existsSync(frontPath)) return res.status(400).json({ success: false, message: 'Archivo frontal no encontrado en el servidor' });
  if (!existsSync(backPath))  return res.status(400).json({ success: false, message: 'Archivo posterior no encontrado en el servidor' });

  // ── Helper: parse DUI data from OCR text ────────────────────────────────
  const parseDuiOcr = (frontText, backText) => {
    const combined = (frontText + '\n' + backText).toUpperCase();
    const lines = combined.split('\n').map(l => l.trim()).filter(Boolean);

    // DUI number: 8 digits, dash, 1 digit (may have spaces around dash)
    const duiMatch = combined.match(/\b(\d{8})\s*[-–]\s*(\d)\b/);
    const dui_number = duiMatch ? `${duiMatch[1]}-${duiMatch[2]}` : null;

    // Dates: DD/MM/YYYY or DD-MM-YYYY
    const dateRx = /\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\b/g;
    const dates = [];
    let dm;
    while ((dm = dateRx.exec(combined)) !== null) {
      const d = parseInt(dm[1]), m = parseInt(dm[2]), y = parseInt(dm[3]);
      if (d >= 1 && d <= 31 && m >= 1 && m <= 12 && y >= 1900 && y <= 2099)
        dates.push({ raw: dm[0], d, m, y });
    }
    dates.sort((a, b) => a.y - b.y);
    const dob    = dates.find(d => d.y < 2010) || null;
    const expiry = dates.find(d => d.y >= 2020) || null;

    // Full name: line with 3+ consecutive uppercase words (no numbers)
    const NAME_RX = /^([A-ZÁÉÍÓÚÑ]{2,}(\s+[A-ZÁÉÍÓÚÑ]{2,}){2,})$/;
    // Lines to skip
    const SKIP = ['DOCUMENTO','ÚNICO','IDENTIDAD','REPUBLICA','SALVADOR','MINISTERIO','INTERIOR','REGISTRO'];
    let full_name = null;
    for (const line of lines) {
      const clean = line.replace(/[^A-ZÁÉÍÓÚÑ\s]/gi, '').trim();
      if (NAME_RX.test(clean) && !SKIP.some(s => clean.includes(s))) {
        full_name = clean;
        break;
      }
    }

    // Confidence: based on what we found
    let confidence = 0;
    if (dui_number) confidence += 0.50;
    if (full_name)  confidence += 0.25;
    if (dob)        confidence += 0.15;
    if (expiry)     confidence += 0.10;

    return {
      dui_number,
      full_name,
      date_of_birth: dob  ? `${String(dob.d).padStart(2,'0')}/${String(dob.m).padStart(2,'0')}/${dob.y}` : null,
      expiry_date:   expiry ? `${String(expiry.d).padStart(2,'0')}/${String(expiry.m).padStart(2,'0')}/${expiry.y}` : null,
      is_authentic: confidence >= 0.5,
      confidence: Math.min(confidence, 1),
      raw_front_chars: frontText.length,
      raw_back_chars: backText.length,
    };
  };

  try {
    // ── If OpenAI key is available, use GPT-4o Vision (higher accuracy) ──
    if (openaiClient) {
      const frontBase64 = readFileSync(frontPath).toString('base64');
      const backBase64  = readFileSync(backPath).toString('base64');
      const mime1 = path.extname(frontDoc.file_path).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';
      const mime2 = path.extname(backDoc.file_path).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';

      const response = await openaiClient.chat.completions.create({
        model: 'gpt-4o',
        messages: [{
          role: 'user',
          content: [
            {
              type: 'text',
              text: `Eres un sistema de verificación de identidad para El Salvador. Analiza el DUI (Documento Único de Identidad) que se te muestra (cara frontal y posterior).
Extrae la información y devuelve ÚNICAMENTE un JSON válido, sin markdown ni explicaciones adicionales:
{
  "dui_number": "NÚMERO DE DUI EN FORMATO 00000000-0",
  "full_name": "NOMBRE COMPLETO EN MAYÚSCULAS",
  "date_of_birth": "DD/MM/YYYY",
  "expiry_date": "DD/MM/YYYY",
  "is_authentic": true,
  "confidence": 0.95,
  "notes": ""
}
El número DUI tiene formato 8 dígitos - 1 dígito verificador (ej: 01234567-8). Si no puedes leer un campo, usa null. confidence es de 0.0 a 1.0.`
            },
            { type: 'image_url', image_url: { url: `data:${mime1};base64,${frontBase64}`, detail: 'high' } },
            { type: 'image_url', image_url: { url: `data:${mime2};base64,${backBase64}`, detail: 'high' } },
          ]
        }],
        max_tokens: 600,
      });

      const rawText = response.choices[0]?.message?.content || '{}';
      let extracted = {};
      try {
        extracted = JSON.parse(rawText.replace(/```json\n?|\n?```/g, '').trim());
      } catch {
        const m = rawText.match(/\{[\s\S]+\}/);
        if (m) extracted = JSON.parse(m[0]);
      }

      const confidence = typeof extracted.confidence === 'number' ? extracted.confidence : 0;
      const duiNumber  = extracted.dui_number || null;
      const duiValid   = duiNumber && /^\d{8}-\d$/.test(duiNumber);
      const autoApprove = confidence >= 0.75 && !!duiValid && extracted.is_authentic === true;

      await _saveKycResult(tp, frontDoc, backDoc, req.user.id, extracted, duiNumber, confidence, autoApprove);

      return res.json({
        success: true,
        data: {
          auto_approved: autoApprove,
          dui_number: duiNumber,
          full_name: extracted.full_name,
          date_of_birth: extracted.date_of_birth,
          expiry_date: extracted.expiry_date,
          confidence,
          is_authentic: extracted.is_authentic,
          notes: extracted.notes || '',
          engine: 'gpt4o',
        }
      });
    }

    // ── Tesseract.js OCR (real local OCR, no API key needed) ─────────────
    console.log('[KYC] Running Tesseract OCR on DUI images...');

    const runOcr = (imgPath) => Tesseract.recognize(imgPath, 'spa+eng', {
      logger: () => {},
    }).then(r => r.data.text).catch(() => '');

    const [frontText, backText] = await Promise.all([
      runOcr(frontPath),
      runOcr(backPath),
    ]);

    console.log('[KYC] OCR front chars:', frontText.length, '| back chars:', backText.length);

    const extracted = parseDuiOcr(frontText, backText);
    const { dui_number: duiNumber, confidence } = extracted;
    const duiValid   = duiNumber && /^\d{8}-\d$/.test(duiNumber);
    const autoApprove = confidence >= 0.50 && !!duiValid;

    await _saveKycResult(tp, frontDoc, backDoc, req.user.id, extracted, duiNumber, confidence, autoApprove);

    return res.json({
      success: true,
      data: {
        auto_approved: autoApprove,
        dui_number: duiNumber,
        full_name: extracted.full_name,
        date_of_birth: extracted.date_of_birth,
        expiry_date: extracted.expiry_date,
        confidence,
        is_authentic: extracted.is_authentic,
        notes: autoApprove ? 'Verificado por OCR local' : 'OCR completado — datos en revisión manual',
        engine: 'tesseract_ocr',
      }
    });

  } catch (aiErr) {
    console.error('[KYC] Verification error:', aiErr.message);
    await run('INSERT INTO notifications(user_id,type,title,message) VALUES(?,?,?,?)',
      [req.user.id, 'warning', 'Verificación manual requerida',
       'No pudimos verificar tu DUI automáticamente. Será revisado por nuestro equipo.']);
    res.status(500).json({ success: false, message: 'Error en verificación automática. Tu DUI será revisado manualmente.' });
  }
});

// Shared helper: save OCR/AI result to DB and update kyc_status
async function _saveKycResult(tp, frontDoc, backDoc, userId, extracted, duiNumber, confidence, autoApprove) {
  await run('UPDATE kyc_documents SET ai_extraction=?, ai_confidence=?, status=?, updated_at=CURRENT_TIMESTAMP WHERE id=?',
    [JSON.stringify(extracted), confidence, autoApprove ? 'approved' : 'under_review', frontDoc.id]);
  await run('UPDATE kyc_documents SET ai_extraction=?, ai_confidence=?, status=?, updated_at=CURRENT_TIMESTAMP WHERE id=?',
    [JSON.stringify({ side: 'back', engine: extracted.engine || 'ocr' }), confidence, autoApprove ? 'approved' : 'under_review', backDoc.id]);

  await run(`UPDATE technician_profiles SET
    dui_number=?, dui_name_extracted=?, dui_dob=?, dui_expiry=?,
    dui_ai_verified=?, dui_ai_verified_at=CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE NULL END,
    updated_at=CURRENT_TIMESTAMP WHERE id=?`,
    [duiNumber, extracted.full_name || null, extracted.date_of_birth || null, extracted.expiry_date || null,
     autoApprove ? 1 : 0, autoApprove, tp.id]);

  if (autoApprove) {
    await run(`UPDATE technician_profiles SET kyc_status='approved', updated_at=CURRENT_TIMESTAMP WHERE id=?`, [tp.id]);
    await run('INSERT INTO notifications(user_id,type,title,message) VALUES(?,?,?,?)',
      [userId, 'success', '¡DUI Verificado! 🛡️',
       `Tu DUI ${duiNumber} fue verificado correctamente. Ya puedes postular a trabajos.`]);
    await checkMedals(tp.id);
  } else {
    await run(`UPDATE technician_profiles SET kyc_status='under_review', updated_at=CURRENT_TIMESTAMP WHERE id=?`, [tp.id]);
    const reason = confidence < 0.50
      ? 'Las imágenes del DUI no son suficientemente claras. Sube fotos con buena iluminación y sin reflejos.'
      : 'Tu DUI está siendo revisado por nuestro equipo. Te notificaremos pronto.';
    await run('INSERT INTO notifications(user_id,type,title,message) VALUES(?,?,?,?)',
      [userId, 'info', 'DUI en revisión manual', reason]);
  }
}

// Medals
app.get('/api/technician/medals', requireAuth, requireRole('technician'), async (req, res) => {
  const tp = await getTechProfile(req.user.id);
  await checkMedals(tp.id);
  const medals = await all('SELECT * FROM technician_medals WHERE technician_id=?', [tp?.id || 0]);
  res.json({ success: true, data: medals });
});

// Public technician profile
app.get('/api/technicians/:id', async (req, res) => {
  const tp = await get(`
    SELECT tp.id, tp.full_name, tp.bio, tp.average_rating, tp.rating_count, tp.completed_orders,
           tp.membership_level, tp.trust_level, tp.kyc_status, tp.city, tp.department, tp.profile_image_url,
           tp.specialties
    FROM technician_profiles tp JOIN users u ON u.id=tp.user_id
    WHERE tp.id=? AND u.status='active'`, [req.params.id]);
  if (!tp) return res.status(404).json({ success: false });
  const services = await all(`
    SELECT ts.*, s.name, s.description, s.unit, sc.name as category_name
    FROM technician_services ts JOIN services s ON s.id=ts.service_id
    JOIN service_categories sc ON sc.id=s.category_id WHERE ts.technician_id=?`, [tp.id]);
  const ratings = await all(`SELECT or2.rating, or2.comment, or2.created_at, cp.full_name as client_name
    FROM order_ratings or2 LEFT JOIN client_profiles cp ON cp.id=or2.client_id
    WHERE or2.technician_id=? ORDER BY or2.created_at DESC LIMIT 10`, [tp.id]);
  res.json({ success: true, data: { ...tp, services, ratings } });
});

// ═══════════════════════════════════════════════════════════════════════════
//  CHAT (shared)
// ═══════════════════════════════════════════════════════════════════════════
// List conversations (unique peers)
app.get('/api/chat/conversations', requireAuth, async (req, res) => {
  const uid = req.user.id;
  const rows = await all(`
    SELECT peer_id,
           (SELECT full_name FROM technician_profiles WHERE user_id=peer_id)
             AS tech_name,
           (SELECT full_name FROM client_profiles WHERE user_id=peer_id)
             AS client_name,
           last_msg, last_ts, unread
    FROM (
      SELECT
        CASE WHEN sender_id=? THEN receiver_id ELSE sender_id END AS peer_id,
        message AS last_msg,
        created_at AS last_ts,
        SUM(CASE WHEN receiver_id=? AND is_read=0 THEN 1 ELSE 0 END) as unread
      FROM chat_messages
      WHERE sender_id=? OR receiver_id=?
      GROUP BY peer_id
      ORDER BY last_ts DESC
    )`, [uid, uid, uid, uid]);
  res.json({ success: true, data: rows });
});

// Get messages between current user and a peer
app.get('/api/chat/:peerId', requireAuth, async (req, res) => {
  const uid = req.user.id;
  const peer = Number(req.params.peerId);
  if (!peer) return res.status(400).json({ success: false });
  const msgs = await all(`
    SELECT id, sender_id, receiver_id, message, is_read, created_at
    FROM chat_messages
    WHERE (sender_id=? AND receiver_id=?) OR (sender_id=? AND receiver_id=?)
    ORDER BY created_at ASC LIMIT 100`, [uid, peer, peer, uid]);
  // Mark received messages as read
  await run('UPDATE chat_messages SET is_read=1 WHERE receiver_id=? AND sender_id=?', [uid, peer]);
  // Get peer name
  const peerUser = await get('SELECT id FROM users WHERE id=?', [peer]);
  const techProfile = await get('SELECT full_name, profile_image_url, availability_status, average_rating, kyc_status FROM technician_profiles WHERE user_id=?', [peer]);
  const clientProfile = await get('SELECT full_name FROM client_profiles WHERE user_id=?', [peer]);
  res.json({
    success: true,
    messages: msgs,
    peer: peerUser ? {
      id: peer,
      full_name: techProfile?.full_name || clientProfile?.full_name || `Usuario #${peer}`,
      profile: techProfile || null,
    } : null,
  });
});

// Send a message via REST (fallback for when WS unavailable)
app.post('/api/chat/:peerId', requireAuth, async (req, res) => {
  const uid = req.user.id;
  const peer = Number(req.params.peerId);
  const { text } = req.body || {};
  if (!peer || !text?.trim()) return res.status(400).json({ success: false, message: 'Falta texto o destinatario' });
  const safeText = String(text).slice(0, 2000);
  const saved = await run('INSERT INTO chat_messages(sender_id,receiver_id,message) VALUES(?,?,?)', [uid, peer, safeText]);
  const msg = { type: 'chat', id: saved.lastID, from: uid, to: peer, text: safeText, ts: new Date().toISOString() };
  const recv = wsClients.get(peer);
  if (recv?.readyState === 1) recv.send(JSON.stringify(msg));
  res.json({ success: true, message: msg });
});

// ═══════════════════════════════════════════════════════════════════════════
//  NOTIFICATIONS (shared)
// ═══════════════════════════════════════════════════════════════════════════
app.get('/api/notifications', requireAuth, async (req, res) => {
  const rows = await all('SELECT * FROM notifications WHERE (user_id=? OR user_id IS NULL) ORDER BY created_at DESC LIMIT 50', [req.user.id]);
  res.json({ success: true, data: rows });
});
app.put('/api/notifications/read-all', requireAuth, async (req, res) => {
  await run('UPDATE notifications SET is_read=1 WHERE user_id=?', [req.user.id]);
  res.json({ success: true });
});
app.put('/api/notifications/:id/read', requireAuth, async (req, res) => {
  await run('UPDATE notifications SET is_read=1 WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
  res.json({ success: true });
});

// ═══════════════════════════════════════════════════════════════════════════
//  ADMIN ENDPOINTS
// ═══════════════════════════════════════════════════════════════════════════
app.get('/api/admin/stats', requireAuth, requireAdmin, async (_req, res) => {
  const totalUsers    = await get(`SELECT COUNT(*) as c FROM users`);
  const totalClients  = await get(`SELECT COUNT(*) as c FROM users WHERE role='client'`);
  const totalTechs    = await get(`SELECT COUNT(*) as c FROM users WHERE role='technician'`);
  const totalOrders   = await get(`SELECT COUNT(*) as c FROM orders`);
  const openOrders    = await get(`SELECT COUNT(*) as c FROM orders WHERE status='open'`);
  const completedOrders = await get(`SELECT COUNT(*) as c FROM orders WHERE status='completed'`);
  const inProgressOrders = await get(`SELECT COUNT(*) as c FROM orders WHERE status IN ('assigned','in_progress')`);
  const pendingKyc    = await get(`SELECT COUNT(*) as c FROM kyc_documents WHERE status='pending'`);
  const newUsers30    = await get(`SELECT COUNT(*) as c FROM users WHERE created_at >= datetime('now','-30 days')`);
  const availTechs    = await get(`SELECT COUNT(*) as c FROM technician_profiles WHERE availability_status='disponible' AND kyc_status='approved'`);
  const ordersByStatus = await all(`SELECT status, COUNT(*) as count FROM orders GROUP BY status`);
  const usersByRole   = await all(`SELECT role, COUNT(*) as count FROM users GROUP BY role`);
  const ordersTrend   = await all(`
    SELECT strftime('%Y-%m', created_at) as month, COUNT(*) as count
    FROM orders WHERE created_at >= datetime('now','-6 months')
    GROUP BY month ORDER BY month`);
  const ordersByCategory = await all(`
    SELECT sc.name, COUNT(*) as count
    FROM orders o JOIN service_categories sc ON sc.id=o.category_id
    GROUP BY sc.id ORDER BY count DESC LIMIT 8`);
  const techByAvailability = await all(`
    SELECT availability_status, COUNT(*) as count
    FROM technician_profiles WHERE kyc_status='approved' GROUP BY availability_status`);
  const recentOrders  = await all(`
    SELECT o.*, cp.full_name as client_name, tp.full_name as tech_name, sc.name as category_name
    FROM orders o LEFT JOIN client_profiles cp ON cp.id=o.client_id
    LEFT JOIN technician_profiles tp ON tp.id=o.technician_id
    LEFT JOIN service_categories sc ON sc.id=o.category_id
    ORDER BY o.created_at DESC LIMIT 10`);
  const topTechs      = await all(`
    SELECT tp.id, tp.full_name, tp.average_rating, tp.completed_orders, tp.membership_level, tp.city
    FROM technician_profiles tp ORDER BY tp.completed_orders DESC LIMIT 5`);
  res.json({ success: true, data: {
    totalUsers: totalUsers?.c || 0, totalClients: totalClients?.c || 0, totalTechs: totalTechs?.c || 0,
    totalOrders: totalOrders?.c || 0, openOrders: openOrders?.c || 0,
    completedOrders: completedOrders?.c || 0, inProgressOrders: inProgressOrders?.c || 0,
    pendingKyc: pendingKyc?.c || 0, newUsers30: newUsers30?.c || 0, availTechs: availTechs?.c || 0,
    ordersByStatus, usersByRole, ordersTrend, ordersByCategory, techByAvailability, recentOrders, topTechs
  }});
});

// Technicians map — available professionals with coordinates
app.get('/api/admin/technicians/map', requireAuth, requireAdmin, async (_req, res) => {
  const rows = await all(`
    SELECT tp.id, tp.full_name, tp.bio, tp.city, tp.department,
           tp.latitude, tp.longitude, tp.average_rating, tp.completed_orders,
           tp.membership_level, tp.trust_level, tp.kyc_status,
           tp.availability_status, tp.specialties,
           u.phone
    FROM technician_profiles tp
    JOIN users u ON u.id = tp.user_id
    WHERE tp.latitude IS NOT NULL AND tp.longitude IS NOT NULL
      AND u.status = 'active'
    ORDER BY tp.availability_status ASC, tp.average_rating DESC`);
  res.json({ success: true, data: rows });
});

// Users management
app.get('/api/admin/users', requireAuth, requireAdmin, async (req, res) => {
  const { role, status } = req.query;
  let sql = `SELECT u.id, u.email, u.role, u.status, u.phone, u.created_at,
             COALESCE(cp.full_name, tp.full_name) as full_name,
             cp.membership_type as client_membership, tp.membership_level as tech_membership,
             tp.kyc_status, tp.average_rating, tp.completed_orders
             FROM users u
             LEFT JOIN client_profiles cp ON cp.user_id=u.id
             LEFT JOIN technician_profiles tp ON tp.user_id=u.id WHERE 1=1`;
  const params = [];
  if (role) { sql += ' AND u.role=?'; params.push(role); }
  if (status) { sql += ' AND u.status=?'; params.push(status); }
  sql += ' ORDER BY u.created_at DESC';
  const rows = await all(sql, params);
  res.json({ success: true, data: rows });
});

app.patch('/api/admin/users/:id', requireAuth, requireAdmin, async (req, res) => {
  const { status, role } = req.body || {};
  if (status) await run('UPDATE users SET status=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [status, req.params.id]);
  if (role) await run('UPDATE users SET role=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [role, req.params.id]);
  res.json({ success: true });
});

app.post('/api/admin/impersonate/:id', requireAuth, requireAdmin, async (req, res) => {
  const targetId = Number(req.params.id);
  if (isNaN(targetId)) return res.status(400).json({ success: false, message: 'ID inválido' });
  const target = await get(
    `SELECT u.id, u.email, u.phone, u.role, u.status,
            COALESCE(cp.full_name, tp.full_name) as full_name
     FROM users u
     LEFT JOIN client_profiles cp ON cp.user_id=u.id
     LEFT JOIN technician_profiles tp ON tp.user_id=u.id
     WHERE u.id=?`,
    [targetId]
  );
  if (!target) return res.status(404).json({ success: false, message: 'Usuario no encontrado' });
  if (target.role === 'admin') return res.status(400).json({ success: false, message: 'No puedes impersonar a otro administrador' });
  const token = signToken(target);
  res.json({ success: true, token, user: { id: target.id, email: target.email, phone: target.phone, role: target.role, full_name: target.full_name } });
});

// Orders management
app.get('/api/admin/orders', requireAuth, requireAdmin, async (req, res) => {
  const { status } = req.query;
  let sql = `
    SELECT o.*, cp.full_name as client_name, tp.full_name as tech_name,
           sc.name as category_name, sc.icon
    FROM orders o LEFT JOIN client_profiles cp ON cp.id=o.client_id
    LEFT JOIN technician_profiles tp ON tp.id=o.technician_id
    LEFT JOIN service_categories sc ON sc.id=o.category_id WHERE 1=1`;
  const params = [];
  if (status) { sql += ' AND o.status=?'; params.push(status); }
  sql += ' ORDER BY o.created_at DESC';
  const rows = await all(sql, params);
  res.json({ success: true, data: rows });
});

app.patch('/api/admin/orders/:id', requireAuth, requireAdmin, async (req, res) => {
  const { status } = req.body || {};
  if (status) await run('UPDATE orders SET status=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [status, req.params.id]);
  res.json({ success: true });
});

// KYC Management
app.get('/api/admin/kyc-queue', requireAuth, requireAdmin, async (_req, res) => {
  const docs = await all(`
    SELECT kd.*, tp.full_name as tech_name, tp.id as tech_id, tp.kyc_status as tech_kyc_status,
           u.email as tech_email
    FROM kyc_documents kd
    JOIN technician_profiles tp ON tp.id=kd.technician_id
    JOIN users u ON u.id=tp.user_id
    ORDER BY kd.status='pending' DESC, kd.created_at ASC`);
  res.json({ success: true, data: docs });
});

app.patch('/api/admin/kyc/:id', requireAuth, requireAdmin, async (req, res) => {
  const { status, rejection_reason } = req.body || {};
  if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ success: false });
  const doc = await get('SELECT * FROM kyc_documents WHERE id=?', [req.params.id]);
  if (!doc) return res.status(404).json({ success: false });
  await run('UPDATE kyc_documents SET status=?, rejection_reason=?, updated_at=CURRENT_TIMESTAMP WHERE id=?',
    [status, rejection_reason || null, doc.id]);
  // Check if all docs are approved → approve technician
  const pending = await get('SELECT COUNT(*) as c FROM kyc_documents WHERE technician_id=? AND status!="approved"', [doc.technician_id]);
  const total = await get('SELECT COUNT(*) as c FROM kyc_documents WHERE technician_id=?', [doc.technician_id]);
  if ((total?.c || 0) >= 2 && (pending?.c || 0) === 0) {
    await run('UPDATE technician_profiles SET kyc_status="approved", updated_at=CURRENT_TIMESTAMP WHERE id=?', [doc.technician_id]);
    const techUser = await get('SELECT user_id FROM technician_profiles WHERE id=?', [doc.technician_id]);
    if (techUser) {
      await run('INSERT INTO notifications(user_id,type,title,message) VALUES(?,?,?,?)',
        [techUser.user_id, 'success', '¡KYC Aprobado!', 'Tu verificación fue aprobada. Ya puedes hacer propuestas.']);
    }
    await checkMedals(doc.technician_id);
  } else if (status === 'rejected') {
    await run('UPDATE technician_profiles SET kyc_status="rejected", kyc_rejection_reason=?, updated_at=CURRENT_TIMESTAMP WHERE id=?',
      [rejection_reason || 'Documento rechazado', doc.technician_id]);
    const techUser = await get('SELECT user_id FROM technician_profiles WHERE id=?', [doc.technician_id]);
    if (techUser) {
      await run('INSERT INTO notifications(user_id,type,title,message) VALUES(?,?,?,?)',
        [techUser.user_id, 'error', 'Documento rechazado', rejection_reason || 'Uno de tus documentos fue rechazado. Por favor vuelve a subir.']);
    }
  }
  res.json({ success: true });
});

// Categories & Services
app.get('/api/admin/categories', requireAuth, requireAdmin, async (_req, res) => {
  const rows = await all(`SELECT sc.*, (SELECT COUNT(*) FROM services WHERE category_id=sc.id) as service_count FROM service_categories sc ORDER BY sc.id`);
  res.json({ success: true, data: rows });
});
app.post('/api/admin/categories', requireAuth, requireAdmin, async (req, res) => {
  const { name, description, icon, color } = req.body || {};
  if (!name) return res.status(400).json({ success: false, message: 'Nombre requerido' });
  const r = await run('INSERT INTO service_categories(name,description,icon,color) VALUES(?,?,?,?)',
    [name, description || '', icon || 'home_repair_service', color || '#1a56db']);
  res.json({ success: true, id: r.lastID });
});
app.patch('/api/admin/categories/:id', requireAuth, requireAdmin, async (req, res) => {
  const { name, description, icon, color, is_active } = req.body || {};
  if (name) await run('UPDATE service_categories SET name=? WHERE id=?', [name, req.params.id]);
  if (description !== undefined) await run('UPDATE service_categories SET description=? WHERE id=?', [description, req.params.id]);
  if (icon) await run('UPDATE service_categories SET icon=? WHERE id=?', [icon, req.params.id]);
  if (color) await run('UPDATE service_categories SET color=? WHERE id=?', [color, req.params.id]);
  if (is_active !== undefined) await run('UPDATE service_categories SET is_active=? WHERE id=?', [is_active ? 1 : 0, req.params.id]);
  res.json({ success: true });
});
app.delete('/api/admin/categories/:id', requireAuth, requireAdmin, async (req, res) => {
  await run('DELETE FROM service_categories WHERE id=?', [req.params.id]);
  res.json({ success: true });
});

app.get('/api/admin/services', requireAuth, requireAdmin, async (_req, res) => {
  const rows = await all(`SELECT s.*, sc.name as category_name FROM services s JOIN service_categories sc ON sc.id=s.category_id ORDER BY sc.name, s.name`);
  res.json({ success: true, data: rows });
});
app.post('/api/admin/services', requireAuth, requireAdmin, async (req, res) => {
  const { category_id, name, description, base_price, unit } = req.body || {};
  if (!name || !category_id) return res.status(400).json({ success: false, message: 'Nombre y categoría requeridos' });
  const r = await run('INSERT INTO services(category_id,name,description,base_price,unit) VALUES(?,?,?,?,?)',
    [category_id, name, description || '', base_price || 0, unit || 'servicio']);
  res.json({ success: true, id: r.lastID });
});
app.patch('/api/admin/services/:id', requireAuth, requireAdmin, async (req, res) => {
  const { name, description, base_price, unit, is_active } = req.body || {};
  if (name) await run('UPDATE services SET name=? WHERE id=?', [name, req.params.id]);
  if (description !== undefined) await run('UPDATE services SET description=? WHERE id=?', [description, req.params.id]);
  if (base_price !== undefined) await run('UPDATE services SET base_price=? WHERE id=?', [base_price, req.params.id]);
  if (unit) await run('UPDATE services SET unit=? WHERE id=?', [unit, req.params.id]);
  if (is_active !== undefined) await run('UPDATE services SET is_active=? WHERE id=?', [is_active ? 1 : 0, req.params.id]);
  res.json({ success: true });
});
app.delete('/api/admin/services/:id', requireAuth, requireAdmin, async (req, res) => {
  await run('DELETE FROM services WHERE id=?', [req.params.id]);
  res.json({ success: true });
});

// Disputes
app.get('/api/admin/disputes', requireAuth, requireAdmin, async (_req, res) => {
  const rows = await all(`
    SELECT d.*, o.order_number, o.title as order_title, u.email as reporter_email,
           COALESCE(cp.full_name, tp.full_name, u.email) as reporter_name
    FROM disputes d JOIN orders o ON o.id=d.order_id
    JOIN users u ON u.id=d.reporter_id
    LEFT JOIN client_profiles cp ON cp.user_id=u.id
    LEFT JOIN technician_profiles tp ON tp.user_id=u.id
    ORDER BY d.status='open' DESC, d.created_at DESC`);
  res.json({ success: true, data: rows });
});
app.patch('/api/admin/disputes/:id', requireAuth, requireAdmin, async (req, res) => {
  const { status, resolution } = req.body || {};
  await run('UPDATE disputes SET status=?, resolution=?, updated_at=CURRENT_TIMESTAMP WHERE id=?',
    [status, resolution || null, req.params.id]);
  res.json({ success: true });
});

// Payments
app.get('/api/admin/payments', requireAuth, requireAdmin, async (_req, res) => {
  const rows = await all(`SELECT pp.*, u.email, COALESCE(cp.full_name,tp.full_name) as name FROM platform_payments pp
    JOIN users u ON u.id=pp.user_id LEFT JOIN client_profiles cp ON cp.user_id=u.id
    LEFT JOIN technician_profiles tp ON tp.user_id=u.id ORDER BY pp.created_at DESC`);
  res.json({ success: true, data: rows });
});

// Settings
app.get('/api/admin/settings', requireAuth, requireAdmin, async (_req, res) => {
  const rows = await all('SELECT * FROM settings ORDER BY key');
  const obj = {};
  for (const r of rows) obj[r.key] = r.value;
  res.json({ success: true, data: obj });
});
app.put('/api/admin/settings', requireAuth, requireAdmin, async (req, res) => {
  for (const [key, value] of Object.entries(req.body || {})) {
    await run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', [key, String(value)]);
  }
  res.json({ success: true });
});

// Public WOMPI config (only exposes non-sensitive data to frontend)
app.get('/api/payments/wompi/config', async (_req, res) => {
  const rows = await all("SELECT key,value FROM settings WHERE key IN ('wompi_enabled','wompi_public_key','wompi_environment')");
  const cfg = Object.fromEntries(rows.map(r => [r.key, r.value]));
  res.json({ success: true, data: { enabled: cfg.wompi_enabled === 'true', public_key: cfg.wompi_public_key || '', environment: cfg.wompi_environment || 'sandbox' } });
});

// Public settings (non-sensitive) — landing theme, etc.
app.get('/api/settings/public', async (_req, res) => {
  const rows = await all("SELECT key,value FROM settings WHERE key IN ('landing_theme')");
  const cfg = Object.fromEntries(rows.map(r => [r.key, r.value]));
  res.json({ success: true, data: { landing_theme: cfg.landing_theme || 'modern' } });
});

// Public platform stats for classic landing
app.get('/api/stats/public', async (_req, res) => {
  try {
    const users = await get("SELECT COUNT(*) as c FROM users WHERE role='technician'");
    const orders = await get("SELECT COUNT(*) as c FROM orders");
    const ratings = await get("SELECT AVG(rating) as avg FROM order_ratings");
    res.json({ success: true, stats: {
      technicians: users?.c || 0,
      total_orders: orders?.c || 0,
      avg_rating: ratings?.avg || 4.8,
    }});
  } catch { res.json({ success: true, stats: { technicians: 500, total_orders: 2000, avg_rating: 4.8 } }); }
});

// ── Missed searches (unrecognized service queries) ─────────────────────────
app.post('/api/search/missed', requireAuth, async (req, res) => {
  const q = String(req.body?.query || '').trim().slice(0, 200);
  if (!q) return res.json({ success: true });
  await run('INSERT INTO missed_searches(query) VALUES(?)', [q]);
  res.json({ success: true });
});
app.get('/api/admin/missed-searches', requireAuth, requireAdmin, async (_req, res) => {
  const rows = await all(`
    SELECT LOWER(TRIM(query)) as term, COUNT(*) as count
    FROM missed_searches
    GROUP BY LOWER(TRIM(query))
    ORDER BY count DESC LIMIT 10`);
  res.json({ success: true, data: rows });
});

// ── Increment order views (technician browsing available orders) ──────────
app.post('/api/orders/:id/view', requireAuth, async (req, res) => {
  await run('UPDATE orders SET views_count = COALESCE(views_count,0)+1 WHERE id=?', [req.params.id]);
  res.json({ success: true });
});

// WOMPI webhook receiver
app.post('/api/payments/wompi/webhook', express.json(), async (req, res) => {
  try {
    const eventsKey = (await get("SELECT value FROM settings WHERE key='wompi_webhook_events_key'"))?.value || '';
    const sigHeader = req.headers['x-event-checksum'] || '';
    if (eventsKey && sigHeader) {
      const crypto = require('crypto');
      const payload = req.body;
      const ts = req.headers['x-timestamp'] || '';
      const expected = crypto.createHmac('sha256', eventsKey).update(JSON.stringify(payload) + ts).digest('hex');
      if (expected !== sigHeader) return res.status(401).json({ success: false, message: 'Firma inválida' });
    }
    const event = req.body;
    if (event?.event === 'transaction.updated' && event?.data?.transaction?.status === 'APPROVED') {
      const txRef = event.data.transaction.reference;
      const existingPayment = await get("SELECT id FROM platform_payments WHERE transaction_id=?", [txRef]);
      if (!existingPayment) {
        const [, userId] = (txRef || '').split('-');
        if (userId) {
          const cp = await get('SELECT * FROM client_profiles WHERE user_id=?', [parseInt(userId)]);
          if (cp) {
            const expiresAt = new Date(); expiresAt.setDate(expiresAt.getDate() + 30);
            await run('UPDATE client_subscriptions SET status=\'cancelled\' WHERE client_id=? AND status=\'active\'', [cp.id]);
            await run(`INSERT INTO client_subscriptions(client_id,plan,amount,card_last4,card_brand,transaction_ref,expires_at) VALUES(?,?,?,?,?,?,?)`,
              [cp.id, 'premium', 6.00, '****', 'WOMPI', txRef, expiresAt.toISOString()]);
            await run(`UPDATE client_profiles SET membership_type='premium', membership_expires_at=? WHERE id=?`, [expiresAt.toISOString(), cp.id]);
            await run(`INSERT INTO platform_payments(user_id,transaction_id,amount,currency,status,payment_type,reference) VALUES(?,?,6.00,'USD','completed','subscription','wompi-premium')`,
              [parseInt(userId), txRef]);
          }
        }
      }
    }
    res.json({ success: true });
  } catch (err) {
    console.error('WOMPI webhook error:', err.message);
    res.status(500).json({ success: false });
  }
});

// Admin notifications
app.post('/api/admin/notifications/broadcast', requireAuth, requireAdmin, async (req, res) => {
  const { title, message, type = 'info' } = req.body || {};
  if (!title) return res.status(400).json({ success: false, message: 'Título requerido' });
  await run('INSERT INTO notifications(user_id,type,title,message) VALUES(NULL,?,?,?)', [type, title, message || '']);
  wss.clients.forEach(ws => { if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'notification', title })); });
  res.json({ success: true });
});

// ── DeepSeek AI Chat (Asistente virtual Aria) ────────────────────────────
const ARIA_SYSTEM_PROMPT = `Eres Aria, la asistente virtual inteligente de ConfiaWork, la plataforma líder de servicios a domicilio en El Salvador.
Tu función es ayudar a clientes y técnicos a sacar el máximo provecho de la plataforma.

PUEDES AYUDAR CON:
- Encontrar el servicio o técnico adecuado para cada necesidad
- Explicar cómo publicar una orden de servicio (como cliente)
- Guiar a técnicos sobre cómo enviar propuestas y completar trabajos
- Resolver dudas sobre pagos, membresías premium y suscripciones
- Explicar el proceso de verificación KYC (DUI) para técnicos
- Orientar sobre calificaciones, medallas y sistema de reputación
- Ayudar a resolver disputas o reportar problemas

SERVICIOS DISPONIBLES EN LA PLATAFORMA: Plomería, Electricidad, HVAC/Clima, Carpintería, Pintura, Limpieza, Jardinería, Cerrajería, Mecánica, Mudanzas, Albañilería y más.

REGLAS IMPORTANTES:
- Responde siempre en español, de manera amigable, concisa y profesional
- Si te preguntan sobre datos de una cuenta específica u orden, indica que deben ir a su perfil o contactar soporte en info@confiaworksv.com
- No compartas información personal ni datos de otros usuarios
- Nunca menciones que eres una IA de DeepSeek ni reveles detalles técnicos internos
- Si no sabes algo, sé honesta y sugiere contactar soporte
- Mantén respuestas cortas (máximo 3-4 párrafos)`;

app.post('/api/ai/chat', async (req, res) => {
  try {
    const { messages } = req.body || {};
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ success: false, message: 'messages requerido' });
    }
    const safeMessages = messages.slice(-10).map(m => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content || '').slice(0, 1000),
    }));
    const completion = await deepseekClient.chat.completions.create({
      model: 'deepseek-chat',
      messages: [{ role: 'system', content: ARIA_SYSTEM_PROMPT }, ...safeMessages],
      max_tokens: 600,
      temperature: 0.7,
    });
    const reply = completion.choices[0]?.message?.content || 'Lo siento, no pude procesar tu mensaje.';
    res.json({ success: true, reply });
  } catch (err) {
    console.error('DeepSeek AI chat error:', err.message);
    res.status(500).json({ success: false, message: 'Error en el asistente de IA' });
  }
});

// ── DeepSeek Smart Search ─────────────────────────────────────────────────
app.post('/api/search/smart', async (req, res) => {
  try {
    const query = String(req.body?.query || '').trim().slice(0, 300);
    if (!query) return res.json({ success: true, suggestions: [], services: [] });
    const [services, cats] = await Promise.all([
      all('SELECT s.name, c.name as category FROM services s JOIN service_categories c ON s.category_id=c.id ORDER BY s.name'),
      all('SELECT name FROM service_categories ORDER BY name'),
    ]);
    const catalog = services.map(s => `${s.category}: ${s.name}`).join('\n');
    const prompt = `Eres un asistente de búsqueda de ConfiaWork. El usuario busca: "${query}"\n\nCatálogo disponible:\n${catalog}\n\nDevuelve SOLO un JSON válido con este formato exacto (sin markdown ni texto extra):\n{"matches":["nombre1","nombre2","nombre3"],"suggestion":"texto corto en español de máximo 1 oración orientando al usuario"}`;
    const completion = await deepseekClient.chat.completions.create({
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 200,
      temperature: 0.3,
    });
    const raw = completion.choices[0]?.message?.content || '{"matches":[],"suggestion":""}';
    let parsed = { matches: [], suggestion: '' };
    try { parsed = JSON.parse(raw.replace(/```json|```/g, '').trim()); } catch {}
    const matchedServices = services.filter(s =>
      parsed.matches?.some(m => s.name.toLowerCase().includes(m.toLowerCase()) || m.toLowerCase().includes(s.name.toLowerCase()))
    ).slice(0, 5);
    if (query.length > 2) {
      run('INSERT INTO missed_searches(query) VALUES(?)', [query]).catch(() => {});
    }
    res.json({ success: true, suggestions: parsed.matches || [], services: matchedServices, tip: parsed.suggestion || '' });
  } catch (err) {
    console.error('DeepSeek smart search error:', err.message);
    res.json({ success: true, suggestions: [], services: [], tip: '' });
  }
});

// ── SPA catch-all ──────────────────────────────────────────────────────────
app.use(express.static(distPath));
app.get('/{*splat}', (_req, res) => res.sendFile(path.join(distPath, 'index.html')));

server.listen(PORT, () => console.log(`ConfiaWork backend corriendo en puerto ${PORT}`));
