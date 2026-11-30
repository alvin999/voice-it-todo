import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { handle } from 'hono/cloudflare-pages';

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  run(): Promise<{ meta: { changes?: number } }>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>;
}

type Bindings = {
  DB: D1Database;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  JWT_SECRET?: string;
  APP_ORIGIN?: string;
  ALLOWED_ORIGINS?: string;
};

type AppContext = Context<{ Bindings: Bindings }>;

interface UserRow {
  id: string;
  google_sub: string;
  email: string;
  name: string;
  avatar_url: string;
  created_at: string;
  updated_at: string;
}

interface TodoRow {
  id: string;
  user_id: string;
  title: string;
  context_note: string;
  transcript: string;
  tags: string;
  icon: string;
  completed: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

interface TodoDTO {
  id: string;
  title: string;
  contextNote: string;
  transcript: string;
  tags: string[];
  icon?: string;
  completed: boolean;
  order: number;
  createdAt: string;
  updatedAt: string;
}

interface JwtClaims {
  sub: string;
  jti: string;
  iss: string;
  aud: string;
  iat: number;
  exp: number;
}

class HttpError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 429 | 500;
  constructor(status: HttpError['status'], message: string) {
    super(message);
    this.status = status;
  }
}

const AUTH_COOKIE_NAME = 'voiceit_auth';
const OAUTH_STATE_COOKIE = 'voiceit_oauth_state';
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 天
const JWT_ISSUER = 'voice-it-todo';
const JWT_AUDIENCE = 'voice-it-todo-web';
const MIN_JWT_SECRET_BYTES = 32;

const MAX_BODY_BYTES_DEFAULT = 64 * 1024;
const MAX_BODY_BYTES_SYNC = 512 * 1024;
const MAX_TITLE_LENGTH = 200;
const MAX_CONTEXT_LENGTH = 5000;
const MAX_TRANSCRIPT_LENGTH = 10000;
const MAX_TAGS_COUNT = 6;
const MAX_TAG_LENGTH = 40;
const MAX_ICON_LENGTH = 40;
const MAX_SYNC_ITEMS = 200;
const MAX_REORDER_ITEMS = 500;

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;
const SAFE_ICON_REGEX = /^[a-z0-9-]{0,40}$/;

let revokedTableReady = false;

// 輕量級記憶體滑動視窗速率限制（同一 Isolate 內有效；建議生產環境搭配 Cloudflare Rate Limiting Rule）
const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  if (rateLimitBuckets.size > 5000) {
    for (const [k, v] of rateLimitBuckets.entries()) {
      if (v.resetAt <= now) rateLimitBuckets.delete(k);
    }
  }
  const entry = rateLimitBuckets.get(key);
  if (!entry || entry.resetAt <= now) {
    rateLimitBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= limit) {
    return false;
  }
  entry.count += 1;
  return true;
}

