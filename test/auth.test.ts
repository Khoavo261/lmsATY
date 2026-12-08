import { describe, expect, it } from 'vitest';
import { PASSWORD, api, cookieOf, email, login, user, world } from './helpers';

describe('đăng nhập', () => {
  it('chỉ tạo CEO đầu tiên một lần', async () => {
    await world();
    const again = await api('/api/setup', { body: { email: email(), name: 'Kẻ lạ', password: PASSWORD } });
    expect(again.status).toBeGreaterThanOrEqual(400);
  });

  it('CEO phải qua OTP; sai mã thì không vào được', async () => {
    await world();
    const r = await api('/api/login', { body: { email: 'ceo@aty.test', password: PASSWORD } });
    expect(r.data.otp).toBe(true);
    expect(cookieOf(r.res)).toBe('');
    const wrong = await api('/api/login/otp', { body: { challenge: r.data.challenge, code: r.data.devCode === '000000' ? '111111' : '000000' } });
    expect(wrong.status).toBe(401);
    const ok = await api('/api/login/otp', { body: { challenge: r.data.challenge, code: r.data.devCode } });
    expect(ok.status).toBe(200);
    const me = await api('/api/me', { cookie: cookieOf(ok.res) });
    expect(me.data.roles.map((g: any) => g.role)).toContain('ceo');
  });

  it('lệnh thay đổi thiếu header X-LMS bị chặn', async () => {
    const { ceo } = await world();
    const r = await api('/api/branches', { body: { name: 'X' }, cookie: ceo, csrf: false });
    expect(r.status).toBe(403);
  });

  it('mật khẩu tạm: phải đổi trước khi dùng', async () => {
    const { ceo, schoolA } = await world();
    const mail = email();
    const r = await api('/api/users', { body: { email: mail, name: 'GV mới', roles: [{ role: 'teacher', scopeType: 'school', scopeId: schoolA }] }, cookie: ceo });
    const cookie = await login(mail, r.data.tempPassword, false);
    expect((await api('/api/lessons', { cookie })).status).toBe(403);
    expect((await api('/api/me', { cookie })).data.mustChangePassword).toBe(true);
    expect((await api('/api/me/password', { body: { current: r.data.tempPassword, next: PASSWORD }, cookie })).status).toBe(200);
    expect((await api('/api/lessons', { cookie })).status).toBe(200);
  });

  it('khoá đăng nhập sau nhiều lần sai', async () => {
    const { ceo, schoolA } = await world();
    const t = await user(ceo, [{ role: 'teacher', scopeType: 'school', scopeId: schoolA }]);
    const ip = '10.9.9.9';
    for (let i = 0; i < 10; i++) await api('/api/login', { body: { email: t.email, password: 'sai-mat-khau' }, ip });
    const r = await api('/api/login', { body: { email: t.email, password: PASSWORD }, ip });
    expect(r.status).toBe(429);
  });
});
