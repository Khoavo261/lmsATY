// Đăng nhập: mật khẩu, thêm mã OTP cho CEO / CFO. Phiên lưu trong cookie HttpOnly.
import { auditStmt } from './audit';
import {
  HttpError, bad, checkPasswordStrength, hashPassword, json, newId, now, randomDigits, randomToken, sha256, str, verifyPassword, type Env,
} from './lib';
import { activeRoles, loadOrg, ROLE_LABEL, type Me, type RoleGrant } from './perm';
import type { Ctx, Router } from './router';

const COOKIE = 'lms_session';
const SESSION_MS = 30 * 86400_000;
const OTP_MS = 10 * 60_000;
const FAIL_WINDOW = 15 * 60_000;
const FAIL_LIMIT = 10;
/** Vai trò phải nhập thêm mã OTP khi đăng nhập. */
const OTP_ROLES = new Set(['ceo', 'cfo']);

export const clientIp = (req: Request) => req.headers.get('CF-Connecting-IP') ?? '127.0.0.1';

function cookieHeader(token: string, maxAgeSec: number) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}
function readCookie(req: Request) {
  const m = (req.headers.get('Cookie') ?? '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{64})`));
  return m?.[1] ?? null;
}

async function tooManyFailures(env: Env, keys: string[]) {
  const since = now() - FAIL_WINDOW;
  for (const key of keys) {
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM login_failures WHERE key = ? AND at > ?').bind(key, since).first<{ n: number }>();
    if ((row?.n ?? 0) >= FAIL_LIMIT) return true;
  }
  return false;
}
const failStmts = (env: Env, keys: string[]) => keys.map((k) => env.DB.prepare('INSERT INTO login_failures (key, at) VALUES (?, ?)').bind(k, now()));

async function startSession(env: Env, userId: string, ip: string) {
  const token = randomToken();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, ip, created_at) VALUES (?,?,?,?,?)').bind(await sha256(token), userId, now() + SESSION_MS, ip, now()),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now()),
  ]);
  return cookieHeader(token, SESSION_MS / 1000);
}

/** Đọc người dùng từ cookie. null nếu chưa đăng nhập. */
export async function currentUser(req: Request, env: Env): Promise<Me | null> {
  const token = readCookie(req);
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT u.id, u.name, u.email, u.contract_end, u.must_change_password FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
  ).bind(await sha256(token), now()).first<{ id: string; name: string; email: string; contract_end: string | null; must_change_password: number }>();
  if (!row) return null;
  const roles = await env.DB.prepare('SELECT role, scope_type, scope_id FROM user_roles WHERE user_id = ?').bind(row.id).all<RoleGrant>();
  return { id: row.id, name: row.name, email: row.email, roles: activeRoles(roles.results, row.contract_end), org: await loadOrg(env), ip: clientIp(req), mustChange: !!row.must_change_password };
}

