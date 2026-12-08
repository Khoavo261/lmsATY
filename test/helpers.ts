import { env } from 'cloudflare:test';
import worker from '../src/index';
import type { Env } from '../src/lib';

export interface Opts { method?: string; body?: unknown; cookie?: string; csrf?: boolean; ip?: string }

export async function api(path: string, { method, body, cookie, csrf = true, ip = '10.0.0.1' }: Opts = {}) {
  const m = method ?? (body === undefined ? 'GET' : 'POST');
  const headers = new Headers({ 'Content-Type': 'application/json', 'CF-Connecting-IP': ip });
  if (csrf) headers.set('X-LMS', '1');
  if (cookie) headers.set('Cookie', cookie);
  const res = await worker.fetch(new Request('https://lms.test' + path, { method: m, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env as unknown as Env);
  const text = await res.text();
  let data: any = text;
  try { data = JSON.parse(text); } catch { /* CSV */ }
  return { status: res.status, data, res };
}

export const cookieOf = (res: Response) => (res.headers.get('Set-Cookie') ?? '').split(';')[0]!;

let n = 0;
export const email = (p = 'nv') => `${p}.${Date.now()}.${++n}@aty.test`;
export const PASSWORD = 'Mat-khau-tot-2026';

/** Đăng nhập (tự qua OTP khi cần), đổi mật khẩu tạm nếu có. Trả cookie. */
export async function login(mail: string, password: string, change = true) {
  let r = await api('/api/login', { body: { email: mail, password } });
  if (r.status !== 200) throw new Error(`login ${r.status} ${JSON.stringify(r.data)}`);
  if (r.data.otp) r = await api('/api/login/otp', { body: { challenge: r.data.challenge, code: r.data.devCode } });
  const cookie = cookieOf(r.res);
  if (change && password !== PASSWORD) {
    const c = await api('/api/me/password', { body: { current: password, next: PASSWORD }, cookie });
    if (c.status !== 200) throw new Error(`password ${c.status} ${JSON.stringify(c.data)}`);
  }
  return cookie;
}

const CEO = { email: 'ceo@aty.test', name: 'CEO Thử' };

/** CEO, một chi nhánh, hai trường. Dùng lại giữa các test trong cùng file. */
export async function world() {
  const s = await api('/api/setup');
  let ceo: string;
  if (s.data.needed) {
    const r = await api('/api/setup', { body: { ...CEO, password: PASSWORD } });
    if (r.status !== 200) throw new Error('setup ' + JSON.stringify(r.data));
    ceo = cookieOf(r.res);
  } else ceo = await login(CEO.email, PASSWORD);
  const tag = String(++n) + Date.now();
  const branch = (await api('/api/branches', { body: { name: 'Chi nhánh ' + tag }, cookie: ceo })).data.id as string;
  const schoolA = (await api('/api/schools', { body: { branchId: branch, name: 'Trường A ' + tag }, cookie: ceo })).data.id as string;
  const schoolB = (await api('/api/schools', { body: { branchId: branch, name: 'Trường B ' + tag }, cookie: ceo })).data.id as string;
  return { ceo, branch, schoolA, schoolB };
}

/** Tạo người dùng với vai trò, đăng nhập và đổi mật khẩu tạm. */
export async function user(ceo: string, roles: { role: string; scopeType: string; scopeId?: string | null }[], extra: Record<string, unknown> = {}) {
  const mail = email();
  const r = await api('/api/users', { body: { email: mail, name: 'Người ' + mail.slice(3, 12), roles, ...extra }, cookie: ceo });
  if (r.status !== 200) throw new Error('user ' + JSON.stringify(r.data));
  return { id: r.data.id as string, email: mail, cookie: await login(mail, r.data.tempPassword) };
}

export function vnToday() { return new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10); }
export function addDays(d: string, k: number) { return new Date(Date.parse(d + 'T00:00:00Z') + k * 86400_000).toISOString().slice(0, 10); }
export function isoWeekday(d: string) { return new Date(d + 'T00:00:00Z').getUTCDay() || 7; }
