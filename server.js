const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { connectMongo, User, Question, ChartRange, Attempt } = require('./db/mongo');

if (typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile();
  } catch {
    // Ignore missing .env file
  }
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || 'Sys@2604';
const AUTH_SECRET = process.env.AUTH_SECRET || 'sarkari-mock-secret-change-me';
const MAX_SETS = 15;
const ADMIN_COOKIE = 'sarkari_admin_session';

app.use(cors());
app.use(express.json({ limit: '2mb' }));

function signAdminSession() {
  const payload = Buffer.from(JSON.stringify({
    role: 'admin',
    exp: Date.now() + 12 * 60 * 60 * 1000 // 12 hours
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function parseCookies(req) {
  const header = req.header('cookie') || '';
  return Object.fromEntries(
    header.split(';').map(part => {
      const idx = part.indexOf('=');
      if (idx === -1) return null;
      return [part.slice(0, idx).trim(), decodeURIComponent(part.slice(idx + 1).trim())];
    }).filter(Boolean)
  );
}

function hasValidAdminCookie(req) {
  const token = parseCookies(req)[ADMIN_COOKIE] || '';
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return false;
  const expected = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return false;
  }
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return data.role === 'admin' && Number(data.exp) > Date.now();
  } catch {
    return false;
  }
}

function requireAdmin(req, res, next) {
  const key = req.header('x-admin-key');
  if (hasValidAdminCookie(req) || (key && key === ADMIN_KEY)) {
    return next();
  }
  return res.status(401).json({ error: 'Unauthorized: Admin login required' });
}

// Admin session login / logout / check
app.post('/api/admin/login', (req, res) => {
  const pin = String(req.body?.pin || req.body?.adminKey || '');
  if (!pin || pin !== ADMIN_KEY) {
    return res.status(401).json({ error: 'Invalid Admin PIN' });
  }
  const isHttps = req.secure || req.header('x-forwarded-proto') === 'https';
  res.cookie(ADMIN_COOKIE, signAdminSession(), {
    httpOnly: true,
    sameSite: 'strict',
    secure: isHttps,
    path: '/',
    maxAge: 12 * 60 * 60 * 1000
  });
  res.json({ ok: true });
});

app.post('/api/admin/logout', (req, res) => {
  res.clearCookie(ADMIN_COOKIE, { path: '/' });
  res.json({ ok: true });
});

app.get('/api/admin/session', (req, res) => {
  res.json({ authenticated: hasValidAdminCookie(req) });
});

// Block direct /admin.html access unless authenticated
app.get('/admin.html', (req, res) => {
  if (!hasValidAdminCookie(req)) {
    return res.status(403).send(`
      <!doctype html>
      <html lang="en">
      <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>Admin Access Restricted</title>
        <style>
          body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;display:grid;place-items:center;min-height:100vh;margin:0}
          .card{background:#1e293b;border:1px solid #334155;border-radius:16px;padding:28px;max-width:380px;width:92%}
          input{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid #475569;background:#0f172a;color:#fff;margin:12px 0}
          button{width:100%;padding:11px;border:0;border-radius:10px;background:#4f46e5;color:#fff;font-weight:700;cursor:pointer}
          .err{color:#fda4af;font-size:13px;min-height:18px;margin-top:8px}
          a{color:#93c5fd;font-size:13px;display:inline-block;margin-top:12px;text-decoration:none}
        </style>
      </head>
      <body>
        <form class="card" id="f">
          <h2 style="margin:0 0 6px">Admin Gate</h2>
          <p style="margin:0;color:#94a3b8;font-size:13px">Direct access blocked. Enter Admin PIN to unlock panel.</p>
          <input type="password" id="pin" placeholder="Enter Admin PIN" required autocomplete="current-password" />
          <button type="submit">Unlock Admin Panel</button>
          <div class="err" id="err"></div>
          <a href="/">← Back to Portal</a>
        </form>
        <script>
          document.getElementById('f').addEventListener('submit', async (e) => {
            e.preventDefault();
            const err = document.getElementById('err');
            err.textContent = '';
            const pin = document.getElementById('pin').value;
            const r = await fetch('/api/admin/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ pin })
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) { err.textContent = d.error || 'Access denied'; return; }
            location.reload();
          });
        </script>
      </body>
      </html>
    `);
  }
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.use(express.static(path.join(__dirname, 'public'), { etag: false, maxAge: 0 }));

const EXAM_CONFIG = {
  SSC:     { language: 'hi', setSize: 100, durationMin: 60,  subExams: ['CGL', 'CHSL', 'MTS', 'GD Constable'] },
  UPSSSC:  { language: 'hi', setSize: 100, durationMin: 120, subExams: ['PET', 'Lekhpal', 'VDO', 'Junior Assistant'] },
  UPESSC:  { language: 'hi', setSize: 100, durationMin: 120, subExams: ['TGT', 'PGT', 'Assistant Professor'] },
  RAILWAY: { language: 'hi', setSize: 100, durationMin: 90,  subExams: ['NTPC', 'Group D', 'ALP', 'JE'] },
  CUET_PG: { language: 'en', setSize: 75,  durationMin: 90,  subExams: ['CS/MCA', 'Economics', 'Mathematics', 'English'] },
  GATE:    { language: 'en', setSize: 65,  durationMin: 180, subExams: ['CS & IT', 'Mechanical', 'Electrical', 'Electronics'] }
};

const SUBEXAM_DURATION_MIN = {
  SSC: { CGL: 60, CHSL: 60, MTS: 90, 'GD Constable': 60 },
  UPSSSC: { PET: 120, Lekhpal: 120, VDO: 120, 'Junior Assistant': 90 },
  UPESSC: { TGT: 120, PGT: 120, 'Assistant Professor': 120 },
  RAILWAY: { NTPC: 90, 'Group D': 90, ALP: 60, JE: 120 },
  CUET_PG: { 'CS/MCA': 90, Economics: 90, 'Mathematics': 90, English: 90 },
  GATE: { 'CS & IT': 180, Mechanical: 180, Electrical: 180, Electronics: 180 }
};

function getDurationMin(exam, subExam) {
  const cfg = EXAM_CONFIG[exam];
  if (!cfg) return 60;
  return SUBEXAM_DURATION_MIN[exam]?.[subExam] ?? cfg.durationMin ?? 60;
}

const CHARTS_DIR = path.join(__dirname, 'public', 'assets', 'charts');
fs.mkdirSync(CHARTS_DIR, { recursive: true });

function serializeQuestion(doc) {
  const obj = doc.toObject ? doc.toObject() : doc;
  const { _id, __v, ...rest } = obj;
  return { id: _id, ...rest };
}

function serializeChartRange(doc) {
  const obj = doc.toObject ? doc.toObject() : doc;
  const { _id, __v, ...rest } = obj;
  return { id: _id, ...rest };
}

function serializeAttempt(doc) {
  const obj = doc.toObject ? doc.toObject() : doc;
  const { _id, __v, ...rest } = obj;
  return { id: _id, ...rest };
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, key] = String(stored || '').split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  return derived.length === keyBuf.length && crypto.timingSafeEqual(derived, keyBuf);
}

function signToken(user) {
  const userId = user.id || user._id;
  const payload = Buffer.from(JSON.stringify({
    id: userId,
    email: user.email,
    exp: Date.now() + 7 * 864e5
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

async function getAuthUser(req) {
  const auth = req.header('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.exp || data.exp < Date.now()) return null;
    const doc = await User.findById(data.id).lean();
    return doc ? { id: doc._id, ...doc } : null;
  } catch {
    return null;
  }
}

const GOOGLE_CLIENT_ID = (
  process.env.GOOGLE_CLIENT_ID ||
  '230304156512-7l9m4a0jtkbpge0ilp2g5dumaeote5av.apps.googleusercontent.com'
).trim();

app.get('/api/auth/config', (req, res) => {
  res.json({
    googleEnabled: Boolean(GOOGLE_CLIENT_ID),
    googleClientId: GOOGLE_CLIENT_ID
  });
});

async function verifyGoogleIdToken(credential) {
  const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`;
  const resp = await fetch(url);
  if (!resp.ok) return null;
  const info = await resp.json();
  if (!info.email || String(info.email_verified) !== 'true') return null;
  if (GOOGLE_CLIENT_ID && info.aud !== GOOGLE_CLIENT_ID) return null;
  return {
    sub: String(info.sub || ''),
    email: String(info.email).trim().toLowerCase(),
    name: String(info.name || info.email.split('@')[0]).trim()
  };
}

async function authenticateGoogleCredential(credential) {
  const profile = await verifyGoogleIdToken(credential);
  if (!profile) {
    return { errorStatus: 401, error: 'Invalid or unverified Google token' };
  }

  let user = await User.findOne({ email: profile.email });
  if (!user) {
    user = await User.create({
      _id: `usr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: profile.name,
      email: profile.email,
      provider: 'google',
      googleSub: profile.sub,
      passwordHash: null,
      createdAt: new Date().toISOString()
    });
  } else if (!user.googleSub && profile.sub) {
    user.googleSub = profile.sub;
    await user.save();
  }

  return {
    token: signToken(user),
    user: { id: user._id, name: user.name, email: user.email }
  };
}

app.post('/api/auth/google', async (req, res) => {
  const credential = String(req.body?.credential || '').trim();
  if (!credential) {
    return res.status(400).json({ error: 'Google credential token is required' });
  }
  if (!GOOGLE_CLIENT_ID) {
    return res.status(503).json({ error: 'Google Sign-In is not configured on the server (set GOOGLE_CLIENT_ID)' });
  }

  try {
    const result = await authenticateGoogleCredential(credential);
    if (result.error) {
      return res.status(result.errorStatus).json({ error: result.error });
    }
    res.json({ token: result.token, user: result.user });
  } catch {
    res.status(502).json({ error: 'Unable to verify Google token right now' });
  }
});

app.post('/api/auth/google/callback', express.urlencoded({ extended: false }), async (req, res) => {
  const credential = String(req.body?.credential || '').trim();
  if (!credential) {
    return res.status(400).redirect('/?authError=missing_credential');
  }
  if (!GOOGLE_CLIENT_ID) {
    return res.status(503).redirect('/?authError=google_not_configured');
  }

  try {
    const result = await authenticateGoogleCredential(credential);
    if (result.error) {
      return res.status(result.errorStatus).redirect('/?authError=invalid_google_token');
    }

    res.cookie('sarkarimock_token', result.token, {
      httpOnly: false,
      sameSite: 'lax',
      secure: true,
      maxAge: 7 * 24 * 60 * 60 * 1000
    });

    return res.redirect(`/?authToken=${encodeURIComponent(result.token)}`);
  } catch {
    return res.status(502).redirect('/?authError=google_verify_failed');
  }
});

function normalizeSetNo(val) {
  const n = Number(val);
  if (Number.isInteger(n) && n >= 1 && n <= MAX_SETS) return n;
  return null;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E'];

function normalizeQuestionOptions(options, correctIndex) {
  if (!Array.isArray(options)) return null;
  const cleaned = options.map(o => String(o ?? '').trim());
  const idx = Number(correctIndex);

  // Keep 5th option if blank only when correctIndex explicitly points to 4
  if (cleaned.length === 5 && !cleaned[4] && idx !== 4) {
    cleaned.pop();
  }
  if (cleaned.length < 4 || cleaned.length > 5) return null;
  if (cleaned.slice(0, 4).some(o => !o)) return null;
  if (cleaned.length === 5 && !cleaned[4]) {
    cleaned[4] = 'उपर्युक्त में से कोई नहीं';
  }
  return cleaned;
}

function parseCorrectIndex(val) {
  if (typeof val === 'string') {
    const letterIdx = OPTION_LETTERS.indexOf(val.trim().toUpperCase());
    if (letterIdx !== -1) return letterIdx;
  }
  const n = Number(val);
  return Number.isInteger(n) ? n : -1;
}

function extractOrderFromText(text, fallback) {
  const m = String(text || '').match(/^\s*Q\s*(\d+)\s*[.):-]?/i);
  if (m) {
    const n = Number(m[1]);
    if (Number.isInteger(n) && n > 0) return n;
  }
  return fallback;
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, CHARTS_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ['.png', '.jpg', '.jpeg', '.webp'].includes(ext) ? ext : '.png';
    cb(null, `chart_${Date.now()}_${Math.random().toString(36).slice(2, 6)}${safeExt}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (/^image\/(png|jpeg|webp)$/i.test(file.mimetype)) return cb(null, true);
    cb(new Error('Only PNG, JPG, JPEG, WEBP images are allowed'));
  }
});

// Auth
app.post('/api/auth/signup', async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 6) {
    return res.status(400).json({ error: 'Name, valid email, and 6+ character password are required' });
  }

  const existing = await User.findOne({ email }).lean();
  if (existing) {
    return res.status(409).json({ error: 'Email already registered. Please login.' });
  }

  const user = await User.create({
    _id: `usr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    email,
    provider: 'local',
    googleSub: null,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString()
  });

  res.status(201).json({
    token: signToken(user),
    user: { id: user._id, name: user.name, email: user.email }
  });
});

app.post('/api/auth/login', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const user = await User.findOne({ email }).lean();
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  res.json({
    token: signToken(user),
    user: { id: user._id, name: user.name, email: user.email }
  });
});

app.get('/api/auth/me', async (req, res) => {
  const user = await getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  res.json({ user: { id: user.id, name: user.name, email: user.email } });
});

// Meta & Sets Summary
app.get('/api/meta', (req, res) => res.json(EXAM_CONFIG));

app.get('/api/sets-summary', async (req, res) => {
  const { exam, subExam } = req.query;
  const cfg = EXAM_CONFIG[exam];
  if (!cfg || !cfg.subExams.includes(subExam)) {
    return res.status(400).json({ error: 'Valid exam and subExam query params are required' });
  }

  const all = await Question.find({ exam, subExam }).lean();
  const counts = {};
  for (let s = 1; s <= MAX_SETS; s++) counts[s] = 0;

  for (const q of all) {
    const s = normalizeSetNo(q.setNo) || 1;
    counts[s] = (counts[s] || 0) + 1;
  }

  const sets = Array.from({ length: MAX_SETS }, (_, idx) => {
    const setNo = idx + 1;
    const count = counts[setNo] || 0;
    return {
      setNo,
      count,
      targetSize: cfg.setSize,
      isFull: count >= cfg.setSize
    };
  });

  res.json({
    exam,
    subExam,
    language: cfg.language,
    setSize: cfg.setSize,
    durationMin: cfg.durationMin,
    maxSets: MAX_SETS,
    totalQuestions: all.length,
    sets
  });
});

// Questions
app.get('/api/questions', async (req, res) => {
  const { exam, subExam, set, search } = req.query;
  const setNum = normalizeSetNo(set);
  const limit = EXAM_CONFIG[exam]?.setSize || null;
  const s = String(search || '').trim();

  const filter = {};
  if (exam) filter.exam = exam;
  if (subExam) filter.subExam = subExam;
  if (setNum) filter.setNo = setNum;
  if (s) {
    const regex = new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ question: regex }, { options: regex }];
  }

  let query = Question.find(filter).sort({ order: 1, createdAt: 1 });
  if (setNum && limit && !s) query = query.limit(limit);

  const docs = await query.exec();
  const serialized = docs.map(serializeQuestion);
  serialized.sort((a, b) => {
    const oa = Number(a.order) || extractOrderFromText(a.question, Number.MAX_SAFE_INTEGER);
    const ob = Number(b.order) || extractOrderFromText(b.question, Number.MAX_SAFE_INTEGER);
    if (oa !== ob) return oa - ob;
    return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
  });
  res.json(serialized);
});