function getClientIp(c: AppContext): string {
  return (
    c.req.header('CF-Connecting-IP')?.trim() ||
    c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): Uint8Array<ArrayBuffer> {
  const padded =
    input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function timingSafeEqualStrings(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const viewA = new Uint8Array(hashA);
  const viewB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < viewA.length; i += 1) {
    diff |= viewA[i] ^ viewB[i];
  }
  return diff === 0 && a.length === b.length;
}

function isJwtSecretStrong(secret: string | undefined): secret is string {
  if (!secret) return false;
  return new TextEncoder().encode(secret).length >= MIN_JWT_SECRET_BYTES;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

async function ensureRevokedTokensTable(db: D1Database): Promise<void> {
  if (revokedTableReady) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS revoked_tokens (
         jti TEXT PRIMARY KEY,
         expires_at INTEGER NOT NULL
       )`
    )
    .run();
  revokedTableReady = true;
}

async function signJwt(userId: string, secret: string): Promise<string> {
  if (!isJwtSecretStrong(secret)) {
    throw new HttpError(500, '伺服器 JWT_SECRET 強度不足（至少需 32 bytes）');
  }
  const now = Math.floor(Date.now() / 1000);
  const header = toBase64Url(
    new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  );
  const claims: JwtClaims = {
    sub: userId,
    jti: crypto.randomUUID(),
    iss: JWT_ISSUER,
    aud: JWT_AUDIENCE,
    iat: now,
    exp: now + SESSION_MAX_AGE_SECONDS,
  };
  const payload = toBase64Url(new TextEncoder().encode(JSON.stringify(claims)));
  const data = `${header}.${payload}`;
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return `${data}.${toBase64Url(new Uint8Array(sig))}`;
}

async function verifyJwt(
  token: string,
  secret: string,
  db: D1Database
): Promise<JwtClaims | null> {
  if (!isJwtSecretStrong(secret)) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, signaturePart] = parts;

  try {
    const headerObj = JSON.parse(
      new TextDecoder().decode(fromBase64Url(headerPart))
    ) as { alg?: unknown; typ?: unknown };
    if (headerObj.alg !== 'HS256' || headerObj.typ !== 'JWT') {
      return null;
    }

    const key = await importHmacKey(secret);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      fromBase64Url(signaturePart),
      new TextEncoder().encode(`${headerPart}.${payloadPart}`)
    );
    if (!valid) return null;

    const decoded = JSON.parse(
      new TextDecoder().decode(fromBase64Url(payloadPart))
    ) as Partial<JwtClaims>;
    const now = Math.floor(Date.now() / 1000);

    if (
      typeof decoded.sub !== 'string' ||
      !decoded.sub ||
      typeof decoded.jti !== 'string' ||
      !decoded.jti ||
      decoded.iss !== JWT_ISSUER ||
      decoded.aud !== JWT_AUDIENCE ||
      typeof decoded.iat !== 'number' ||
      typeof decoded.exp !== 'number' ||
      decoded.exp < now
    ) {
      return null;
    }

    await ensureRevokedTokensTable(db);
    const revoked = await db
      .prepare('SELECT jti FROM revoked_tokens WHERE jti = ?')
      .bind(decoded.jti)
      .first<{ jti: string }>();
    if (revoked) return null;

    return decoded as JwtClaims;
  } catch {
    return null;
  }
}

async function revokeJwt(claims: JwtClaims, db: D1Database): Promise<void> {
  await ensureRevokedTokensTable(db);
  const now = Math.floor(Date.now() / 1000);
  await db.batch([
    db
      .prepare('INSERT OR IGNORE INTO revoked_tokens (jti, expires_at) VALUES (?, ?)')
      .bind(claims.jti, claims.exp),
    db.prepare('DELETE FROM revoked_tokens WHERE expires_at < ?').bind(now),
  ]);
}

function serializeRow(row: TodoRow): TodoDTO {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.tags);
    if (Array.isArray(parsed)) {
      tags = parsed.filter((t): t is string => typeof t === 'string');
    }
  } catch {
    tags = [];
  }

  return {
    id: row.id,
    title: row.title,
    contextNote: row.context_note,
    transcript: row.transcript,
    tags,
    icon: row.icon || undefined,
    completed: row.completed === 1,
    order: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isHttpsRequest(reqUrl: string): boolean {
  try {
    return new URL(reqUrl).protocol === 'https:';
  } catch {
    return true;
  }
}

function getAllowedOrigins(c: AppContext): Set<string> {
  const allowed = new Set<string>();
  const envOrigins = [c.env.APP_ORIGIN, ...(c.env.ALLOWED_ORIGINS?.split(',') ?? [])];
  for (const raw of envOrigins) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    try {
      allowed.add(new URL(trimmed).origin);
    } catch {
      // 忽略無效設定
    }
  }

  if (allowed.size === 0) {
    try {
      const reqUrl = new URL(c.req.url);
      const isLocal =
        reqUrl.hostname === 'localhost' ||
        reqUrl.hostname === '127.0.0.1' ||
        reqUrl.hostname === '[::1]';
      if (reqUrl.protocol === 'https:' || isLocal) {
        allowed.add(reqUrl.origin);
      }
    } catch {
      // 忽略解析失敗
    }
  }

  return allowed;
}

function resolveTrustedOrigin(c: AppContext): string {
  if (c.env.APP_ORIGIN) {
    return new URL(c.env.APP_ORIGIN.trim()).origin;
  }
  const reqOrigin = new URL(c.req.url).origin;
  const allowed = getAllowedOrigins(c);
  if (!allowed.has(reqOrigin)) {
    throw new HttpError(403, '不允許的來源網域');
  }
  return reqOrigin;
}

async function getAuthenticatedClaims(c: AppContext): Promise<JwtClaims | null> {
  const secret = c.env.JWT_SECRET;
  if (!isJwtSecretStrong(secret)) return null;
  const token = getCookie(c, AUTH_COOKIE_NAME);
  if (!token) return null;
  return verifyJwt(token, secret, c.env.DB);
}

async function getAuthenticatedUserId(c: AppContext): Promise<string | null> {
  const claims = await getAuthenticatedClaims(c);
  return claims?.sub ?? null;
}

async function readJsonBody<T>(c: AppContext, maxBytes = MAX_BODY_BYTES_DEFAULT): Promise<T> {
  const contentType = c.req.header('Content-Type')?.toLowerCase() ?? '';
  if (!contentType.includes('application/json')) {
    throw new HttpError(415, 'Content-Type 必須為 application/json');
  }

  const contentLength = Number(c.req.header('Content-Length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new HttpError(413, '請求資料大小超過上限');
  }

  const rawText = await c.req.text();
  if (new TextEncoder().encode(rawText).length > maxBytes) {
    throw new HttpError(413, '請求資料大小超過上限');
  }

  try {
    const parsed = JSON.parse(rawText) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new HttpError(400, 'JSON 格式必須為物件');
    }
    return parsed as T;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, '無效的 JSON 格式');
  }
}

function validateTags(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    throw new HttpError(400, 'tags 必須為字串陣列');
  }
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') {
      throw new HttpError(400, 'tags 元素必須為字串');
    }
    const cleaned = item.trim();
    if (!cleaned) continue;
    if (cleaned.length > MAX_TAG_LENGTH) {
      throw new HttpError(400, `標籤長度不可超過 ${MAX_TAG_LENGTH} 字元`);
    }
    result.push(cleaned);
    if (result.length >= MAX_TAGS_COUNT) break;
  }
  return result;
}

function validateOptionalText(raw: unknown, fieldName: string, maxLen: number): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') {
    throw new HttpError(400, `${fieldName} 必須為字串`);
  }
  const trimmed = raw.trim();
  if (trimmed.length > maxLen) {
    throw new HttpError(400, `${fieldName} 長度不可超過 ${maxLen} 字元`);
  }
  return trimmed;
}

function validateIcon(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') {
    throw new HttpError(400, 'icon 必須為字串');
  }
  const trimmed = raw.trim();
  if (trimmed.length > MAX_ICON_LENGTH || !SAFE_ICON_REGEX.test(trimmed)) {
    throw new HttpError(400, 'icon 格式無效');
  }
  return trimmed;
}

function validateSafeId(raw: unknown, fieldName = 'id'): string {
  if (typeof raw !== 'string' || !SAFE_ID_REGEX.test(raw.trim())) {
    throw new HttpError(400, `${fieldName} 格式無效`);
  }
  return raw.trim();
}

const app = new Hono<{ Bindings: Bindings }>().basePath('/api');

app.onError((err, c) => {
  if (err instanceof HttpError) {
    return c.json({ error: err.message }, err.status);
  }
  console.error('[API Error]', err instanceof Error ? err.message : 'Unknown error');
  return c.json({ error: '伺服器發生預期外錯誤，請稍後再試' }, 500);
});

// 全站 API 安全標頭與基本速率限制
app.use('*', async (c, next) => {
  const ip = getClientIp(c);
  const isAuthRoute = c.req.path.startsWith('/api/auth/');
  const allowed = checkRateLimit(
    `${ip}:${isAuthRoute ? 'auth' : 'api'}`,
    isAuthRoute ? 30 : 120,
    60_000
  );
  if (!allowed) {
    return c.json({ error: '請求過於頻繁，請稍後再試' }, 429);
  }

  // CSRF 防護：狀態變更請求必須通過 Origin / Referer 驗證
  const method = c.req.method.toUpperCase();
  if (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
    const allowedOrigins = getAllowedOrigins(c);
    const originHeader = c.req.header('Origin')?.trim();
    const refererHeader = c.req.header('Referer')?.trim();

    let requestOrigin: string | null = null;
    if (originHeader) {
      requestOrigin = originHeader;
    } else if (refererHeader) {
      try {
        requestOrigin = new URL(refererHeader).origin;
      } catch {
        requestOrigin = null;
      }
    }

    if (!requestOrigin || !allowedOrigins.has(requestOrigin)) {
      return c.json({ error: 'CSRF 驗證失敗：不允許的請求來源' }, 403);
    }

    // 阻擋跨站簡單表單提交（例如表單 POST /api/auth/logout）
    const ct = c.req.header('Content-Type')?.toLowerCase() ?? '';
    if (
      ct.includes('application/x-www-form-urlencoded') ||
      ct.includes('multipart/form-data') ||
      ct.includes('text/plain')
    ) {
      return c.json({ error: '不允許的 Content-Type' }, 415);
    }
  }

  await next();

  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Cache-Control', 'no-store');
  c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
});

app.get('/health', (c) => {
  return c.json({
    status: 'ok',
    runtime: 'cloudflare-pages-functions',
    oauthConfigured: Boolean(
      c.env.GOOGLE_CLIENT_ID &&
        c.env.GOOGLE_CLIENT_SECRET &&
        isJwtSecretStrong(c.env.JWT_SECRET)
    ),
    timestamp: new Date().toISOString(),
  });
});

app.get('/auth/google', async (c) => {
  const clientId = c.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    return c.json({ error: '尚未設定 GOOGLE_CLIENT_ID 環境變數' }, 500);
  }

  const origin = resolveTrustedOrigin(c);
  const state = crypto.randomUUID();
  const codeVerifier = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(codeVerifier)
  );
  const codeChallenge = toBase64Url(new Uint8Array(digest));
  const redirectUri = `${origin}/api/auth/callback`;

  setCookie(
    c,
    OAUTH_STATE_COOKIE,
    JSON.stringify({ state, codeVerifier }),
    {
      httpOnly: true,
      secure: isHttpsRequest(c.req.url),
      sameSite: 'Lax',
      path: '/',
      maxAge: 600,
    }
  );

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid email profile');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('prompt', 'select_account');

  return c.redirect(authUrl.toString());
});

app.get('/auth/callback', async (c) => {
  const clientId = c.env.GOOGLE_CLIENT_ID;
  const clientSecret = c.env.GOOGLE_CLIENT_SECRET;
  const jwtSecret = c.env.JWT_SECRET;

  if (!clientId || !clientSecret || !isJwtSecretStrong(jwtSecret)) {
    return c.text('伺服器尚未完成 OAuth 或 JWT_SECRET 安全設定', 500);
  }

  const url = new URL(c.req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const savedCookie = getCookie(c, OAUTH_STATE_COOKIE);

  deleteCookie(c, OAUTH_STATE_COOKIE, { path: '/' });

  let savedState = '';
  let codeVerifier = '';
  if (savedCookie) {
    try {
      const parsed = JSON.parse(savedCookie) as {
        state?: unknown;
        codeVerifier?: unknown;
      };
      if (typeof parsed.state === 'string' && typeof parsed.codeVerifier === 'string') {
        savedState = parsed.state;
        codeVerifier = parsed.codeVerifier;
      }
    } catch {
      savedState = '';
    }
  }

  if (
    !code ||
    !state ||
    !savedState ||
    !codeVerifier ||
    !(await timingSafeEqualStrings(state, savedState))
  ) {
    return c.redirect('/?authError=invalid_state');
  }

  const origin = resolveTrustedOrigin(c);
  const redirectUri = `${origin}/api/auth/callback`;
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
      grant_type: 'authorization_code',
    }),
  });

  if (!tokenRes.ok) {
    return c.redirect('/?authError=token_exchange_failed');
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenData.access_token) {
    return c.redirect('/?authError=missing_access_token');
  }

  const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });

  if (!userRes.ok) {
    return c.redirect('/?authError=userinfo_failed');
  }

  const profile = (await userRes.json()) as {
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };

  if (!profile.sub || !profile.email || profile.email_verified !== true) {
    return c.redirect('/?authError=unverified_or_incomplete_profile');
  }

  const now = new Date().toISOString();
  const existingUser = await c.env.DB.prepare('SELECT id FROM users WHERE google_sub = ?')
    .bind(profile.sub)
    .first<{ id: string }>();

  let userId = existingUser?.id;
  if (userId) {
    await c.env.DB.prepare(
      'UPDATE users SET email = ?, name = ?, avatar_url = ?, updated_at = ? WHERE id = ?'
    )
      .bind(profile.email, profile.name ?? profile.email, profile.picture ?? '', now, userId)
      .run();
  } else {
    userId = crypto.randomUUID();
    await c.env.DB.prepare(
      `INSERT INTO users (id, google_sub, email, name, avatar_url, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        userId,
        profile.sub,
        profile.email,
        profile.name ?? profile.email,
        profile.picture ?? '',
        now,
        now
      )
      .run();
  }

  const jwt = await signJwt(userId, jwtSecret);
  setCookie(c, AUTH_COOKIE_NAME, jwt, {
    httpOnly: true,
    secure: isHttpsRequest(c.req.url),
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });

  return c.redirect('/');
});

