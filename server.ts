import 'dotenv/config';
import crypto from 'crypto';
import express, {type NextFunction, type Request, type Response} from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import {
  assignOrphanDataToUser,
  db,
  recalculatePurchaseStatus,
  runSubscriptionReminderCheck,
  seedInitialData,
  seedStarterAccountsForUser,
} from './server/db.ts';

seedInitialData();

const app = express();
app.set('trust proxy', 1);
const parsedPort = Number(process.env.PORT);
const PORT =
  Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort <= 65535
    ? Math.trunc(parsedPort)
    : 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_COOKIE_NAME = 'kova_session';
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

app.use(express.json({limit: '1mb'}));

// Background scheduler: scans all users' active subscriptions every 60 seconds
runSubscriptionReminderCheck();
const reminderTimer = setInterval(() => {
  try {
    runSubscriptionReminderCheck();
  } catch (err) {
    console.error('Background reminder check error:', err);
  }
}, 60_000);
reminderTimer.unref();

interface AuthedRequest extends Request {
  userId?: number;
  username?: string;
  userRole?: 'admin' | 'user';
}

function getConfiguredAdminUsername(): string {
  const raw = normalizeUsername(process.env.ADMIN_USERNAME || 'admin');
  return isValidUsername(raw) ? raw : 'admin';
}

function getConfiguredAdminPassword(): string {
  return (process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSCODE || '').trim();
}

function verifySecretEqual(input: string, secret: string): boolean {
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(secret).digest();
  return crypto.timingSafeEqual(a, b);
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function createAuthToken(userId: number, username: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      uid: userId,
      uname: username,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (proto === 'https') return true;
  const origin = String(req.headers.origin || '').toLowerCase();
  return origin.startsWith('https://');
}

function buildSessionCookie(req: Request, value: string, maxAgeSeconds: number): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
  ];
  if (maxAgeSeconds <= 0) {
    parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  }
  if (isHttpsRequest(req)) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  res.setHeader('Set-Cookie', buildSessionCookie(req, token, SESSION_MAX_AGE_SECONDS));
}

function clearSessionCookie(req: Request, res: Response): void {
  res.setHeader('Set-Cookie', buildSessionCookie(req, '', 0));
}

function isSameOriginOrCustomHeader(req: Request): boolean {
  const xRequestedWith = String(req.headers['x-requested-with'] || '').trim();
  const origin = String(req.headers.origin || '').trim();
  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  if (origin) {
    try {
      const parsed = new URL(origin);
      if (!hostHeader || parsed.host.toLowerCase() !== hostHeader) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  return xRequestedWith === 'KovaSPA' || xRequestedWith === 'XMLHttpRequest';
}

function verifyAuthToken(
  token: string
): {uid: number; uname: string; role: 'admin' | 'user'; exp: number} | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid?: unknown;
      uname?: unknown;
      exp?: unknown;
    };
    if (
      typeof parsed.uid !== 'number' ||
      typeof parsed.uname !== 'string' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Date.now()
    ) {
      return null;
    }
    const user = db
      .prepare('SELECT id, username, role FROM users WHERE id = ?')
      .get(parsed.uid) as {id: number; username: string; role: string} | undefined;
    if (!user) return null;
    return {
      uid: user.id,
      uname: user.username,
      role: user.role === 'admin' ? 'admin' : 'user',
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

function extractAuthFromRequest(req: Request): {
  verified: {uid: number; uname: string; role: 'admin' | 'user'; exp: number} | null;
  source: 'bearer' | 'cookie' | null;
  hasCookie: boolean;
} {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const verified = verifyAuthToken(token);
    if (verified) {
      return {verified, source: 'bearer', hasCookie: false};
    }
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    const verified = verifyAuthToken(cookieToken);
    if (verified) {
      return {verified, source: 'cookie', hasCookie: true};
    }
    return {verified: null, source: null, hasCookie: true};
  }
  return {verified: null, source: null, hasCookie: false};
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const {verified, source} = extractAuthFromRequest(req);
  if (!verified || !source) {
    res.status(401).json({error: 'Invalid or expired session.'});
    return;
  }
  if (
    source === 'cookie' &&
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase()) &&
    !isSameOriginOrCustomHeader(req)
  ) {
    res.status(403).json({error: 'Cross-site request blocked.'});
    return;
  }
  req.userId = verified.uid;
  req.username = verified.uname;
  req.userRole = verified.role;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (req.userRole !== 'admin') {
    res.status(403).json({error: 'Only the local admin account can manage users.'});
    return;
  }
  next();
}

function normalizeUsername(val: unknown): string {
  if (typeof val !== 'string') return '';
  return val.trim().toLowerCase();
}

function isValidUsername(username: string): boolean {
  return /^[a-z0-9._-]{3,32}$/.test(username);
}

function isValidDateString(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val);
}

function toSafePositiveInt(val: unknown, allowZero = false): number | null {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return null;
  const rounded = Math.round(num);
  if (allowZero ? rounded < 0 : rounded <= 0) return null;
  if (rounded > 1_000_000_000_000) return null;
  return rounded;
}

function sanitizeSafeUrl(val: unknown): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

function sanitizeText(val: unknown, maxLen = 200): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function advanceDateByCycle(dateStr: string, cycle: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (cycle === 'weekly') {
    dt.setUTCDate(dt.getUTCDate() + 7);
  } else if (cycle === 'yearly') {
    dt.setUTCFullYear(dt.getUTCFullYear() + 1);
  } else {
    dt.setUTCMonth(dt.getUTCMonth() + 1);
  }
  const ny = dt.getUTCFullYear();
  const nm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const nd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

function todayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getUserSetting(userId: number, keySuffix: string, fallback: string): string {
  const row = db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get(`user_${userId}_${keySuffix}`) as {value: string} | undefined;
  return row ? row.value : fallback;
}

function setUserSetting(userId: number, keySuffix: string, value: string): void {
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
    `user_${userId}_${keySuffix}`,
    value
  );
}

function getUserReminders(userId: number) {
  return db
    .prepare(
      `SELECT
         r.id,
         r.subscription_id,
         s.name AS subscription_name,
         s.provider,
         s.cost_idr,
         s.next_due_date,
         r.reminder_date,
         r.urgency,
         r.message,
         r.is_dismissed,
         r.created_at
       FROM subscription_reminders r
       INNER JOIN subscriptions s ON s.id = r.subscription_id
       WHERE r.user_id = ? AND r.is_dismissed = 0 AND s.status = 'active'
       ORDER BY r.reminder_date DESC, s.next_due_date ASC, r.id DESC`
    )
    .all(userId);
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({status: 'ok'});
});

