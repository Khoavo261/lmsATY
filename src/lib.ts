// Công cụ dùng chung: phản hồi JSON, lỗi, mã ngẫu nhiên, ngày giờ Việt Nam, băm mật khẩu.

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  OTP_MODE?: string;          // "log" (chạy thử: trả mã trong phản hồi) | "send"
  AGENT_DAILY_LIMIT?: string;
}

export class HttpError extends Error {
  constructor(public status: number, message: string, public code = 'error') { super(message); }
}
export const bad = (message: string) => new HttpError(400, message, 'bad_request');
export const forbidden = (message = 'Vai trò của bạn không được làm việc này.') => new HttpError(403, message, 'forbidden');
export const notFound = (message = 'Không tìm thấy.') => new HttpError(404, message, 'not_found');
export const locked = (message: string) => new HttpError(423, message, 'locked');

export function json(data: unknown, status = 200, headers: HeadersInit = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
}

export const newId = () => crypto.randomUUID();
export const now = () => Date.now();

// ---------- Ngày giờ theo giờ Việt Nam (UTC+7, không đổi giờ mùa hè) ----------
const VN = 7 * 3600_000;
export const vnDate = (ms = Date.now()) => new Date(ms + VN).toISOString().slice(0, 10);
export const vnTime = (ms = Date.now()) => new Date(ms + VN).toISOString().slice(11, 16);
export const vnMonth = (ms = Date.now()) => vnDate(ms).slice(0, 7);
/** 'YYYY-MM-DD' + 'HH:MM' giờ VN → ms. */
export const vnToMs = (date: string, time = '00:00') => Date.parse(date + 'T' + time + ':00Z') - VN;
export const addDays = (date: string, n: number) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
/** Thứ trong tuần: 1 = thứ Hai … 7 = Chủ nhật. */
export const weekday = (date: string) => { const d = new Date(date + 'T00:00:00Z').getUTCDay(); return d === 0 ? 7 : d; };
export const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
export const isTime = (s: unknown): s is string => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
export const isMonth = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
export const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export function* dateRange(from: string, to: string) { for (let d = from; d <= to; d = addDays(d, 1)) yield d; }

// ---------- Đọc dữ liệu gửi lên ----------
export function str(v: unknown, field: string, { max = 500, optional = false } = {}): string {
  if (v == null || v === '') { if (optional) return ''; throw bad(`Thiếu ${field}.`); }
  if (typeof v !== 'string') throw bad(`${field} không hợp lệ.`);
  const s = v.trim();
  if (!s && !optional) throw bad(`Thiếu ${field}.`);
  if (s.length > max) throw bad(`${field} dài quá ${max} ký tự.`);
  return s;
}
export function int(v: unknown, field: string, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}): number {
  const n = typeof v === 'string' ? Number(v.replace(/[^\d-]/g, '')) : Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${field} không hợp lệ.`);
  return n;
}
export function oneOf<T extends string>(v: unknown, list: readonly T[], field: string): T {
  if (typeof v !== 'string' || !list.includes(v as T)) throw bad(`${field} không hợp lệ.`);
  return v as T;
}

// ---------- Mật khẩu, mã ----------
const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
export const randomToken = (bytes = 32) => { const a = new Uint8Array(bytes); crypto.getRandomValues(a); return [...a].map((b) => b.toString(16).padStart(2, '0')).join(''); };
export const randomDigits = (n = 6) => { const a = new Uint32Array(n); crypto.getRandomValues(a); return [...a].map((x) => String(x % 10)).join(''); };

const PBKDF2_ITER = 100_000;
export async function hashPassword(password: string, salt = randomToken(16), iter = PBKDF2_ITER) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: iter }, key, 256);
  return `pbkdf2$${iter}$${salt}$${hex(bits)}`;
}
export async function verifyPassword(password: string, stored: string) {
  const [kind, iter, salt, want] = stored.split('$');
  if (kind !== 'pbkdf2' || !iter || !salt || !want) return false;
  const got = (await hashPassword(password, salt, Number(iter))).split('$')[3]!;
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}
export function checkPasswordStrength(p: unknown) {
  if (typeof p !== 'string' || p.length < 8) throw bad('Mật khẩu cần ít nhất 8 ký tự.');
  if (p.length > 200) throw bad('Mật khẩu dài quá.');
  return p;
}

// ---------- CSV (Excel mở được, có BOM để hiện đúng tiếng Việt) ----------
export function csv(rows: (string | number | null | undefined)[][], filename: string) {
  const cell = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const body = '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n');
  return new Response(body, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' } });
}
