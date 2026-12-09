import { describe, expect, it } from 'vitest';
import { addDays, api, isoWeekday, login, user, vnToday, world } from './helpers';

async function schoolWithClass() {
  const w = await world();
  const principal = await user(w.ceo, [{ role: 'principal', scopeType: 'school', scopeId: w.schoolA }]);
  const teacher = await user(w.ceo, [{ role: 'teacher', scopeType: 'school', scopeId: w.schoolA }]);
  const st = await api('/api/students', { body: { schoolId: w.schoolA, name: 'Nguyễn Văn An' }, cookie: principal.cookie });
  expect(st.status).toBe(200);
  const cls = await api('/api/classes', { body: { schoolId: w.schoolA, name: 'Lớp 6A', teacherId: teacher.id }, cookie: principal.cookie });
  expect(cls.status).toBe(200);
  expect((await api(`/api/classes/${cls.data.id}/students`, { body: { studentIds: [st.data.id] }, cookie: principal.cookie })).status).toBe(200);
  return { ...w, principal, teacher, studentId: st.data.id as string, classId: cls.data.id as string };
}

async function lessonOn(w: Awaited<ReturnType<typeof schoolWithClass>>, date: string, startTime: string, endTime: string) {
  const s = await api(`/api/classes/${w.classId}/schedules`, { body: { weekday: isoWeekday(date), startTime, endTime, validFrom: addDays(vnToday(), -30) }, cookie: w.principal.cookie });
  expect(s.status).toBe(200);
  const l = await api(`/api/lessons?date=${date}&classId=${w.classId}`, { cookie: w.teacher.cookie });
  expect(l.data.lessons.length).toBe(1);
  return l.data.lessons[0].id as string;
}

describe('phạm vi theo trường', () => {
  it('Hiệu trưởng trường A không thêm, không xem học viên trường B', async () => {
    const w = await schoolWithClass();
    expect((await api('/api/students', { body: { schoolId: w.schoolB, name: 'Ngoài phạm vi' }, cookie: w.principal.cookie })).status).toBe(403);
    const b = await api('/api/students', { body: { schoolId: w.schoolB, name: 'Học viên B' }, cookie: w.ceo });
    expect((await api('/api/students/' + b.data.id, { cookie: w.principal.cookie })).status).toBe(403);
    const list = await api('/api/students', { cookie: w.principal.cookie });
    expect(list.data.students.some((s: any) => s.id === b.data.id)).toBe(false);
  });

  it('Hiệu trưởng không cấp được vai trò CEO hay Kế toán', async () => {
    const w = await schoolWithClass();
    const r = await api('/api/users', { body: { email: 'x' + Date.now() + '@aty.test', name: 'X', roles: [{ role: 'accountant', scopeType: 'all' }] }, cookie: w.principal.cookie });
    expect(r.status).toBe(403);
  });

  it('Phụ huynh chỉ thấy con mình', async () => {
    const w = await schoolWithClass();
    const phEmail = 'ph' + Date.now() + '@aty.test';
    const g = await api(`/api/students/${w.studentId}/guardians`, { body: { email: phEmail, name: 'Phụ huynh An', relation: 'Mẹ' }, cookie: w.principal.cookie });
    expect(g.status).toBe(200);
    const other = await api('/api/students', { body: { schoolId: w.schoolA, name: 'Bạn khác' }, cookie: w.principal.cookie });
    const cookie = await login(phEmail, g.data.tempPassword);
    expect((await api('/api/students/' + w.studentId, { cookie })).status).toBe(200);
    expect((await api('/api/students/' + other.data.id, { cookie })).status).toBe(403);
  });

  it('Giáo viên hợp đồng hết hạn thì mất quyền giáo viên', async () => {
    const w = await world();
    const t = await user(w.ceo, [{ role: 'contract_teacher', scopeType: 'school', scopeId: w.schoolA }], { contractEnd: addDays(vnToday(), -1) });
    const me = await api('/api/me', { cookie: t.cookie });
    expect(me.data.roles).toEqual([]);
  });

  it('Xếp lịch trùng giờ cùng lớp bị từ chối', async () => {
    const w = await schoolWithClass();
    const body = { weekday: 2, startTime: '08:00', endTime: '09:30' };
    expect((await api(`/api/classes/${w.classId}/schedules`, { body, cookie: w.principal.cookie })).status).toBe(200);
    expect((await api(`/api/classes/${w.classId}/schedules`, { body: { ...body, startTime: '09:00', endTime: '10:00' }, cookie: w.principal.cookie })).status).toBe(409);
  });
});