function ensureConfiguredAdminUser() {
  const envUsername = getConfiguredAdminUsername();
  const envPassword = getConfiguredAdminPassword();
  if (!envPassword) return null;

  const ensureTx = db.transaction(() => {
    let adminUser = db
      .prepare('SELECT id, username, display_name, role, created_at FROM users WHERE username = ?')
      .get(envUsername) as
      | {id: number; username: string; display_name: string; role: 'admin' | 'user'; created_at: string}
      | undefined;

    if (!adminUser) {
      const userCountBefore = (db.prepare('SELECT COUNT(*) as cnt FROM users').get() as {cnt: number}).cnt;
      const info = db
        .prepare("INSERT INTO users (username, display_name, password_hash, role) VALUES (?, 'Local Admin', ?, 'admin')")
        .run(envUsername, hashPassword(envPassword));
      const newId = Number(info.lastInsertRowid);
      if (userCountBefore === 0) {
        assignOrphanDataToUser(newId);
      } else {
        seedStarterAccountsForUser(newId);
      }
      adminUser = db
        .prepare('SELECT id, username, display_name, role, created_at FROM users WHERE id = ?')
        .get(newId) as {
        id: number;
        username: string;
        display_name: string;
        role: 'admin' | 'user';
        created_at: string;
      };
    } else if (adminUser.role !== 'admin') {
      db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(adminUser.id);
      adminUser = {...adminUser, role: 'admin'};
    }
    return adminUser;
  });

  const adminUser = ensureTx();
  runSubscriptionReminderCheck(adminUser.id);
  return adminUser;
}

ensureConfiguredAdminUser();

// Auth endpoints
app.get('/api/auth/status', (req, res) => {
  const adminRow = db.prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'").get() as {cnt: number};
  const userRow = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as {cnt: number};
  const envAdminConfigured = getConfiguredAdminPassword().length > 0;

  const {verified, hasCookie} = extractAuthFromRequest(req);
  let activeUser: {
    id: number;
    username: string;
    display_name: string;
    role: 'admin' | 'user';
    created_at: string;
  } | null = null;

  if (verified) {
    const row = db
      .prepare('SELECT id, username, display_name, role, created_at FROM users WHERE id = ?')
      .get(verified.uid) as
      | {id: number; username: string; display_name: string; role: string; created_at: string}
      | undefined;
    if (row) {
      activeUser = {
        id: row.id,
        username: row.username,
        display_name: row.display_name,
        role: row.role === 'admin' ? 'admin' : 'user',
        created_at: row.created_at,
      };
      // Sliding session refresh on reload so active users stay signed in
      const refreshedToken = createAuthToken(row.id, row.username);
      setSessionCookie(req, res, refreshedToken);
    }
  } else if (hasCookie) {
    clearSessionCookie(req, res);
  }

  res.json({
    hasAdmin: adminRow.cnt > 0 || envAdminConfigured,
    envAdminConfigured,
    hasUsers: userRow.cnt > 0,
    authenticated: Boolean(activeUser),
    user: activeUser,
  });
});

// One-time bootstrap route to set up the initial local admin account when ADMIN_PASSWORD is unset
app.post('/api/auth/admin-setup', (req, res) => {
  if (getConfiguredAdminPassword().length > 0) {
    res.status(403).json({
      error: 'Default local admin is configured via environment variables. Please sign in.',
    });
    return;
  }

  const username = normalizeUsername(req.body?.username || getConfiguredAdminUsername());
  const displayName = sanitizeText(req.body?.display_name, 80) || 'Local Admin';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!isValidUsername(username)) {
    res.status(400).json({
      error: 'Admin username must be 3-32 characters (letters, numbers, dot, underscore, or hyphen).',
    });
    return;
  }
  if (password.length < 6 || password.length > 128) {
    res.status(400).json({error: 'Password must be between 6 and 128 characters.'});
    return;
  }

  const passwordHash = hashPassword(password);

  const bootstrapTx = db.transaction(() => {
    const adminCount = (
      db.prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'").get() as {cnt: number}
    ).cnt;
    if (adminCount > 0) {
      return {status: 403 as const, error: 'Local admin account is already configured. Please sign in.'};
    }

    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existing) {
      return {status: 409 as const, error: 'Username is already in use.'};
    }

    const userCountBefore = (db.prepare('SELECT COUNT(*) as cnt FROM users').get() as {cnt: number}).cnt;
    const info = db
      .prepare("INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, 'admin')")
      .run(username, displayName, passwordHash);

    const newAdminId = Number(info.lastInsertRowid);
    if (userCountBefore === 0) {
      assignOrphanDataToUser(newAdminId);
    } else {
      seedStarterAccountsForUser(newAdminId);
    }

    const user = db
      .prepare('SELECT id, username, display_name, role, created_at FROM users WHERE id = ?')
      .get(newAdminId) as {
      id: number;
      username: string;
      display_name: string;
      role: 'admin' | 'user';
      created_at: string;
    };

    return {status: 201 as const, user};
  });

  const outcome = bootstrapTx();
  if ('error' in outcome) {
    res.status(outcome.status).json({error: outcome.error});
    return;
  }

  runSubscriptionReminderCheck(outcome.user.id);
  const token = createAuthToken(outcome.user.id, outcome.user.username);
  setSessionCookie(req, res, token);
  res.status(201).json({token, user: outcome.user});
});

app.post('/api/auth/login', (req, res) => {
  const username = normalizeUsername(req.body?.username);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!username || !password) {
    res.status(400).json({error: 'Username and password are required.'});
    return;
  }

  // Configured ADMIN_USERNAME + ADMIN_PASSWORD always overrides stored hash for the default local admin
  const envUsername = getConfiguredAdminUsername();
  const envPassword = getConfiguredAdminPassword();
  if (envPassword.length > 0 && username === envUsername) {
    if (!verifySecretEqual(password, envPassword)) {
      res.status(401).json({error: 'Invalid username or password.'});
      return;
    }

    const adminUser = ensureConfiguredAdminUser();
    if (!adminUser) {
      res.status(500).json({error: 'Unable to initialize default local admin.'});
      return;
    }
    const token = createAuthToken(adminUser.id, adminUser.username);
    setSessionCookie(req, res, token);
    res.json({token, user: adminUser});
    return;
  }

  const userRow = db
    .prepare('SELECT id, username, display_name, password_hash, role, created_at FROM users WHERE username = ?')
    .get(username) as
    | {
        id: number;
        username: string;
        display_name: string;
        password_hash: string;
        role: 'admin' | 'user';
        created_at: string;
      }
    | undefined;

  if (!userRow || !verifyPassword(password, userRow.password_hash)) {
    res.status(401).json({
      error: 'Invalid username or password. Ask your local admin to register your account.',
    });
    return;
  }

  runSubscriptionReminderCheck(userRow.id);

  const token = createAuthToken(userRow.id, userRow.username);
  setSessionCookie(req, res, token);
  res.json({
    token,
    user: {
      id: userRow.id,
      username: userRow.username,
      display_name: userRow.display_name,
      role: userRow.role === 'admin' ? 'admin' : 'user',
      created_at: userRow.created_at,
    },
  });
});

