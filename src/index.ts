// LMS ATY: một Worker phục vụ cả API (/api/*) và trang web (public/).
import { clientIp, currentUser, registerAuth } from './auth';
import { HttpError, json, type Env } from './lib';
import { Router, errorResponse, readBody, toResponse } from './router';
import { registerAttendance } from './routes/attendance';
import { registerFamily } from './routes/family';
import { registerFinance } from './routes/finance';
import { registerMeals } from './routes/meals';
import { registerOrg } from './routes/org';
import { registerReports } from './routes/reports';
import { registerSchool } from './routes/school';
import { registerStaff } from './routes/staff';
import { registerTeaching } from './routes/teaching';

const router = new Router();
registerAuth(router);
registerOrg(router);
registerSchool(router);
registerAttendance(router);
registerTeaching(router);
registerFamily(router);
registerMeals(router);
registerStaff(router);
registerFinance(router);
registerReports(router);

const PASSWORD_GATE_OPEN = new Set(['/api/me', '/api/me/password', '/api/logout']);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
};

async function handleApi(req: Request, env: Env, url: URL) {
  const found = router.match(req.method, url.pathname);
  if (!found) throw new HttpError(404, 'Không có API này.', 'not_found');
  if (found === 'method') throw new HttpError(405, 'Sai phương thức.', 'method');
  // Chặn gửi lệnh từ trang khác (CSRF): mọi lệnh thay đổi phải có header riêng của app.
  if (req.method !== 'GET' && req.headers.get('X-LMS') !== '1') throw new HttpError(403, 'Thiếu header X-LMS.', 'csrf');
  const me = found.route.public ? null : await currentUser(req, env);
  if (!found.route.public && !me) throw new HttpError(401, 'Hết phiên đăng nhập. Đăng nhập lại.', 'unauthorized');
  // Mật khẩu tạm (vừa được cấp / đặt lại): chỉ được xem mình, đổi mật khẩu, đăng xuất.
  if (me?.mustChange && !PASSWORD_GATE_OPEN.has(url.pathname)) throw new HttpError(403, 'Đổi mật khẩu tạm trước khi dùng hệ thống.', 'must_change_password');
  const body = await readBody(req);
  const out = await found.route.handler({ req, env, url, params: found.params, me: me!, body, ip: clientIp(req) });
  return toResponse(out);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    let res: Response;
    if (url.pathname.startsWith('/api/')) {
      try { res = await handleApi(req, env, url); } catch (err) { res = errorResponse(err); }
    } else {
      res = env.ASSETS ? await env.ASSETS.fetch(req) : json({ error: 'Không có trang này.' }, 404);
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
    return out;
  },
};