describe('điểm danh', () => {
  it('trong 24 giờ giáo viên sửa được; quá 24 giờ phải xin duyệt', async () => {
    const w = await schoolWithClass();
    const today = vnToday();
    const fresh = await lessonOn(w, today, '00:00', '00:05');
    expect((await api(`/api/lessons/${fresh}/attendance`, { body: { marks: [{ studentId: w.studentId, status: 'present' }] }, cookie: w.teacher.cookie })).status).toBe(200);
    expect((await api(`/api/lessons/${fresh}/attendance`, { body: { marks: [{ studentId: w.studentId, status: 'late' }] }, cookie: w.teacher.cookie })).status).toBe(200);

    const old = await lessonOn(w, addDays(today, -3), '10:00', '11:00');
    expect((await api(`/api/lessons/${old}/attendance`, { body: { marks: [{ studentId: w.studentId, status: 'absent' }] }, cookie: w.teacher.cookie })).status).toBe(200);
    const change = await api(`/api/lessons/${old}/attendance`, { body: { marks: [{ studentId: w.studentId, status: 'present' }] }, cookie: w.teacher.cookie });
    expect(change.status).toBe(400);

    const req = await api('/api/attendance/edits', { body: { lessonId: old, studentId: w.studentId, newStatus: 'excused', reason: 'Phụ huynh báo ốm muộn' }, cookie: w.teacher.cookie });
    expect(req.status).toBe(200);
    // Giáo viên không tự duyệt được.
    expect((await api(`/api/attendance/edits/${req.data.id}/decide`, { body: { approve: true }, cookie: w.teacher.cookie })).status).toBe(403);
    expect((await api(`/api/attendance/edits/${req.data.id}/decide`, { body: { approve: true }, cookie: w.principal.cookie })).status).toBe(200);
    const after = await api(`/api/lessons/${old}/attendance`, { cookie: w.teacher.cookie });
    expect(after.data.locked).toBe(true);
    expect(after.data.students[0].status).toBe('excused');
  });

  it('giáo viên trường khác không điểm danh được', async () => {
    const w = await schoolWithClass();
    const lesson = await lessonOn(w, vnToday(), '00:00', '00:05');
    const outsider = await user(w.ceo, [{ role: 'teacher', scopeType: 'school', scopeId: w.schoolB }]);
    const r = await api(`/api/lessons/${lesson}/attendance`, { body: { marks: [{ studentId: w.studentId, status: 'present' }] }, cookie: outsider.cookie });
    expect(r.status).toBe(403);
  });

  it('đơn nghỉ của phụ huynh ghi vắng có phép và huỷ suất', async () => {
    const w = await schoolWithClass();
    const day = addDays(vnToday(), 5);
    await lessonOn(w, day, '08:00', '09:00');
    const r = await api(`/api/students/${w.studentId}/leaves`, { body: { dateFrom: day, reason: 'Về quê' }, cookie: w.principal.cookie });
    expect(r.status).toBe(200);
    expect(r.data.meals.some((m: any) => m.meal === 'lunch' && m.deducted)).toBe(true);
    const lessons = await api(`/api/lessons?date=${day}&classId=${w.classId}`, { cookie: w.teacher.cookie });
    const att = await api(`/api/lessons/${lessons.data.lessons[0].id}/attendance`, { cookie: w.teacher.cookie });
    expect(att.data.students[0].status).toBe('excused');
    const kitchen = await user(w.ceo, [{ role: 'kitchen', scopeType: 'school', scopeId: w.schoolA }]);
    const meals = await api(`/api/meals?schoolId=${w.schoolA}&date=${day}`, { cookie: kitchen.cookie });
    expect(meals.data.meals.find((m: any) => m.meal === 'lunch').count).toBe(0);
  });
});