app.post('/api/auth/logout', (req, res) => {
  if (!isSameOriginOrCustomHeader(req)) {
    res.status(403).json({error: 'Cross-site request blocked.'});
    return;
  }
  clearSessionCookie(req, res);
  res.json({signedOut: true});
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  const user = db
    .prepare('SELECT id, username, display_name, role, created_at FROM users WHERE id = ?')
    .get(req.userId);
  if (!user) {
    res.status(401).json({error: 'User not found.'});
    return;
  }
  res.json({user});
});

// Local Admin User Management (restricted to admin role)
app.get('/api/users', requireAuth, requireAdmin, (_req: AuthedRequest, res) => {
  const users = db
    .prepare(
      "SELECT id, username, display_name, role, created_at FROM users ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, id ASC"
    )
    .all();
  res.json(users);
});

app.post('/api/users', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const username = normalizeUsername(req.body?.username);
  const displayName = sanitizeText(req.body?.display_name, 80) || username;
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const requestedRole = req.body?.role === 'admin' ? 'admin' : 'user';

  if (!isValidUsername(username)) {
    res.status(400).json({
      error: 'Username must be 3-32 characters (letters, numbers, dot, underscore, or hyphen).',
    });
    return;
  }
  if (password.length < 6 || password.length > 128) {
    res.status(400).json({error: 'Password must be between 6 and 128 characters.'});
    return;
  }

  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (existing) {
    res.status(409).json({error: 'Username already exists.'});
    return;
  }

  const passwordHash = hashPassword(password);
  const info = db
    .prepare('INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, ?)')
    .run(username, displayName, passwordHash, requestedRole);

  const newUserId = Number(info.lastInsertRowid);
  seedStarterAccountsForUser(newUserId);

  const created = db
    .prepare('SELECT id, username, display_name, role, created_at FROM users WHERE id = ?')
    .get(newUserId);
  res.status(201).json(created);
});

app.put('/api/users/:id/password', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const targetId = toSafePositiveInt(req.params.id);
  if (targetId === null) {
    res.status(400).json({error: 'Invalid user id.'});
    return;
  }
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (password.length < 6 || password.length > 128) {
    res.status(400).json({error: 'Password must be between 6 and 128 characters.'});
    return;
  }
  const existing = db.prepare('SELECT id, username FROM users WHERE id = ?').get(targetId) as
    | {id: number; username: string}
    | undefined;
  if (!existing) {
    res.status(404).json({error: 'User not found.'});
    return;
  }
  if (existing.username === getConfiguredAdminUsername() && getConfiguredAdminPassword().length > 0) {
    res.status(400).json({
      error: 'The default local admin password is controlled by ADMIN_PASSWORD in environment secrets.',
    });
    return;
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), targetId);
  res.json({updated: true, id: targetId});
});

app.delete('/api/users/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const targetId = toSafePositiveInt(req.params.id);
  if (targetId === null) {
    res.status(400).json({error: 'Invalid user id.'});
    return;
  }
  if (targetId === req.userId) {
    res.status(400).json({error: 'You cannot delete the currently signed-in admin account.'});
    return;
  }
  const existing = db.prepare('SELECT id, username FROM users WHERE id = ?').get(targetId) as
    | {id: number; username: string}
    | undefined;
  if (!existing) {
    res.status(404).json({error: 'User not found.'});
    return;
  }
  if (existing.username === getConfiguredAdminUsername() && getConfiguredAdminPassword().length > 0) {
    res.status(400).json({error: 'Cannot delete the env-configured default local admin account.'});
    return;
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
  res.json({deleted: true, id: targetId});
});

// Aggregate dashboard fetch
app.get('/api/dashboard', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  runSubscriptionReminderCheck(userId);

  const user = db
    .prepare('SELECT id, username, display_name, role, created_at FROM users WHERE id = ?')
    .get(userId);
  const subscriptions = db
    .prepare('SELECT * FROM subscriptions WHERE user_id = ? ORDER BY next_due_date ASC, id DESC')
    .all(userId);
  const reminders = getUserReminders(userId);
  const wishlist = db
    .prepare(
      "SELECT * FROM wishlist_items WHERE user_id = ? ORDER BY CASE status WHEN 'ready' THEN 0 WHEN 'saving' THEN 1 ELSE 2 END, id DESC"
    )
    .all(userId);
  const allocations = db
    .prepare('SELECT * FROM wishlist_allocations WHERE user_id = ? ORDER BY allocated_at DESC, id DESC LIMIT 100')
    .all(userId);
  const fundingAccounts = db
    .prepare('SELECT * FROM funding_accounts WHERE user_id = ? ORDER BY name ASC, id ASC')
    .all(userId);
  const purchases = db
    .prepare(
      "SELECT * FROM product_purchases WHERE user_id = ? ORDER BY CASE status WHEN 'paying' THEN 0 ELSE 1 END, purchase_date DESC, id DESC"
    )
    .all(userId);
  const payments = db
    .prepare('SELECT * FROM payment_records WHERE user_id = ? ORDER BY payment_date DESC, id DESC')
    .all(userId);

  const budgetVal = Number(getUserSetting(userId, 'monthly_wishlist_budget_idr', '25000000')) || 25000000;
  const bgRemindersEnabled =
    getUserSetting(userId, 'background_reminders_enabled', 'true') !== 'false';

  res.json({
    user,
    subscriptions,
    reminders,
    wishlist,
    allocations,
    fundingAccounts,
    purchases,
    payments,
    settings: {
      monthly_wishlist_budget_idr: budgetVal,
      background_reminders_enabled: bgRemindersEnabled,
    },
  });
});

// Background Reminder Endpoints
app.get('/api/reminders', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  runSubscriptionReminderCheck(userId);
  res.json({reminders: getUserReminders(userId)});
});

app.post('/api/reminders/run', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const created = runSubscriptionReminderCheck(userId);
  res.json({created, reminders: getUserReminders(userId)});
});

app.post('/api/reminders/:id/dismiss', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid reminder id.'});
    return;
  }
  const result = db
    .prepare('UPDATE subscription_reminders SET is_dismissed = 1 WHERE id = ? AND user_id = ?')
    .run(id, userId);
  if (result.changes === 0) {
    res.status(404).json({error: 'Reminder not found.'});
    return;
  }
  res.json({dismissed: true, id});
});

// Settings
app.put('/api/settings', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  if (req.body?.monthly_wishlist_budget_idr !== undefined) {
    const budget = toSafePositiveInt(req.body.monthly_wishlist_budget_idr, false);
    if (budget === null) {
      res.status(400).json({error: 'Invalid monthly_wishlist_budget_idr'});
      return;
    }
    setUserSetting(userId, 'monthly_wishlist_budget_idr', String(budget));
  }
  if (req.body?.background_reminders_enabled !== undefined) {
    setUserSetting(
      userId,
      'background_reminders_enabled',
      req.body.background_reminders_enabled ? 'true' : 'false'
    );
  }

  res.json({
    monthly_wishlist_budget_idr:
      Number(getUserSetting(userId, 'monthly_wishlist_budget_idr', '25000000')) || 25000000,
    background_reminders_enabled:
      getUserSetting(userId, 'background_reminders_enabled', 'true') !== 'false',
  });
});