app.post('/api/admin/questions', requireAdmin, async (req, res) => {
  const { exam, subExam, setNo, order, question, options, correctIndex, marks = 1, negativeMarks = 0.25, explanation = '' } = req.body;
  const config = EXAM_CONFIG[exam];
  if (!config) return res.status(400).json({ error: 'Invalid exam category' });
  if (!config.subExams.includes(subExam)) return res.status(400).json({ error: 'Invalid sub-exam' });

  const cleanOpts = normalizeQuestionOptions(options, correctIndex);
  if (!String(question || '').trim() || !cleanOpts) {
    return res.status(400).json({ error: 'Question and 4 or 5 options (A-D or A-E) are required' });
  }

  const idx = parseCorrectIndex(correctIndex);
  if (idx < 0 || idx >= cleanOpts.length) {
    return res.status(400).json({ error: `Invalid correctIndex (0-${cleanOpts.length - 1})` });
  }

  const existingCount = await Question.countDocuments({ exam, subExam });
  const resolvedSetNo =
    normalizeSetNo(setNo) ||
    Math.min(MAX_SETS, Math.floor(existingCount / Math.max(1, config.setSize)) + 1);
  const resolvedOrder = Number(order) || extractOrderFromText(question, existingCount + 1);

  const id = `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const doc = await Question.create({
    _id: id,
    exam,
    subExam,
    setNo: resolvedSetNo,
    order: resolvedOrder,
    language: config.language,
    question: String(question).trim(),
    options: cleanOpts,
    correctIndex: idx,
    marks: Number(marks),
    negativeMarks: Number(negativeMarks),
    explanation: String(explanation).trim(),
    createdAt: new Date().toISOString()
  });

  res.status(201).json(serializeQuestion(doc));
});

app.post('/api/admin/questions/bulk', requireAdmin, async (req, res) => {
  const items = req.body?.questions;
  const defaultSetNo = normalizeSetNo(req.body?.setNo);
  if (!Array.isArray(items) || !items.length) {
    return res.status(400).json({ error: 'Provide a non-empty questions array' });
  }

  const added = [];
  const errors = [];
  const existingCounts = new Map();

  for (let i = 0; i < items.length; i++) {
    const raw = items[i];
    const config = EXAM_CONFIG[raw.exam];
    if (!config || !config.subExams.includes(raw.subExam)) {
      errors.push({ row: i + 1, error: 'Invalid exam or sub-exam' });
      continue;
    }

    const idx = parseCorrectIndex(raw.correctIndex);
    const cleanOpts = normalizeQuestionOptions(raw.options, idx);
    if (!String(raw.question || '').trim() || !cleanOpts) {
      errors.push({ row: i + 1, error: 'Question and 4 or 5 options (A-D or A-E) required' });
      continue;
    }
    if (idx < 0 || idx >= cleanOpts.length) {
      errors.push({ row: i + 1, error: `Invalid correctIndex (0-${cleanOpts.length - 1})` });
      continue;
    }

    const key = `${raw.exam}::${raw.subExam}`;
    if (!existingCounts.has(key)) {
      const dbCount = await Question.countDocuments({ exam: raw.exam, subExam: raw.subExam });
      existingCounts.set(key, dbCount);
    }
    const currentCount = existingCounts.get(key);
    const rowSetNo =
      normalizeSetNo(raw.setNo ?? defaultSetNo) ||
      Math.min(MAX_SETS, Math.floor(currentCount / Math.max(1, config.setSize)) + 1);
    existingCounts.set(key, currentCount + 1);

    const rowOrder = Number(raw.order) || extractOrderFromText(raw.question, i + 1);

    added.push({
      _id: `q_${Date.now()}_${String(i).padStart(3, '0')}_${Math.random().toString(36).slice(2, 5)}`,
      exam: raw.exam,
      subExam: raw.subExam,
      setNo: rowSetNo,
      order: rowOrder,
      language: config.language,
      question: String(raw.question).trim(),
      options: cleanOpts,
      correctIndex: idx,
      marks: Number(raw.marks ?? 1),
      negativeMarks: Number(raw.negativeMarks ?? 0.25),
      explanation: String(raw.explanation || '').trim(),
      createdAt: new Date(Date.now() + i).toISOString()
    });
  }

  if (added.length) {
    await Question.insertMany(added, { ordered: false });
  }
  res.status(201).json({ addedCount: added.length, errors, added: added.map(serializeQuestion) });
});

app.post('/api/admin/questions/bulk-delete', requireAdmin, async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
  if (!ids.length) {
    return res.status(400).json({ error: 'ids array is required' });
  }

  const result = await Question.deleteMany({ _id: { $in: ids } });
  res.json({ deletedCount: result.deletedCount || 0 });
});

app.delete('/api/admin/questions', requireAdmin, async (req, res) => {
  const { exam, subExam, set } = req.query;
  if (!exam || !subExam) {
    return res.status(400).json({ error: 'exam and subExam query params are required' });
  }
  const setNum = set ? normalizeSetNo(set) : null;
  if (set && !setNum) {
    return res.status(400).json({ error: `set must be between 1 and ${MAX_SETS}` });
  }

  const filter = { exam, subExam };
  if (setNum) filter.setNo = setNum;
  const result = await Question.deleteMany(filter);
  res.json({ deletedCount: result.deletedCount || 0, exam, subExam, setNo: setNum || 'ALL' });
});

app.put('/api/admin/questions/:id', requireAdmin, async (req, res) => {
  const { exam, subExam, setNo, order, question, options, correctIndex, marks = 1, negativeMarks = 0.25, explanation = '' } = req.body;
  const config = EXAM_CONFIG[exam];
  if (!config || !config.subExams.includes(subExam)) return res.status(400).json({ error: 'Invalid exam or sub-exam' });

  const existing = await Question.findById(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Question not found' });

  const idx = parseCorrectIndex(correctIndex);
  const cleanOpts = normalizeQuestionOptions(options, idx);
  if (!String(question || '').trim() || !cleanOpts) {
    return res.status(400).json({ error: 'Question and 4 or 5 options (A-D or A-E) are required' });
  }
  if (idx < 0 || idx >= cleanOpts.length) {
    return res.status(400).json({ error: `Invalid correctIndex (0-${cleanOpts.length - 1})` });
  }

  existing.exam = exam;
  existing.subExam = subExam;
  existing.setNo = normalizeSetNo(setNo) || normalizeSetNo(existing.setNo) || 1;
  if (Number(order) > 0) existing.order = Number(order);
  existing.language = config.language;
  existing.question = String(question).trim();
  existing.options = cleanOpts;
  existing.correctIndex = idx;
  existing.marks = Number(marks);
  existing.negativeMarks = Number(negativeMarks);
  existing.explanation = String(explanation).trim();
  existing.updatedAt = new Date().toISOString();

  await existing.save();
  res.json(serializeQuestion(existing));
});

app.delete('/api/admin/questions/:id', requireAdmin, async (req, res) => {
  const deleted = await Question.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ error: 'Question not found' });
  res.json({ deleted: req.params.id });
});

// Chart Upload & Range Rules
app.post('/api/admin/upload-chart', requireAdmin, (req, res) => {
  upload.single('chart')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Invalid chart file' });
    if (!req.file) return res.status(400).json({ error: 'Chart image file is required' });
    res.status(201).json({ imageUrl: `/assets/charts/${req.file.filename}` });
  });
});

app.get('/api/chart-ranges', async (req, res) => {
  const { exam, subExam, set } = req.query;
  const setNum = normalizeSetNo(set);
  const filter = {};
  if (exam) filter.exam = exam;
  if (subExam) filter.subExam = subExam;
  if (setNum) filter.$or = [{ setNo: setNum }, { setNo: null }];

  const docs = await ChartRange.find(filter).sort({ fromQ: 1 }).lean();
  res.json(docs.map(serializeChartRange));
});

app.post('/api/admin/chart-ranges', requireAdmin, async (req, res) => {
  const { exam, subExam, setNo, fromQ, toQ, imageUrl, caption } = req.body;
  const cfg = EXAM_CONFIG[exam];
  if (!cfg || !cfg.subExams.includes(subExam)) {
    return res.status(400).json({ error: 'Invalid exam or sub-exam' });
  }

  const start = Number(fromQ);
  const end = Number(toQ);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) {
    return res.status(400).json({ error: 'Valid question range required (fromQ <= toQ, >= 1)' });
  }

  const cleanUrl = String(imageUrl || '').trim();
  if (!cleanUrl.startsWith('/assets/charts/')) {
    return res.status(400).json({ error: 'Upload chart image first' });
  }

  const parsedSetNo = setNo === undefined || setNo === null || setNo === '' ? null : normalizeSetNo(setNo);
  if (setNo !== undefined && setNo !== null && setNo !== '' && !parsedSetNo) {
    return res.status(400).json({ error: `setNo must be between 1 and ${MAX_SETS}` });
  }

  const rule = await ChartRange.create({
    _id: `rng_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    exam,
    subExam,
    setNo: parsedSetNo,
    fromQ: start,
    toQ: end,
    imageUrl: cleanUrl,
    caption: String(caption || '').trim(),
    createdAt: new Date().toISOString()
  });

  res.status(201).json(serializeChartRange(rule));
});

