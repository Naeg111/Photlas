-- Spec#165: 撮影場所を何で決めたか（出どころ）と、照合で決めた場所の信頼度を記録する。
-- 出どころ: 1501 = EXIF の GPS、1502 = アプリの照合（位置の記録）、1503 = 手動。
-- 信頼度: 1801 = 高、1802 = 中、1803 = 低。照合で決めた写真（1502）だけに入れる。
-- 既存の写真の出どころは、location_from_exif から決める。
ALTER TABLE photos
    ADD COLUMN location_source INTEGER NOT NULL DEFAULT 1503,
    ADD COLUMN location_confidence INTEGER;

UPDATE photos SET location_source = 1501 WHERE location_from_exif;