// Subscriptions CRUD
app.post('/api/subscriptions', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const name = sanitizeText(req.body?.name, 120);
  const provider = sanitizeText(req.body?.provider, 80) || name;
  const category = sanitizeText(req.body?.category, 60) || 'General';
  const costIdr = toSafePositiveInt(req.body?.cost_idr, true);
  const billingCycle = req.body?.billing_cycle;
  const nextDueDate = req.body?.next_due_date;
  const reminderDays = toSafePositiveInt(req.body?.reminder_days_before ?? 3, true);
  const status = req.body?.status ?? 'active';
  const autoPay = req.body?.auto_pay ? 1 : 0;
  const paymentMethod = sanitizeText(req.body?.payment_method, 60) || 'GoPay';
  const notes = sanitizeText(req.body?.notes, 300);

  if (!name || costIdr === null || !isValidDateString(nextDueDate)) {
    res.status(400).json({error: 'Name, cost_idr, and valid next_due_date are required.'});
    return;
  }
  if (!['monthly', 'yearly', 'weekly'].includes(billingCycle)) {
    res.status(400).json({error: 'Invalid billing_cycle.'});
    return;
  }
  if (!['active', 'paused', 'cancelled'].includes(status)) {
    res.status(400).json({error: 'Invalid status.'});
    return;
  }

  const safeReminder = Math.min(60, reminderDays ?? 3);
  const info = db
    .prepare(
      `INSERT INTO subscriptions
        (user_id, name, provider, category, cost_idr, billing_cycle, next_due_date, reminder_days_before, status, auto_pay, payment_method, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      userId,
      name,
      provider,
      category,
      costIdr,
      billingCycle,
      nextDueDate,
      safeReminder,
      status,
      autoPay,
      paymentMethod,
      notes
    );

  runSubscriptionReminderCheck(userId);
  const created = db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json(created);
});

app.put('/api/subscriptions/:id', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid subscription id.'});
    return;
  }
  const existing = db
    .prepare('SELECT * FROM subscriptions WHERE id = ? AND user_id = ?')
    .get(id, userId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({error: 'Subscription not found.'});
    return;
  }

  const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 120) : String(existing.name);
  const provider = req.body?.provider !== undefined ? sanitizeText(req.body.provider, 80) : String(existing.provider);
  const category = req.body?.category !== undefined ? sanitizeText(req.body.category, 60) : String(existing.category);
  const costIdr = req.body?.cost_idr !== undefined ? toSafePositiveInt(req.body.cost_idr, true) : Number(existing.cost_idr);
  const billingCycle = req.body?.billing_cycle ?? existing.billing_cycle;
  const nextDueDate = req.body?.next_due_date ?? existing.next_due_date;
  const reminderDays =
    req.body?.reminder_days_before !== undefined
      ? toSafePositiveInt(req.body.reminder_days_before, true)
      : Number(existing.reminder_days_before);
  const status = req.body?.status ?? existing.status;
  const autoPay = req.body?.auto_pay !== undefined ? (req.body.auto_pay ? 1 : 0) : Number(existing.auto_pay);
  const paymentMethod =
    req.body?.payment_method !== undefined ? sanitizeText(req.body.payment_method, 60) : String(existing.payment_method);
  const notes = req.body?.notes !== undefined ? sanitizeText(req.body.notes, 300) : String(existing.notes);

  if (
    !name ||
    costIdr === null ||
    !isValidDateString(nextDueDate) ||
    !['monthly', 'yearly', 'weekly'].includes(String(billingCycle)) ||
    !['active', 'paused', 'cancelled'].includes(String(status))
  ) {
    res.status(400).json({error: 'Invalid subscription update payload.'});
    return;
  }

  const safeReminder = Math.min(60, reminderDays ?? 3);
  db.prepare(
    `UPDATE subscriptions
     SET name = ?, provider = ?, category = ?, cost_idr = ?, billing_cycle = ?,
         next_due_date = ?, reminder_days_before = ?, status = ?, auto_pay = ?,
         payment_method = ?, notes = ?
     WHERE id = ? AND user_id = ?`
  ).run(
    name,
    provider,
    category,
    costIdr,
    billingCycle,
    nextDueDate,
    safeReminder,
    status,
    autoPay,
    paymentMethod,
    notes,
    id,
    userId
  );

  runSubscriptionReminderCheck(userId);
  const updated = db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id);
  res.json(updated);
});

app.post('/api/subscriptions/:id/mark-paid', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid subscription id.'});
    return;
  }
  const sub = db
    .prepare('SELECT * FROM subscriptions WHERE id = ? AND user_id = ?')
    .get(id, userId) as
    | {
        id: number;
        name: string;
        provider: string;
        cost_idr: number;
        billing_cycle: string;
        next_due_date: string;
        payment_method: string;
      }
    | undefined;
  if (!sub) {
    res.status(404).json({error: 'Subscription not found.'});
    return;
  }

  const paymentDate = isValidDateString(req.body?.payment_date) ? req.body.payment_date : todayDateString();
  const paymentMethod = sanitizeText(req.body?.payment_method, 60) || sub.payment_method;
  const referenceCode = sanitizeText(req.body?.reference_code, 60) || `SUB-${sub.id}-${Date.now().toString().slice(-5)}`;
  const nextDue = advanceDateByCycle(sub.next_due_date, sub.billing_cycle);

  const tx = db.transaction(() => {
    const payInfo = db
      .prepare(
        `INSERT INTO payment_records
          (user_id, product_name, category, amount_idr, payment_date, payment_method, merchant, reference_code, payment_type, status, subscription_id, notes)
         VALUES (?, ?, 'Subscription', ?, ?, ?, ?, ?, 'subscription', 'paid', ?, ?)`
      )
      .run(
        userId,
        sub.name,
        Math.max(1, sub.cost_idr),
        paymentDate,
        paymentMethod,
        sub.provider,
        referenceCode,
        sub.id,
        `Subscription renewal (${sub.billing_cycle})`
      );

    db.prepare("UPDATE subscriptions SET next_due_date = ?, status = 'active' WHERE id = ? AND user_id = ?").run(
      nextDue,
      sub.id,
      userId
    );
    db.prepare('UPDATE subscription_reminders SET is_dismissed = 1 WHERE subscription_id = ? AND user_id = ?').run(
      sub.id,
      userId
    );

    return {
      subscription: db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(sub.id),
      payment: db.prepare('SELECT * FROM payment_records WHERE id = ?').get(payInfo.lastInsertRowid),
    };
  });

  res.json(tx());
});

app.delete('/api/subscriptions/:id', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid subscription id.'});
    return;
  }
  const result = db.prepare('DELETE FROM subscriptions WHERE id = ? AND user_id = ?').run(id, userId);
  if (result.changes === 0) {
    res.status(404).json({error: 'Subscription not found.'});
    return;
  }
  res.json({deleted: true, id});
});

// Wishlist CRUD & Budget Allocation
app.post('/api/wishlist', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const name = sanitizeText(req.body?.name, 140);
  const category = sanitizeText(req.body?.category, 60) || 'Tech & Gear';
  const targetPrice = toSafePositiveInt(req.body?.target_price_idr, false);
  const allocatedBudget = toSafePositiveInt(req.body?.allocated_budget_idr ?? 0, true);
  const priority = req.body?.priority ?? 'medium';
  const targetDate = isValidDateString(req.body?.target_date) ? req.body.target_date : null;
  const merchant = sanitizeText(req.body?.merchant, 100);
  const productUrl = sanitizeSafeUrl(req.body?.product_url);
  const notes = sanitizeText(req.body?.notes, 300);

  if (!name || targetPrice === null || allocatedBudget === null) {
    res.status(400).json({error: 'Name and valid target_price_idr are required.'});
    return;
  }
  if (!['high', 'medium', 'low'].includes(priority)) {
    res.status(400).json({error: 'Invalid priority.'});
    return;
  }

  const initialStatus = allocatedBudget >= targetPrice ? 'ready' : 'saving';

  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO wishlist_items
          (user_id, name, category, target_price_idr, allocated_budget_idr, priority, target_date, merchant, product_url, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        userId,
        name,
        category,
        targetPrice,
        allocatedBudget,
        priority,
        targetDate,
        merchant,
        productUrl,
        initialStatus,
        notes
      );

    if (allocatedBudget > 0) {
      db.prepare(
        `INSERT INTO wishlist_allocations (user_id, wishlist_item_id, amount_idr, note, allocated_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(userId, info.lastInsertRowid, allocatedBudget, 'Initial budget allocation', todayDateString());
    }
    return db.prepare('SELECT * FROM wishlist_items WHERE id = ?').get(info.lastInsertRowid);
  });

  res.status(201).json(tx());
});

