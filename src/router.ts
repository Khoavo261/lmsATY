// Bộ định tuyến nhỏ: khớp đường dẫn có tham số (:id), đọc phiên đăng nhập, chặn CSRF.
import { HttpError, json, type Env } from './lib';
import type { Me } from './perm';

export interface Ctx {
  req: Request;
  env: Env;
  url: URL;
  params: Record<string, string>;
  me: Me;
  body: any;
  ip: string;
}
export type Handler = (c: Ctx) => Promise<Response | unknown> | Response | unknown;
interface RouteDef { method: string; parts: string[]; handler: Handler; public: boolean }

export class Router {
  private routes: RouteDef[] = [];
  private add(method: string, path: string, handler: Handler, pub = false) {
    this.routes.push({ method, parts: path.split('/').filter(Boolean), handler, public: pub });
    return this;
  }
  get(path: string, h: Handler) { return this.add('GET', path, h); }
  post(path: string, h: Handler) { return this.add('POST', path, h); }
  patch(path: string, h: Handler) { return this.add('PATCH', path, h); }
  delete(path: string, h: Handler) { return this.add('DELETE', path, h); }
  /** Không cần đăng nhập (đăng nhập, cài đặt lần đầu). */
  open(method: string, path: string, h: Handler) { return this.add(method, path, h, true); }

  match(method: string, pathname: string) {
    const parts = pathname.split('/').filter(Boolean);
    let pathExists = false;
    for (const r of this.routes) {
      if (r.parts.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < parts.length; i++) {
        const p = r.parts[i]!;
        if (p.startsWith(':')) params[p.slice(1)] = decodeURIComponent(parts[i]!);
        else if (p !== parts[i]) { ok = false; break; }
      }
      if (!ok) continue;
      pathExists = true;
      if (r.method === method) return { route: r, params };
    }
    return pathExists ? 'method' as const : null;
  }
}

export function errorResponse(err: unknown) {
  if (err instanceof HttpError) return json({ error: err.message, code: err.code }, err.status);
  console.error(err);
  return json({ error: 'Máy chủ gặp lỗi, thử lại sau.', code: 'server_error' }, 500);
}

export async function readBody(req: Request) {
  if (req.method === 'GET' || req.method === 'HEAD') return {};
  const text = await req.text();
  if (!text) return {};
  if (text.length > 2_000_000) throw new HttpError(413, 'Dữ liệu gửi lên lớn quá.');
  try { return JSON.parse(text); } catch { throw new HttpError(400, 'Dữ liệu gửi lên không phải JSON.'); }
}

export const toResponse = (out: unknown) => (out instanceof Response ? out : json(out ?? { ok: true }));
