import { describe, expect, it } from 'vitest';
import { addDays, api, isoWeekday, user, vnToday, world } from './helpers';

describe('chi nhánh, phòng, nhật ký', () => {
  it('CEO đổi tên chi nhánh; sửa, xoá phòng; phòng đang có lịch học thì không xoá được', async () => {
    const w = await world();
    expect((await api('/api/branches/' + w.branch, { method: 'PATCH', body: { name: 'Chi nhánh Đông' }, cookie: w.ceo })).status).toBe(200);
    const room = (await api('/api/rooms', { body: { schoolId: w.schoolA, name: 'P101', capacity: 30 }, cookie: w.ceo })).data.id as string;
    expect((await api('/api/rooms/' + room, { method: 'PATCH', body: { name: 'P102', capacity: '' }, cookie: w.ceo })).status).toBe(200);
    const org = (await api('/api/org', { cookie: w.ceo })).data;
    expect(org.branches.find((b: any) => b.id === w.branch).name).toBe('Chi nhánh Đông');
    expect(org.rooms.find((r: any) => r.id === room)).toMatchObject({ name: 'P102', capacity: null });

    const classId = (await api('/api/classes', { body: { schoolId: w.schoolA, name: 'Lớp 8A' }, cookie: w.ceo })).data.id as string;
    const today = vnToday();
    const s = await api(`/api/classes/${classId}/schedules`, { body: { weekday: isoWeekday(today), startTime: '08:00', endTime: '09:00', roomId: room, validFrom: addDays(today, -7) }, cookie: w.ceo });
    expect(s.status).toBe(200);
    expect((await api('/api/rooms/' + room, { method: 'DELETE', cookie: w.ceo })).status).toBe(400);
    expect((await api('/api/schedules/' + s.data.id, { method: 'DELETE', cookie: w.ceo })).status).toBe(200);
    // Người ngoài phạm vi không sửa được phòng.
    const other = await user(w.ceo, [{ role: 'principal', scopeType: 'school', scopeId: w.schoolB }]);
    expect((await api('/api/rooms/' + room, { method: 'PATCH', body: { name: 'X' }, cookie: other.cookie })).status).toBe(403);
    expect((await api('/api/branches/' + w.branch, { method: 'PATCH', body: { name: 'X' }, cookie: other.cookie })).status).toBe(403);

    // Lịch đã kết thúc thì xoá được phòng.
    expect((await api('/api/rooms/' + room, { method: 'DELETE', cookie: w.ceo })).status).toBe(200);

    // Nhật ký trả kèm tên để màn hình không phải hiện mã.
    const audit = (await api('/api/audit', { cookie: w.ceo })).data;
    expect(audit.names[w.branch]).toBe('Chi nhánh Đông');
    expect(audit.names[classId]).toBe('Lớp 8A');
    expect(audit.entries.filter((e: any) => e.action === 'login').every((e: any) => e.user_name)).toBe(true);
  });
});
