-- Hình thức học của học viên: bán trú (về nhà buổi tối) hoặc nội trú (ở lại trường trong tuần).
--  - Nội trú: phụ huynh đăng ký ở lại Thứ Bảy, Chủ nhật (bảng overnight_requests có sẵn).
--  - Bán trú: phụ huynh đăng ký ăn tối từng ngày (bảng dinner_requests).
ALTER TABLE students ADD COLUMN residency TEXT NOT NULL DEFAULT 'day' CHECK (residency IN ('day','boarding'));

CREATE TABLE dinner_requests (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id),
  date TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
  requested_by TEXT NOT NULL,
  requested_at INTEGER NOT NULL,
  late INTEGER NOT NULL DEFAULT 0,    -- quản lý trường thêm sau giờ chốt bữa tối
  UNIQUE (student_id, date)
);
CREATE INDEX dinner_date ON dinner_requests(date);
