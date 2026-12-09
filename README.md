# LMS ATY

Web app quản lý trường cho ATY, làm theo nhánh **"Sơ đồ tổ chức ATY · vai trò → chức năng"** của plan.
Một Cloudflare Worker phục vụ cả API (`/api/*`) và trang web (`public/`), dữ liệu ở D1.

## Chạy trên máy

```bash
npm install
npm run db:migrate:local
npm run dev                       # mở http://127.0.0.1:8790 (cổng đặt trong wrangler.jsonc)
```

Lần đầu mở trang sẽ hiện **Cài đặt LMS ATY**: tạo tài khoản CEO. Từ đó CEO tạo chi nhánh, trường, và tài khoản cấp dưới
(mỗi tài khoản mới nhận mật khẩu tạm, phải đổi ngay lần đầu đăng nhập).

| Việc | Lệnh |
|---|---|
| Test | `npm test` |
| Kiểm tra kiểu | `npm run typecheck` |

## Có gì

| Phần | Nội dung |
|---|---|
| Đăng nhập | Mật khẩu PBKDF2, phiên cookie HttpOnly, khoá sau 10 lần sai / 15 phút, OTP cho CEO và CFO, mật khẩu tạm bắt đổi |
| Vai trò | 17 vai trò, mỗi vai trò gắn phạm vi: toàn hệ thống / chi nhánh / trường. Ai cấp được vai trò gì: `CAN_GRANT` trong `src/perm.ts`. Giáo viên thỉnh giảng tự mất quyền khi hết hạn hợp đồng |
| Trường học | Chi nhánh, trường, phòng; học viên (thêm, nhập danh sách), phụ huynh, tài khoản học viên; lớp, lịch học lặp theo tuần, báo trùng phòng / giáo viên / lớp |
| Điểm danh | Giáo viên điểm danh từng buổi; khoá sau 24 giờ, muốn sửa phải xin Hiệu trưởng / Phó HT duyệt; vắng không phép 2 buổi liền thì báo cố vấn và phụ huynh; giờ dạy (xuất Excel) |
| Giáo viên | Bốn loại: chủ nhiệm, cơ hữu, thỉnh giảng, năng khiếu. Giáo viên năng khiếu chỉ điểm danh buổi mình dạy. Ba loại còn lại: điểm danh, xem lịch dạy, cập nhật báo bài từng buổi, chấm điểm theo bài, nhận xét học sinh, gửi thông báo tới phụ huynh của lớp, đăng ký nghỉ. Phụ huynh xem điểm và báo bài ở trang của con và được báo từng việc |
| Đơn nghỉ, nội trú | Phụ huynh xin nghỉ cho con: tự ghi "vắng có phép" và trừ suất ăn nếu báo đủ sớm (luật của từng trường); học viên nội trú đăng ký ở lại Thứ Bảy, Chủ nhật (chỉ chọn được hai ngày này), đăng ký là được nhận ngay không cần duyệt, quản lý nội trú điểm danh buổi tối, ban giám đốc xem danh sách ở trang Nội trú; học viên bán trú đăng ký ăn tối, có suất ngay nếu gửi trước giờ chốt bữa tối |
| Bếp | Số suất từng bữa (trưa: học viên có lịch học; tối và sáng hôm sau: học viên ở lại), chốt số, đánh dấu đã phát, thực đơn tuần |
| Nhân sự | Ca làm, xếp ca; chấm công bằng mã QR đổi mỗi phút ở cơ sở hoặc IP văn phòng; đơn nghỉ phép / quên chấm; bảng công tháng |
| Lương | Nhân sự cấu hình và lập bảng lương từ công và giờ dạy; CFO duyệt; nhân viên xem phiếu lương của mình |
| Sổ thu chi | Kế toán / CFO ghi thu chi theo chi nhánh, trường, danh mục, kèm ảnh chứng từ; "nhập bằng một câu" đọc câu tiếng Việt thành phiếu nháp; tổng hợp; khoá sổ tháng (chỉ CEO mở lại) |
| Báo cáo | Tổng quan theo trường, chuyên cần, suất ăn, công và lương; xuất Excel (CSV) và in / lưu PDF |
| Nhật ký | Mọi thao tác thay đổi đều ghi lại (trước / sau, ai, lúc nào, IP). CEO và CFO xem hết, GĐ chi nhánh xem chi nhánh mình |

"Nhập bằng một câu" chạy bằng quy tắc ngay trên máy chủ, **không gọi dịch vụ AI tính tiền**. Mỗi người có giới hạn lượt
mỗi ngày (`AGENT_DAILY_LIMIT`).

## Chưa làm

- Các nhánh GĐ2, phần cứng (máy chấm công vân tay, camera...), kết nối hệ thống ngoài trong plan.
- **Gửi mã OTP**: hiện mã chỉ ghi vào log máy chủ; với `OTP_MODE=log` mã còn được trả kèm phản hồi để chạy thử.
  Trước khi đưa lên bản thật phải nối gửi email / SMS và đổi `OTP_MODE`, nếu không CEO / CFO không đăng nhập được.
- Chưa deploy: `database_id` trong `wrangler.jsonc` là giá trị giữ chỗ.

## Cấu trúc

```
migrations/*.sql           bảng dữ liệu (thêm file mới thì chạy lại npm run db:migrate:local)
src/index.ts               vào Worker: CSRF (header X-LMS), đăng nhập, định tuyến
src/perm.ts                vai trò, phạm vi, ai cấp được gì
src/auth.ts                cài đặt lần đầu, đăng nhập, OTP, tài khoản của tôi
src/routes/*.ts            API theo phần: org, school, attendance, family, meals, staff, finance, reports
src/meals.ts, src/agent.ts luật suất ăn, đọc câu thu chi
public/js/*.js             trang web (JS thuần, không build)
test/*.test.ts             test chạy trong môi trường Workers (vitest)
```