app.get('/auth/me', async (c) => {
  const userId = await getAuthenticatedUserId(c);
  if (!userId) {
    return c.json({ user: null });
  }

  const user = await c.env.DB.prepare(
    'SELECT id, email, name, avatar_url FROM users WHERE id = ?'
  )
    .bind(userId)
    .first<Pick<UserRow, 'id' | 'email' | 'name' | 'avatar_url'>>();

  if (!user) {
    deleteCookie(c, AUTH_COOKIE_NAME, { path: '/' });
    return c.json({ user: null });
  }

  return c.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatar_url,
    },
  });
});

app.post('/auth/logout', async (c) => {
  const claims = await getAuthenticatedClaims(c);
  if (claims) {
    await revokeJwt(claims, c.env.DB);
  }
  deleteCookie(c, AUTH_COOKIE_NAME, { path: '/' });
  return c.json({ ok: true });
});

app.get('/todos', async (c) => {
  const userId = await getAuthenticatedUserId(c);
  if (!userId) {
    return c.json({ error: '請先登入 Google 帳號' }, 401);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT id, user_id, title, context_note, transcript, tags, icon, completed, sort_order, created_at, updated_at
     FROM todos
     WHERE user_id = ?
     ORDER BY sort_order ASC, created_at DESC`
  )
    .bind(userId)
    .all<TodoRow>();

  return c.json((results ?? []).map(serializeRow));
});

app.post('/todos', async (c) => {
  const userId = await getAuthenticatedUserId(c);
  if (!userId) {
    return c.json({ error: '請先登入 Google 帳號' }, 401);
  }

  const body = await readJsonBody<{
    id?: unknown;
    title?: unknown;
    contextNote?: unknown;
    transcript?: unknown;
    tags?: unknown;
    icon?: unknown;
  }>(c);

  const title = validateOptionalText(body.title, 'title', MAX_TITLE_LENGTH);
  if (!title) {
    return c.json({ error: '待辦事項標題不可為空' }, 400);
  }

  let id = body.id !== undefined ? validateSafeId(body.id) : crypto.randomUUID();
  // 防護 ID 碰撞探測：若 ID 已存在於資料庫且屬於他人，靜默重新配發 UUID；若屬於自己則回傳 409
  const existingRow = await c.env.DB.prepare('SELECT user_id FROM todos WHERE id = ?')
    .bind(id)
    .first<{ user_id: string }>();
  if (existingRow) {
    if (existingRow.user_id === userId) {
      return c.json({ error: '待辦事項已存在' }, 409);
    }
    id = crypto.randomUUID();
  }

  const contextNote = validateOptionalText(body.contextNote, 'contextNote', MAX_CONTEXT_LENGTH);
  const transcript = validateOptionalText(body.transcript, 'transcript', MAX_TRANSCRIPT_LENGTH);
  const tags = validateTags(body.tags);
  const icon = validateIcon(body.icon);
  const now = new Date().toISOString();

  const minRow = await c.env.DB.prepare(
    'SELECT COALESCE(MIN(sort_order), 1) AS min_order FROM todos WHERE user_id = ?'
  )
    .bind(userId)
    .first<{ min_order: number }>();

  const sortOrder = (minRow?.min_order ?? 1) - 1;

  await c.env.DB.prepare(
    `INSERT INTO todos (id, user_id, title, context_note, transcript, tags, icon, completed, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
  )
    .bind(
      id,
      userId,
      title,
      contextNote,
      transcript,
      JSON.stringify(tags),
      icon,
      sortOrder,
      now,
      now
    )
    .run();

  return c.json(
    {
      id,
      title,
      contextNote,
      transcript,
      tags,
      icon: icon || undefined,
      completed: false,
      order: sortOrder,
      createdAt: now,
      updatedAt: now,
    } satisfies TodoDTO,
    201
  );
});

app.put('/todos/:id', async (c) => {
  const userId = await getAuthenticatedUserId(c);
  if (!userId) {
    return c.json({ error: '請先登入 Google 帳號' }, 401);
  }

  const id = validateSafeId(c.req.param('id'));
  const existing = await c.env.DB.prepare(
    'SELECT * FROM todos WHERE id = ? AND user_id = ?'
  )
    .bind(id, userId)
    .first<TodoRow>();

  if (!existing) {
    return c.json({ error: '找不到該待辦事項' }, 404);
  }

  const body = await readJsonBody<{
    title?: unknown;
    contextNote?: unknown;
    transcript?: unknown;
    tags?: unknown;
    icon?: unknown;
    completed?: unknown;
  }>(c);

  const nextTitle =
    body.title !== undefined
      ? validateOptionalText(body.title, 'title', MAX_TITLE_LENGTH)
      : existing.title;
  if (!nextTitle) {
    return c.json({ error: '待辦事項標題不可為空' }, 400);
  }

  const nextContext =
    body.contextNote !== undefined
      ? validateOptionalText(body.contextNote, 'contextNote', MAX_CONTEXT_LENGTH)
      : existing.context_note;
  const nextTranscript =
    body.transcript !== undefined
      ? validateOptionalText(body.transcript, 'transcript', MAX_TRANSCRIPT_LENGTH)
      : existing.transcript;
  const nextTags =
    body.tags !== undefined ? JSON.stringify(validateTags(body.tags)) : existing.tags;
  const nextIcon = body.icon !== undefined ? validateIcon(body.icon) : existing.icon;

  if (body.completed !== undefined && typeof body.completed !== 'boolean') {
    return c.json({ error: 'completed 必須為布林值' }, 400);
  }
  const nextCompleted =
    body.completed !== undefined ? (body.completed ? 1 : 0) : existing.completed;
  const now = new Date().toISOString();

  await c.env.DB.prepare(
    `UPDATE todos
     SET title = ?, context_note = ?, transcript = ?, tags = ?, icon = ?, completed = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`
  )
    .bind(
      nextTitle,
      nextContext,
      nextTranscript,
      nextTags,
      nextIcon,
      nextCompleted,
      now,
      id,
      userId
    )
    .run();

  const updated = await c.env.DB.prepare(
    'SELECT * FROM todos WHERE id = ? AND user_id = ?'
  )
    .bind(id, userId)
    .first<TodoRow>();

  return c.json(serializeRow(updated!));
});

app.patch('/todos/:id/toggle', async (c) => {
  const userId = await getAuthenticatedUserId(c);
  if (!userId) {
    return c.json({ error: '請先登入 Google 帳號' }, 401);
  }

  const id = validateSafeId(c.req.param('id'));
  const existing = await c.env.DB.prepare(
    'SELECT * FROM todos WHERE id = ? AND user_id = ?'
  )
    .bind(id, userId)
    .first<TodoRow>();

  if (!existing) {
    return c.json({ error: '找不到該待辦事項' }, 404);
  }

  const nextCompleted = existing.completed === 1 ? 0 : 1;
  const now = new Date().toISOString();

  await c.env.DB.prepare(
    'UPDATE todos SET completed = ?, updated_at = ? WHERE id = ? AND user_id = ?'
  )
    .bind(nextCompleted, now, id, userId)
    .run();

  return c.json(
    serializeRow({
      ...existing,
      completed: nextCompleted,
      updated_at: now,
    })
  );
});

app.delete('/todos/:id', async (c) => {
  const userId = await getAuthenticatedUserId(c);
  if (!userId) {
    return c.json({ error: '請先登入 Google 帳號' }, 401);
  }

  const id = validateSafeId(c.req.param('id'));
  const result = await c.env.DB.prepare('DELETE FROM todos WHERE id = ? AND user_id = ?')
    .bind(id, userId)
    .run();

  if ((result.meta.changes ?? 0) === 0) {
    return c.json({ error: '找不到該待辦事項' }, 404);
  }

  return c.body(null, 204);
});

app.post('/todos/reorder', async (c) => {
  const userId = await getAuthenticatedUserId(c);
  if (!userId) {
    return c.json({ error: '請先登入 Google 帳號' }, 401);
  }

  const body = await readJsonBody<{ todoIds?: unknown }>(c);
  if (
    !Array.isArray(body.todoIds) ||
    body.todoIds.length === 0 ||
    body.todoIds.length > MAX_REORDER_ITEMS
  ) {
    return c.json({ error: 'todoIds 必須為 1 至 500 筆的陣列' }, 400);
  }

  const validatedIds = body.todoIds.map((rawId, idx) =>
    validateSafeId(rawId, `todoIds[${idx}]`)
  );

  const now = new Date().toISOString();
  const statements = validatedIds.map((id, index) =>
    c.env.DB.prepare(
      'UPDATE todos SET sort_order = ?, updated_at = ? WHERE id = ? AND user_id = ?'
    ).bind(index, now, id, userId)
  );

  await c.env.DB.batch(statements);
  return c.json({ ok: true });
});

app.post('/todos/sync', async (c) => {
  const userId = await getAuthenticatedUserId(c);
  if (!userId) {
    return c.json({ error: '請先登入 Google 帳號' }, 401);
  }

  const body = await readJsonBody<{ todos?: unknown }>(c, MAX_BODY_BYTES_SYNC);
  if (!Array.isArray(body.todos)) {
    return c.json({ error: 'todos 格式錯誤' }, 400);
  }

  const nowIso = new Date().toISOString();
  const statements = body.todos.slice(0, MAX_SYNC_ITEMS).map((rawItem, idx) => {
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      throw new HttpError(400, `todos[${idx}] 格式錯誤`);
    }
    const item = rawItem as Record<string, unknown>;
    const id = validateSafeId(item.id, `todos[${idx}].id`);
    const title = validateOptionalText(item.title, `todos[${idx}].title`, MAX_TITLE_LENGTH);
    if (!title) {
      throw new HttpError(400, `todos[${idx}].title 不可為空`);
    }
    const contextNote = validateOptionalText(
      item.contextNote,
      `todos[${idx}].contextNote`,
      MAX_CONTEXT_LENGTH
    );
    const transcript = validateOptionalText(
      item.transcript,
      `todos[${idx}].transcript`,
      MAX_TRANSCRIPT_LENGTH
    );
    const tags = validateTags(item.tags);
    const icon = validateIcon(item.icon);

    if (item.completed !== undefined && typeof item.completed !== 'boolean') {
      throw new HttpError(400, `todos[${idx}].completed 必須為布林值`);
    }
    const completed = item.completed ? 1 : 0;

    const order =
      typeof item.order === 'number' && Number.isFinite(item.order)
        ? Math.trunc(item.order)
        : idx;

    const createdAt =
      typeof item.createdAt === 'string' && item.createdAt.length <= 40
        ? item.createdAt
        : nowIso;
    const updatedAt =
      typeof item.updatedAt === 'string' && item.updatedAt.length <= 40
        ? item.updatedAt
        : nowIso;

    return c.env.DB.prepare(
      `INSERT INTO todos (id, user_id, title, context_note, transcript, tags, icon, completed, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         context_note = excluded.context_note,
         transcript = excluded.transcript,
         tags = excluded.tags,
         icon = excluded.icon,
         completed = excluded.completed,
         sort_order = excluded.sort_order,
         updated_at = excluded.updated_at
       WHERE todos.user_id = excluded.user_id`
    ).bind(
      id,
      userId,
      title,
      contextNote,
      transcript,
      JSON.stringify(tags),
      icon,
      completed,
      order,
      createdAt,
      updatedAt
    );
  });

  if (statements.length > 0) {
    await c.env.DB.batch(statements);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT * FROM todos WHERE user_id = ? ORDER BY sort_order ASC, created_at DESC`
  )
    .bind(userId)
    .all<TodoRow>();

  return c.json((results ?? []).map(serializeRow));
});

export const onRequest = handle(app);