app.put('/api/wishlist/:id', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid wishlist item id.'});
    return;
  }
  const existing = db
    .prepare('SELECT * FROM wishlist_items WHERE id = ? AND user_id = ?')
    .get(id, userId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({error: 'Wishlist item not found.'});
    return;
  }

  const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 140) : String(existing.name);
  const category = req.body?.category !== undefined ? sanitizeText(req.body.category, 60) : String(existing.category);
  const targetPrice =
    req.body?.target_price_idr !== undefined
      ? toSafePositiveInt(req.body.target_price_idr, false)
      : Number(existing.target_price_idr);
  const priority = req.body?.priority ?? existing.priority;
  const targetDate =
    req.body?.target_date === null || req.body?.target_date === ''
      ? null
      : req.body?.target_date !== undefined
      ? isValidDateString(req.body.target_date)
        ? req.body.target_date
        : null
      : (existing.target_date as string | null);
  const merchant = req.body?.merchant !== undefined ? sanitizeText(req.body.merchant, 100) : String(existing.merchant);
  const productUrl =
    req.body?.product_url !== undefined ? sanitizeSafeUrl(req.body.product_url) : String(existing.product_url);
  const notes = req.body?.notes !== undefined ? sanitizeText(req.body.notes, 300) : String(existing.notes);

  if (!name || targetPrice === null || !['high', 'medium', 'low'].includes(String(priority))) {
    res.status(400).json({error: 'Invalid wishlist update payload.'});
    return;
  }

  const currentAllocated = Number(existing.allocated_budget_idr);
  const nextStatus =
    req.body?.status && ['saving', 'ready', 'purchased'].includes(String(req.body.status))
      ? String(req.body.status)
      : existing.status === 'purchased'
      ? 'purchased'
      : currentAllocated >= targetPrice
      ? 'ready'
      : 'saving';

  db.prepare(
    `UPDATE wishlist_items
     SET name = ?, category = ?, target_price_idr = ?, priority = ?, target_date = ?,
         merchant = ?, product_url = ?, status = ?, notes = ?
     WHERE id = ? AND user_id = ?`
  ).run(name, category, targetPrice, priority, targetDate, merchant, productUrl, nextStatus, notes, id, userId);

  res.json(db.prepare('SELECT * FROM wishlist_items WHERE id = ?').get(id));
});