describe('nội trú và bán trú', () => {
  const nextWeekday = (wd: number) => { let d = addDays(vnToday(), 1); while (isoWeekday(d) !== wd) d = addDays(d, 1); return d; };

  it('bán trú: đăng ký ăn tối có suất ngay, huỷ thì mất; không đăng ký ở lại được', async () => {
    const w = await schoolWithClass();
    const day = addDays(vnToday(), 5);
    const kitchen = await user(w.ceo, [{ role: 'kitchen', scopeType: 'school', scopeId: w.schoolA }]);
    const dinnerCount = async () => (await api(`/api/meals?schoolId=${w.schoolA}&date=${day}`, { cookie: kitchen.cookie })).data.meals.find((m: any) => m.meal === 'dinner').count;

    const stay = await api(`/api/students/${w.studentId}/overnight`, { body: { date: nextWeekday(6) }, cookie: w.principal.cookie });
    expect(stay.status).toBe(400);

    const r = await api(`/api/students/${w.studentId}/dinner`, { body: { date: day }, cookie: w.principal.cookie });
    expect(r.status).toBe(200);
    expect(await dinnerCount()).toBe(1);
    expect((await api(`/api/students/${w.studentId}/dinner`, { body: { date: day }, cookie: w.principal.cookie })).status).toBe(400);

    expect((await api('/api/dinner/' + r.data.id, { method: 'DELETE', cookie: w.principal.cookie })).status).toBe(200);
    expect(await dinnerCount()).toBe(0);
  });

  it('nội trú: chỉ đăng ký ở lại Thứ Bảy, Chủ nhật; không đăng ký ăn tối', async () => {
    const w = await schoolWithClass();
    expect((await api('/api/students/' + w.studentId, { method: 'PATCH', body: { residency: 'boarding' }, cookie: w.principal.cookie })).status).toBe(200);

    for (const wd of [1, 3, 5]) {
      const r = await api(`/api/students/${w.studentId}/overnight`, { body: { date: nextWeekday(wd) }, cookie: w.principal.cookie });
      expect(r.status).toBe(400);
    }
    for (const wd of [6, 7]) {
      const r = await api(`/api/students/${w.studentId}/overnight`, { body: { date: nextWeekday(wd) }, cookie: w.principal.cookie });
      expect(r.status).toBe(200);
    }
    const dinner = await api(`/api/students/${w.studentId}/dinner`, { body: { date: addDays(vnToday(), 5) }, cookie: w.principal.cookie });
    expect(dinner.status).toBe(400);
  });

  it('sửa đơn nghỉ, đăng ký ăn tối và đăng ký ở lại', async () => {
    const w = await schoolWithClass();
    const kitchen = await user(w.ceo, [{ role: 'kitchen', scopeType: 'school', scopeId: w.schoolA }]);
    const count = async (date: string, meal: string) => (await api(`/api/meals?schoolId=${w.schoolA}&date=${date}`, { cookie: kitchen.cookie })).data.meals.find((m: any) => m.meal === meal).count;
    const d1 = addDays(vnToday(), 5), d2 = addDays(vnToday(), 6);
    await lessonOn(w, d1, '08:00', '09:00');
    await lessonOn(w, d2, '08:00', '09:00');

    // Đơn nghỉ: đổi ngày thì suất và "vắng có phép" đi theo ngày mới.
    const leave = await api(`/api/students/${w.studentId}/leaves`, { body: { dateFrom: d1, reason: 'Về quê' }, cookie: w.principal.cookie });
    expect(await count(d1, 'lunch')).toBe(0);
    const moved = await api('/api/leaves/' + leave.data.id, { method: 'PATCH', body: { dateFrom: d2, dateTo: d2, reason: 'Đi khám' }, cookie: w.principal.cookie });
    expect(moved.status).toBe(200);
    expect(await count(d1, 'lunch')).toBe(1);
    expect(await count(d2, 'lunch')).toBe(0);
    const list = await api(`/api/students/${w.studentId}/leaves`, { cookie: w.principal.cookie });
    expect(list.data.leaves).toHaveLength(1);
    expect(list.data.leaves[0]).toMatchObject({ date_from: d2, reason: 'Đi khám' });
    expect((await api('/api/leaves/' + leave.data.id, { method: 'PATCH', body: { dateFrom: addDays(vnToday(), -1), reason: 'x' }, cookie: w.principal.cookie })).status).toBe(400);

    // Ăn tối: đổi ngày, kể cả sang ngày từng huỷ.
    const a = await api(`/api/students/${w.studentId}/dinner`, { body: { date: d1 }, cookie: w.principal.cookie });
    const b = await api(`/api/students/${w.studentId}/dinner`, { body: { date: d2 }, cookie: w.principal.cookie });
    expect((await api('/api/dinner/' + a.data.id, { method: 'PATCH', body: { date: d2 }, cookie: w.principal.cookie })).status).toBe(400);
    await api('/api/dinner/' + b.data.id, { method: 'DELETE', cookie: w.principal.cookie });
    expect((await api('/api/dinner/' + a.data.id, { method: 'PATCH', body: { date: d2, note: 'ăn chay' }, cookie: w.principal.cookie })).status).toBe(200);
    expect(await count(d1, 'dinner')).toBe(0);
    expect(await count(d2, 'dinner')).toBe(1);

    // Ở lại: chỉ đổi được sang Thứ Bảy, Chủ nhật.
    await api('/api/students/' + w.studentId, { method: 'PATCH', body: { residency: 'boarding' }, cookie: w.principal.cookie });
    const stay = await api(`/api/students/${w.studentId}/overnight`, { body: { date: nextWeekday(6) }, cookie: w.principal.cookie });
    expect(stay.status).toBe(200);
    expect((await api('/api/overnight/' + stay.data.id, { method: 'PATCH', body: { date: nextWeekday(3) }, cookie: w.principal.cookie })).status).toBe(400);
    const sun = addDays(nextWeekday(6), 1);
    expect((await api('/api/overnight/' + stay.data.id, { method: 'PATCH', body: { date: sun, note: 'đón muộn' }, cookie: w.principal.cookie })).status).toBe(200);
    const nights = await api(`/api/students/${w.studentId}/overnight`, { cookie: w.principal.cookie });
    expect(nights.data.requests[0]).toMatchObject({ date: sun, note: 'đón muộn', status: 'approved' });
  });
});