app.delete('/api/admin/chart-ranges/:id', requireAdmin, async (req, res) => {
  const deleted = await ChartRange.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ error: 'Range not found' });
  res.json({ deleted: req.params.id });
});

// Attempts
app.get('/api/attempts', async (req, res) => {
  const user = await getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Login required' });
  const docs = await Attempt.find({ userId: user.id }).sort({ submittedAt: -1 }).lean();
  res.json(docs.map(serializeAttempt));
});

app.post('/api/attempts', async (req, res) => {
  const user = await getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Login required to save attempts' });

  const id = `att_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
  const record = await Attempt.create({
    _id: id,
    userId: user.id,
    exam: req.body?.exam,
    subExam: req.body?.subExam,
    setNo: req.body?.setNo ?? 1,
    date: req.body?.date,
    score: req.body?.score,
    maxScore: req.body?.maxScore,
    scorePct: req.body?.scorePct,
    accuracy: req.body?.accuracy,
    correct: req.body?.correct,
    incorrect: req.body?.incorrect,
    skipped: req.body?.skipped,
    timeTakenSec: req.body?.timeTakenSec,
    timeStr: req.body?.timeStr,
    submittedAt: new Date().toISOString()
  });

  res.status(201).json(serializeAttempt(record));
});

// Start server only after DB connection succeeds
connectMongo()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Server running at http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('MongoDB connection failed:', err.message);
    process.exit(1);
  });