app.post('/api/wishlist/:id/allocate', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid wishlist item id.'});
    return;
  }
  const amountRaw = Number(req.body?.amount_idr);
  if (!Number.isFinite(amountRaw) || Math.round(amountRaw) === 0 || Math.abs(amountRaw) > 1_000_000_000_000) {
    res.status(400).json({error: 'Invalid allocation amount.'});
    return;
  }
  const amount = Math.round(amountRaw);
  const note = sanitizeText(req.body?.note, 180) || (amount > 0 ? 'Budget allocation' : 'Budget adjustment');

  const item = db
    .prepare('SELECT * FROM wishlist_items WHERE id = ? AND user_id = ?')
    .get(id, userId) as
    | {id: number; target_price_idr: number; allocated_budget_idr: number; status: string}
    | undefined;
  if (!item) {
    res.status(404).json({error: 'Wishlist item not found.'});
    return;
  }

  const nextAllocated = Math.max(0, item.allocated_budget_idr + amount);
  const nextStatus =
    item.status === 'purchased' ? 'purchased' : nextAllocated >= item.target_price_idr ? 'ready' : 'saving';

  const tx = db.transaction(() => {
    db.prepare('UPDATE wishlist_items SET allocated_budget_idr = ?, status = ? WHERE id = ? AND user_id = ?').run(
      nextAllocated,
      nextStatus,
      id,
      userId
    );
    const allocInfo = db
      .prepare(
        `INSERT INTO wishlist_allocations (user_id, wishlist_item_id, amount_idr, note, allocated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(userId, id, amount, note, todayDateString());

    return {
      item: db.prepare('SELECT * FROM wishlist_items WHERE id = ?').get(id),
      allocation: db.prepare('SELECT * FROM wishlist_allocations WHERE id = ?').get(allocInfo.lastInsertRowid),
    };
  });

  res.json(tx());
});

app.post('/api/wishlist/:id/purchase', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid wishlist item id.'});
    return;
  }
  const item = db
    .prepare('SELECT * FROM wishlist_items WHERE id = ? AND user_id = ?')
    .get(id, userId) as
    | {id: number; name: string; category: string; target_price_idr: number; merchant: string}
    | undefined;
  if (!item) {
    res.status(404).json({error: 'Wishlist item not found.'});
    return;
  }

  const amount = toSafePositiveInt(req.body?.amount_idr ?? item.target_price_idr, false) ?? item.target_price_idr;
  const initialPaid = toSafePositiveInt(req.body?.initial_payment_idr ?? amount, true) ?? amount;
  const paymentDate = isValidDateString(req.body?.payment_date) ? req.body.payment_date : todayDateString();
  const paymentMethod = sanitizeText(req.body?.payment_method, 60) || 'BCA Transfer';
  const referenceCode = sanitizeText(req.body?.reference_code, 60);
  const notes = sanitizeText(req.body?.notes, 300) || 'Purchased from wishlist budget';
  const fundingAccountId =
    req.body?.funding_account_id !== undefined && req.body?.funding_account_id !== null
      ? toSafePositiveInt(req.body.funding_account_id, false)
      : null;
  let borrowedFromName = sanitizeText(req.body?.borrowed_from_name, 100);
  if (fundingAccountId && !borrowedFromName) {
    const acct = db
      .prepare('SELECT name FROM funding_accounts WHERE id = ? AND user_id = ?')
      .get(fundingAccountId, userId) as {name: string} | undefined;
    if (acct) borrowedFromName = acct.name;
  }

  const tx = db.transaction(() => {
    db.prepare("UPDATE wishlist_items SET status = 'purchased' WHERE id = ? AND user_id = ?").run(id, userId);

    let purchaseId: number | null = null;
    if (borrowedFromName) {
      const purchaseInfo = db
        .prepare(
          `INSERT INTO product_purchases
            (user_id, product_name, category, merchant, total_price_idr, funding_account_id, borrowed_from_name, purchase_date, wishlist_item_id, status, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'paying', ?)`
        )
        .run(
          userId,
          item.name,
          item.category,
          item.merchant,
          amount,
          fundingAccountId,
          borrowedFromName,
          paymentDate,
          item.id,
          notes
        );
      purchaseId = Number(purchaseInfo.lastInsertRowid);
    }

    let payRowId: number | bigint | null = null;
    if (initialPaid > 0) {
      const payInfo = db
        .prepare(
          `INSERT INTO payment_records
            (user_id, product_name, category, amount_idr, payment_date, payment_method, merchant, reference_code, payment_type, status, wishlist_item_id, product_purchase_id, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?)`
        )
        .run(
          userId,
          item.name,
          item.category,
          initialPaid,
          paymentDate,
          paymentMethod,
          item.merchant,
          referenceCode,
          initialPaid < amount ? 'deposit' : 'full',
          item.id,
          purchaseId,
          notes
        );
      payRowId = payInfo.lastInsertRowid;
    }

    if (purchaseId !== null) {
      recalculatePurchaseStatus(purchaseId);
    }

    return {
      item: db.prepare('SELECT * FROM wishlist_items WHERE id = ?').get(id),
      purchase: purchaseId ? db.prepare('SELECT * FROM product_purchases WHERE id = ?').get(purchaseId) : null,
      payment: payRowId ? db.prepare('SELECT * FROM payment_records WHERE id = ?').get(payRowId) : null,
    };
  });

  res.json(tx());
});

app.delete('/api/wishlist/:id', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid wishlist item id.'});
    return;
  }
  const result = db.prepare('DELETE FROM wishlist_items WHERE id = ? AND user_id = ?').run(id, userId);
  if (result.changes === 0) {
    res.status(404).json({error: 'Wishlist item not found.'});
    return;
  }
  res.json({deleted: true, id});
});

// Funding Accounts CRUD
app.post('/api/funding-accounts', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const name = sanitizeText(req.body?.name, 100);
  const accountType = req.body?.account_type ?? 'savings';
  const notes = sanitizeText(req.body?.notes, 200);

  if (!name) {
    res.status(400).json({error: 'Account name is required.'});
    return;
  }
  if (!['savings', 'credit_card', 'paylater', 'personal_loan', 'other'].includes(accountType)) {
    res.status(400).json({error: 'Invalid account_type.'});
    return;
  }

  const existing = db
    .prepare('SELECT * FROM funding_accounts WHERE user_id = ? AND LOWER(name) = LOWER(?)')
    .get(userId, name);
  if (existing) {
    res.status(409).json({error: 'A funding account with that name already exists.'});
    return;
  }

  const info = db
    .prepare('INSERT INTO funding_accounts (user_id, name, account_type, notes) VALUES (?, ?, ?, ?)')
    .run(userId, name, accountType, notes);
  res.status(201).json(db.prepare('SELECT * FROM funding_accounts WHERE id = ?').get(info.lastInsertRowid));
});

app.delete('/api/funding-accounts/:id', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid account id.'});
    return;
  }
  const result = db.prepare('DELETE FROM funding_accounts WHERE id = ? AND user_id = ?').run(id, userId);
  if (result.changes === 0) {
    res.status(404).json({error: 'Funding account not found.'});
    return;
  }
  res.json({deleted: true, id});
});

// Product Purchases (Borrowed Source + Multi-Payment Payoff Tracking)
app.post('/api/purchases', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const productName = sanitizeText(req.body?.product_name, 140);
  const category = sanitizeText(req.body?.category, 60) || 'Tech & Gear';
  const merchant = sanitizeText(req.body?.merchant, 100);
  const totalPriceIdr = toSafePositiveInt(req.body?.total_price_idr, false);
  const purchaseDate = isValidDateString(req.body?.purchase_date) ? req.body.purchase_date : todayDateString();
  const dueDate = isValidDateString(req.body?.due_date) ? req.body.due_date : null;
  const wishlistItemId =
    req.body?.wishlist_item_id !== undefined && req.body?.wishlist_item_id !== null && req.body?.wishlist_item_id !== ''
      ? toSafePositiveInt(req.body.wishlist_item_id, false)
      : null;
  const notes = sanitizeText(req.body?.notes, 300);

  let fundingAccountId =
    req.body?.funding_account_id !== undefined && req.body?.funding_account_id !== null && req.body?.funding_account_id !== ''
      ? toSafePositiveInt(req.body.funding_account_id, false)
      : null;
  let borrowedFromName = sanitizeText(req.body?.borrowed_from_name, 100);

  if (fundingAccountId) {
    const acct = db
      .prepare('SELECT id, name FROM funding_accounts WHERE id = ? AND user_id = ?')
      .get(fundingAccountId, userId) as {id: number; name: string} | undefined;
    if (!acct) {
      res.status(400).json({error: 'Selected funding account does not exist.'});
      return;
    }
    borrowedFromName = acct.name;
  }

  if (!productName || totalPriceIdr === null || !borrowedFromName) {
    res.status(400).json({error: 'Product name, positive total price, and borrowed funding account are required.'});
    return;
  }

  const initialPaymentIdr = toSafePositiveInt(req.body?.initial_payment_idr ?? 0, true) ?? 0;
  const initialMethod = sanitizeText(req.body?.initial_payment_method, 60) || 'BCA Transfer';
  const initialRef = sanitizeText(req.body?.initial_reference_code, 60);

  const tx = db.transaction(() => {
    if (!fundingAccountId) {
      const existingAcct = db
        .prepare('SELECT id, name FROM funding_accounts WHERE user_id = ? AND LOWER(name) = LOWER(?)')
        .get(userId, borrowedFromName) as {id: number; name: string} | undefined;
      if (existingAcct) {
        fundingAccountId = existingAcct.id;
        borrowedFromName = existingAcct.name;
      } else {
        const acctInfo = db
          .prepare("INSERT INTO funding_accounts (user_id, name, account_type, notes) VALUES (?, ?, 'other', '')")
          .run(userId, borrowedFromName);
        fundingAccountId = Number(acctInfo.lastInsertRowid);
      }
    }

    const info = db
      .prepare(
        `INSERT INTO product_purchases
          (user_id, product_name, category, merchant, total_price_idr, funding_account_id, borrowed_from_name, purchase_date, due_date, wishlist_item_id, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'paying', ?)`
      )
      .run(
        userId,
        productName,
        category,
        merchant,
        totalPriceIdr,
        fundingAccountId,
        borrowedFromName,
        purchaseDate,
        dueDate,
        wishlistItemId,
        notes
      );

    const purchaseId = Number(info.lastInsertRowid);

    if (wishlistItemId) {
      db.prepare("UPDATE wishlist_items SET status = 'purchased' WHERE id = ? AND user_id = ?").run(
        wishlistItemId,
        userId
      );
    }

    if (initialPaymentIdr > 0) {
      db.prepare(
        `INSERT INTO payment_records
          (user_id, product_name, category, amount_idr, payment_date, payment_method, merchant, reference_code, payment_type, status, wishlist_item_id, product_purchase_id, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?)`
      ).run(
        userId,
        productName,
        category,
        initialPaymentIdr,
        purchaseDate,
        initialMethod,
        merchant,
        initialRef,
        initialPaymentIdr >= totalPriceIdr ? 'full' : 'deposit',
        wishlistItemId,
        purchaseId,
        `Initial payment toward ${borrowedFromName}`
      );
    }

    recalculatePurchaseStatus(purchaseId);
    return db.prepare('SELECT * FROM product_purchases WHERE id = ?').get(purchaseId);
  });

  res.status(201).json(tx());
});

app.put('/api/purchases/:id', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid purchase id.'});
    return;
  }
  const existing = db
    .prepare('SELECT * FROM product_purchases WHERE id = ? AND user_id = ?')
    .get(id, userId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({error: 'Product purchase not found.'});
    return;
  }

  const productName =
    req.body?.product_name !== undefined ? sanitizeText(req.body.product_name, 140) : String(existing.product_name);
  const category =
    req.body?.category !== undefined ? sanitizeText(req.body.category, 60) : String(existing.category);
  const merchant =
    req.body?.merchant !== undefined ? sanitizeText(req.body.merchant, 100) : String(existing.merchant);
  const totalPriceIdr =
    req.body?.total_price_idr !== undefined
      ? toSafePositiveInt(req.body.total_price_idr, false)
      : Number(existing.total_price_idr);
  const purchaseDate =
    req.body?.purchase_date !== undefined ? req.body.purchase_date : String(existing.purchase_date);
  const dueDate =
    req.body?.due_date === null || req.body?.due_date === ''
      ? null
      : req.body?.due_date !== undefined
      ? isValidDateString(req.body.due_date)
        ? req.body.due_date
        : null
      : (existing.due_date as string | null);
  const notes = req.body?.notes !== undefined ? sanitizeText(req.body.notes, 300) : String(existing.notes);

  let fundingAccountId =
    req.body?.funding_account_id !== undefined
      ? req.body.funding_account_id
        ? toSafePositiveInt(req.body.funding_account_id, false)
        : null
      : (existing.funding_account_id as number | null);
  let borrowedFromName =
    req.body?.borrowed_from_name !== undefined
      ? sanitizeText(req.body.borrowed_from_name, 100)
      : String(existing.borrowed_from_name);

  if (fundingAccountId) {
    const acct = db
      .prepare('SELECT name FROM funding_accounts WHERE id = ? AND user_id = ?')
      .get(fundingAccountId, userId) as {name: string} | undefined;
    if (acct) borrowedFromName = acct.name;
  }

  if (!productName || totalPriceIdr === null || !borrowedFromName || !isValidDateString(purchaseDate)) {
    res.status(400).json({error: 'Invalid purchase update payload.'});
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE product_purchases
       SET product_name = ?, category = ?, merchant = ?, total_price_idr = ?,
           funding_account_id = ?, borrowed_from_name = ?, purchase_date = ?, due_date = ?, notes = ?
       WHERE id = ? AND user_id = ?`
    ).run(
      productName,
      category,
      merchant,
      totalPriceIdr,
      fundingAccountId,
      borrowedFromName,
      purchaseDate,
      dueDate,
      notes,
      id,
      userId
    );
    recalculatePurchaseStatus(id);
    return db.prepare('SELECT * FROM product_purchases WHERE id = ?').get(id);
  });

  res.json(tx());
});

