-- Spec#161: 撮影日時（shot_at）の UTC オフセット（分）と、その出どころを記録する。
-- shot_at − オフセット = 撮影した瞬間の UTC。
-- 出どころ: 1601 = EXIF の OffsetTimeOriginal、1602 = アプリの照合。
-- 既存の写真はオフセットが分からないため、推定で埋めずに NULL のままにする。
ALTER TABLE photos
    ADD COLUMN shot_at_offset_minutes INTEGER,
    ADD COLUMN shot_at_offset_source INTEGER;
