-- Nhận xét có tiêu đề do người viết tự đặt (kỳ vẫn tự ghi theo tháng viết).
ALTER TABLE comments ADD COLUMN title TEXT;