app.post('/api/purchases/:id/payments', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const purchaseId = toSafePositiveInt(req.params.id);
  if (purchaseId === null) {
    res.status(400).json({error: 'Invalid purchase id.'});
    return;
  }
  const purchase = db
    .prepare('SELECT * FROM product_purchases WHERE id = ? AND user_id = ?')
    .get(purchaseId, userId) as
    | {
        id: number;
        product_name: string;
        category: string;
        merchant: string;
        borrowed_from_name: string;
        wishlist_item_id: number | null;
      }
    | undefined;
  if (!purchase) {
    res.status(404).json({error: 'Product purchase not found.'});
    return;
  }

  const amountIdr = toSafePositiveInt(req.body?.amount_idr, false);
  const paymentDate = isValidDateString(req.body?.payment_date) ? req.body.payment_date : todayDateString();
  const paymentMethod = sanitizeText(req.body?.payment_method, 60) || 'BCA Transfer';
  const referenceCode = sanitizeText(req.body?.reference_code, 60);
  const paymentType = req.body?.payment_type ?? 'installment';
  const status = req.body?.status ?? 'paid';
  const notes =
    sanitizeText(req.body?.notes, 300) || `Repayment to ${purchase.borrowed_from_name}`;

  if (amountIdr === null) {
    res.status(400).json({error: 'Positive payment amount in IDR is required.'});
    return;
  }
  if (!['full', 'installment', 'deposit', 'subscription'].includes(paymentType)) {
    res.status(400).json({error: 'Invalid payment_type.'});
    return;
  }
  if (!['paid', 'pending'].includes(status)) {
    res.status(400).json({error: 'Invalid status.'});
    return;
  }

  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO payment_records
          (user_id, product_name, category, amount_idr, payment_date, payment_method, merchant, reference_code, payment_type, status, wishlist_item_id, product_purchase_id, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        userId,
        purchase.product_name,
        purchase.category,
        amountIdr,
        paymentDate,
        paymentMethod,
        purchase.merchant,
        referenceCode,
        paymentType,
        status,
        purchase.wishlist_item_id,
        purchaseId,
        notes
      );

    recalculatePurchaseStatus(purchaseId);

    return {
      purchase: db.prepare('SELECT * FROM product_purchases WHERE id = ?').get(purchaseId),
      payment: db.prepare('SELECT * FROM payment_records WHERE id = ?').get(info.lastInsertRowid),
    };
  });

  res.status(201).json(tx());
});

