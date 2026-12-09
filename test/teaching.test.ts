import { describe, expect, it } from 'vitest';
import { addDays, api, isoWeekday, login, user, vnToday, world } from './helpers';

/** Một lớp có giáo viên chủ nhiệm dạy buổi hôm nay, một giáo viên năng khiếu dạy buổi khác, một học viên có phụ huynh. */
async function setup() {
  const w = await world();
  const at = (role: string) => [{ role, scopeType: 'school', scopeId: w.schoolA }];
  const principal = await user(w.ceo, at('principal'));
  const homeroom = await user(w.ceo, at('homeroom_teacher'));
  const talent = await user(w.ceo, at('talent_teacher'));
  const student = (await api('/api/students', { body: { schoolId: w.schoolA, name: 'Trần Minh Khôi' }, cookie: principal.cookie })).data.id as string;
  const classId = (await api('/api/classes', { body: { schoolId: w.schoolA, name: 'Lớp 7B', teacherId: homeroom.id }, cookie: principal.cookie })).data.id as string;
  await api(`/api/classes/${classId}/students`, { body: { studentIds: [student] }, cookie: principal.cookie });
  const today = vnToday();
  const sched = (startTime: string, endTime: string, teacherId?: string) => api(`/api/classes/${classId}/schedules`, { body: { weekday: isoWeekday(today), startTime, endTime, teacherId, validFrom: addDays(today, -30) }, cookie: principal.cookie });
  expect((await sched('00:00', '00:05')).status).toBe(200);
  expect((await sched('00:10', '00:15', talent.id)).status).toBe(200);
  const g = await api(`/api/students/${student}/guardians`, { body: { email: `ph.${Date.now()}@aty.test`, name: 'Phụ huynh Khôi' }, cookie: principal.cookie });
  expect(g.status).toBe(200);
  const parent = await login((await api('/api/students/' + student, { cookie: principal.cookie })).data.guardians[0].email, g.data.tempPassword);
  return { ...w, principal, homeroom, talent, student, classId, parent, today };
}

describe('giáo viên', () => {
  it('chủ nhiệm: xem lịch dạy, báo bài, chấm điểm, nhận xét, thông báo phụ huynh, đăng ký nghỉ', async () => {
    const w = await setup();
    const t = w.homeroom.cookie;

    const week = await api('/api/teaching/week', { cookie: t });
    expect(week.status).toBe(200);
    expect(week.data.lessons).toHaveLength(1); // buổi còn lại là của giáo viên năng khiếu
    const lesson = week.data.lessons[0].id;

    expect((await api(`/api/lessons/${lesson}/report`, { body: { content: 'Phân số', homework: 'Bài 1–5 trang 12' }, cookie: t })).status).toBe(200);

    const a = await api(`/api/classes/${w.classId}/assessments`, { body: { title: 'Kiểm tra 15 phút', subject: 'Toán', date: w.today }, cookie: t });
    expect(a.status).toBe(200);
    expect((await api(`/api/assessments/${a.data.id}/scores`, { body: { scores: [{ studentId: w.student, score: 11 }] }, cookie: t })).status).toBe(400);
    expect((await api(`/api/assessments/${a.data.id}/scores`, { body: { scores: [{ studentId: w.student, score: '8,5', note: 'Tốt' }] }, cookie: t })).data.saved).toBe(1);

    expect((await api(`/api/students/${w.student}/comments`, { body: { title: 'Nhận xét tháng', body: 'Chăm chỉ' }, cookie: t })).status).toBe(200);

    const sent = await api(`/api/classes/${w.classId}/announcements`, { body: { title: 'Họp phụ huynh', body: 'Thứ Bảy tuần này, 8 giờ.' }, cookie: t });
    expect(sent.data).toMatchObject({ students: 1, parents: 1 });

    expect((await api('/api/staff-requests', { body: { kind: 'leave', date: addDays(w.today, 3), reason: 'Việc gia đình' }, cookie: t })).status).toBe(200);
    expect((await api('/api/my/staff-requests', { cookie: t })).data.requests).toHaveLength(1);

    // Phụ huynh thấy điểm, báo bài, thông báo và được báo từng việc.
    const grades = await api(`/api/students/${w.student}/grades`, { cookie: w.parent });
    expect(grades.data.grades[0]).toMatchObject({ title: 'Kiểm tra 15 phút', score: 8.5, max_score: 10 });
    const diary = await api(`/api/students/${w.student}/diary`, { cookie: w.parent });
    expect(diary.data.reports[0]).toMatchObject({ content: 'Phân số', homework: 'Bài 1–5 trang 12' });
    expect(diary.data.announcements[0].title).toBe('Họp phụ huynh');
    const notes = (await api('/api/notifications', { cookie: w.parent })).data.notifications.map((n: any) => n.body).join('\n');
    for (const text of ['Báo bài lớp Lớp 7B', 'có điểm Kiểm tra 15 phút (Toán): 8.5/10', 'Họp phụ huynh', 'nhận xét mới']) expect(notes).toContain(text);
  });

  it('năng khiếu: chỉ điểm danh buổi mình dạy, không làm các việc khác', async () => {
    const w = await setup();
    const t = w.talent.cookie;

    const mine = (await api('/api/lessons?mine=1', { cookie: t })).data.lessons.filter((l: any) => l.teacher_id === w.talent.id);
    expect(mine).toHaveLength(1);
    expect((await api(`/api/lessons/${mine[0].id}/attendance`, { body: { marks: [{ studentId: w.student, status: 'present' }] }, cookie: t })).status).toBe(200);

    expect((await api('/api/teaching/week', { cookie: t })).status).toBe(403);
    expect((await api(`/api/lessons/${mine[0].id}/report`, { body: { content: 'Vẽ tranh' }, cookie: t })).status).toBe(403);
    expect((await api(`/api/classes/${w.classId}/assessments`, { body: { title: 'Bài vẽ' }, cookie: t })).status).toBe(403);
    expect((await api(`/api/students/${w.student}/comments`, { body: { title: 'Năng khiếu', body: 'Khéo tay' }, cookie: t })).status).toBe(403);
    expect((await api(`/api/classes/${w.classId}/announcements`, { body: { title: 'x', body: 'y' }, cookie: t })).status).toBe(403);
    expect((await api('/api/staff-requests', { body: { kind: 'leave', date: addDays(w.today, 3), reason: 'Nghỉ' }, cookie: t })).status).toBe(403);
  });

  it('giáo viên không báo bài buổi của người khác; phụ huynh không chấm điểm', async () => {
    const w = await setup();
    const all = (await api(`/api/lessons?date=${w.today}&classId=${w.classId}`, { cookie: w.principal.cookie })).data.lessons;
    const other = all.find((l: any) => l.teacher_id === w.talent.id);
    expect((await api(`/api/lessons/${other.id}/report`, { body: { content: 'Không phải buổi của tôi' }, cookie: w.homeroom.cookie })).status).toBe(403);
    expect((await api(`/api/classes/${w.classId}/assessments`, { body: { title: 'Tự chấm' }, cookie: w.parent })).status).toBe(403);
  });
});