export function registerAuth(r: Router) {
  r.open('GET', '/api/setup', async ({ env }) => {
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>();
    return { needed: (row?.n ?? 0) === 0 };
  });

  // Lần đầu chạy: tạo tài khoản CEO. Có người dùng rồi thì đóng.
  r.open('POST', '/api/setup', async ({ env, body, ip }) => {
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>();
    if ((count?.n ?? 0) > 0) throw new HttpError(409, 'Hệ thống đã có tài khoản. Đăng nhập bằng tài khoản CEO.');
    const email = str(body.email, 'email', { max: 200 }).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Email không hợp lệ.');
    const name = str(body.name, 'họ tên', { max: 120 });
    const hash = await hashPassword(checkPasswordStrength(body.password));
    const id = newId();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO users (id, email, name, password_hash, must_change_password, created_at) VALUES (?,?,?,?,0,?)').bind(id, email, name, hash, now()),
      env.DB.prepare("INSERT INTO user_roles (id, user_id, role, scope_type, scope_id) VALUES (?,?,'ceo','all',NULL)").bind(newId(), id),
      auditStmt(env, null, 'setup', 'user', id, { after: { email, name, role: 'ceo' }, ip }),
    ]);
    return json({ ok: true }, 200, { 'Set-Cookie': await startSession(env, id, ip) });
  });

  r.open('POST', '/api/login', async ({ env, body, ip }) => {
    const email = str(body.email, 'email', { max: 200 }).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    const keys = ['email:' + email, 'ip:' + ip];
    if (await tooManyFailures(env, keys)) throw new HttpError(429, 'Sai quá nhiều lần. Thử lại sau 15 phút.', 'rate_limited');
    const user = await env.DB.prepare('SELECT id, password_hash, active FROM users WHERE email = ?').bind(email).first<{ id: string; password_hash: string; active: number }>();
    if (!user || !user.active || !(await verifyPassword(password, user.password_hash))) {
      await env.DB.batch(failStmts(env, keys));
      throw new HttpError(401, 'Sai email hoặc mật khẩu.', 'bad_login');
    }
    const roles = await env.DB.prepare('SELECT role FROM user_roles WHERE user_id = ?').bind(user.id).all<{ role: string }>();
    if (roles.results.some((x) => OTP_ROLES.has(x.role))) {
      const code = randomDigits(6);
      const challenge = newId();
      await env.DB.prepare('INSERT INTO login_challenges (id, user_id, code_hash, expires_at) VALUES (?,?,?,?)').bind(challenge, user.id, await sha256(challenge + code), now() + OTP_MS).run();
      // Chưa nối dịch vụ gửi email / SMS: chế độ "log" ghi mã ra log máy chủ và trả kèm để chạy thử.
      console.log(`[OTP] ${email}: ${code}`);
      return { otp: true, challenge, ...(env.OTP_MODE === 'log' ? { devCode: code } : {}) };
    }
    await env.DB.batch([auditStmt(env, null, 'login', 'user', user.id, { ip })]);
    return json({ ok: true }, 200, { 'Set-Cookie': await startSession(env, user.id, ip) });
  });

  r.open('POST', '/api/login/otp', async ({ env, body, ip }) => {
    const challenge = str(body.challenge, 'mã phiên', { max: 64 });
    const code = str(body.code, 'mã OTP', { max: 12 });
    const row = await env.DB.prepare('SELECT user_id, code_hash, attempts, expires_at FROM login_challenges WHERE id = ?').bind(challenge).first<{ user_id: string; code_hash: string; attempts: number; expires_at: number }>();
    if (!row || row.expires_at < now() || row.attempts >= 5) throw new HttpError(401, 'Mã OTP hết hạn. Đăng nhập lại.', 'otp_expired');
    if ((await sha256(challenge + code)) !== row.code_hash) {
      await env.DB.prepare('UPDATE login_challenges SET attempts = attempts + 1 WHERE id = ?').bind(challenge).run();
      throw new HttpError(401, 'Mã OTP không đúng.', 'otp_wrong');
    }
    await env.DB.batch([
      env.DB.prepare('DELETE FROM login_challenges WHERE id = ? OR expires_at < ?').bind(challenge, now()),
      auditStmt(env, null, 'login', 'user', row.user_id, { ip }),
    ]);
    return json({ ok: true }, 200, { 'Set-Cookie': await startSession(env, row.user_id, ip) });
  });

  r.post('/api/logout', async ({ env, req }) => {
    const token = readCookie(req);
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
    return json({ ok: true }, 200, { 'Set-Cookie': cookieHeader('', 0) });
  });

  r.get('/api/me', async ({ env, me }) => {
    const user = await env.DB.prepare('SELECT phone, must_change_password, contract_end FROM users WHERE id = ?').bind(me.id).first<{ phone: string | null; must_change_password: number; contract_end: string | null }>();
    const unread = await env.DB.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL').bind(me.id).first<{ n: number }>();
    const children = await env.DB.prepare('SELECT s.id, s.name, s.code, s.school_id, s.residency FROM guardians g JOIN students s ON s.id = g.student_id WHERE g.parent_id = ? ORDER BY s.name').bind(me.id).all();
    const self = await env.DB.prepare('SELECT id, name, code, school_id FROM students WHERE user_id = ?').bind(me.id).first();
    return {
      id: me.id, name: me.name, email: me.email, phone: user?.phone ?? null, mustChangePassword: !!user?.must_change_password,
      contractEnd: user?.contract_end ?? null,
      roles: me.roles.map((g) => ({ ...g, label: ROLE_LABEL[g.role] })), org: me.org,
      unread: unread?.n ?? 0, children: children.results, student: self ?? null,
    };
  });

  r.post('/api/me/password', async ({ env, me, body, req }) => {
    const user = await env.DB.prepare('SELECT password_hash FROM users WHERE id = ?').bind(me.id).first<{ password_hash: string }>();
    if (!user || !(await verifyPassword(String(body.current ?? ''), user.password_hash))) throw bad('Mật khẩu hiện tại không đúng.');
    const hash = await hashPassword(checkPasswordStrength(body.next));
    const token = readCookie(req);
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').bind(hash, me.id),
      // Đăng xuất mọi thiết bị khác.
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').bind(me.id, token ? await sha256(token) : ''),
      auditStmt(env, me, 'change_password', 'user', me.id),
    ]);
    return { ok: true };
  });

  r.get('/api/notifications', async ({ env, me }) => {
    const rows = await env.DB.prepare('SELECT id, body, link, created_at, read_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 100').bind(me.id).all();
    return { notifications: rows.results };
  });
  r.post('/api/notifications/read', async ({ env, me }) => {
    await env.DB.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').bind(now(), me.id).run();
    return { ok: true };
  });
}

export type { Ctx };