app.delete('/api/purchases/:id', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid purchase id.'});
    return;
  }
  const result = db.prepare('DELETE FROM product_purchases WHERE id = ? AND user_id = ?').run(id, userId);
  if (result.changes === 0) {
    res.status(404).json({error: 'Product purchase not found.'});
    return;
  }
  res.json({deleted: true, id});
});

// Payment Records CRUD
app.post('/api/payments', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const productName = sanitizeText(req.body?.product_name, 140);
  const category = sanitizeText(req.body?.category, 60) || 'Product Purchase';
  const amountIdr = toSafePositiveInt(req.body?.amount_idr, false);
  const paymentDate = req.body?.payment_date;
  const paymentMethod = sanitizeText(req.body?.payment_method, 60) || 'BCA Transfer';
  const merchant = sanitizeText(req.body?.merchant, 100);
  const referenceCode = sanitizeText(req.body?.reference_code, 60);
  const paymentType = req.body?.payment_type ?? 'full';
  const status = req.body?.status ?? 'paid';
  const wishlistItemId =
    req.body?.wishlist_item_id !== undefined && req.body?.wishlist_item_id !== null
      ? toSafePositiveInt(req.body.wishlist_item_id, false)
      : null;
  const productPurchaseId =
    req.body?.product_purchase_id !== undefined && req.body?.product_purchase_id !== null && req.body?.product_purchase_id !== ''
      ? toSafePositiveInt(req.body.product_purchase_id, false)
      : null;
  const notes = sanitizeText(req.body?.notes, 300);

  if (!productName || amountIdr === null || !isValidDateString(paymentDate)) {
    res.status(400).json({error: 'Product name, positive amount_idr, and valid payment_date are required.'});
    return;
  }
  if (!['full', 'installment', 'deposit', 'subscription'].includes(paymentType)) {
    res.status(400).json({error: 'Invalid payment_type.'});
    return;
  }
  if (!['paid', 'pending'].includes(status)) {
    res.status(400).json({error: 'Invalid status.'});
    return;
  }

  if (productPurchaseId) {
    const ownedPurchase = db
      .prepare('SELECT id FROM product_purchases WHERE id = ? AND user_id = ?')
      .get(productPurchaseId, userId);
    if (!ownedPurchase) {
      res.status(404).json({error: 'Linked purchase not found.'});
      return;
    }
  }

  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO payment_records
          (user_id, product_name, category, amount_idr, payment_date, payment_method, merchant, reference_code, payment_type, status, wishlist_item_id, product_purchase_id, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        userId,
        productName,
        category,
        amountIdr,
        paymentDate,
        paymentMethod,
        merchant,
        referenceCode,
        paymentType,
        status,
        wishlistItemId,
        productPurchaseId,
        notes
      );

    if (productPurchaseId) {
      recalculatePurchaseStatus(productPurchaseId);
    }

    return db.prepare('SELECT * FROM payment_records WHERE id = ?').get(info.lastInsertRowid);
  });

  res.status(201).json(tx());
});

app.put('/api/payments/:id', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid payment id.'});
    return;
  }
  const existing = db
    .prepare('SELECT * FROM payment_records WHERE id = ? AND user_id = ?')
    .get(id, userId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({error: 'Payment record not found.'});
    return;
  }

  const productName =
    req.body?.product_name !== undefined ? sanitizeText(req.body.product_name, 140) : String(existing.product_name);
  const category = req.body?.category !== undefined ? sanitizeText(req.body.category, 60) : String(existing.category);
  const amountIdr =
    req.body?.amount_idr !== undefined ? toSafePositiveInt(req.body.amount_idr, false) : Number(existing.amount_idr);
  const paymentDate = req.body?.payment_date ?? existing.payment_date;
  const paymentMethod =
    req.body?.payment_method !== undefined ? sanitizeText(req.body.payment_method, 60) : String(existing.payment_method);
  const merchant = req.body?.merchant !== undefined ? sanitizeText(req.body.merchant, 100) : String(existing.merchant);
  const referenceCode =
    req.body?.reference_code !== undefined ? sanitizeText(req.body.reference_code, 60) : String(existing.reference_code);
  const paymentType = req.body?.payment_type ?? existing.payment_type;
  const status = req.body?.status ?? existing.status;
  const notes = req.body?.notes !== undefined ? sanitizeText(req.body.notes, 300) : String(existing.notes);

  if (
    !productName ||
    amountIdr === null ||
    !isValidDateString(paymentDate) ||
    !['full', 'installment', 'deposit', 'subscription'].includes(String(paymentType)) ||
    !['paid', 'pending'].includes(String(status))
  ) {
    res.status(400).json({error: 'Invalid payment update payload.'});
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE payment_records
       SET product_name = ?, category = ?, amount_idr = ?, payment_date = ?, payment_method = ?,
           merchant = ?, reference_code = ?, payment_type = ?, status = ?, notes = ?
       WHERE id = ? AND user_id = ?`
    ).run(
      productName,
      category,
      amountIdr,
      paymentDate,
      paymentMethod,
      merchant,
      referenceCode,
      paymentType,
      status,
      notes,
      id,
      userId
    );

    if (existing.product_purchase_id) {
      recalculatePurchaseStatus(Number(existing.product_purchase_id));
    }
    return db.prepare('SELECT * FROM payment_records WHERE id = ?').get(id);
  });

  res.json(tx());
});

app.delete('/api/payments/:id', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.userId!;
  const id = toSafePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({error: 'Invalid payment id.'});
    return;
  }
  const existing = db
    .prepare('SELECT product_purchase_id FROM payment_records WHERE id = ? AND user_id = ?')
    .get(id, userId) as {product_purchase_id: number | null} | undefined;
  if (!existing) {
    res.status(404).json({error: 'Payment record not found.'});
    return;
  }

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM payment_records WHERE id = ? AND user_id = ?').run(id, userId);
    if (existing.product_purchase_id) {
      recalculatePurchaseStatus(existing.product_purchase_id);
    }
  });
  tx();

  res.json({deleted: true, id});
});

app.use('/api', (_req, res) => {
  res.status(404).json({error: 'API route not found.'});
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve('dist/index.html'));
  const httpServer = http.createServer(app);

  if (!isProd) {
    const {createServer: createViteServer} = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : true,
        ws: {server: httpServer},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve('dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Kova server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Kova server:', err);
  process.exit(1);
});
