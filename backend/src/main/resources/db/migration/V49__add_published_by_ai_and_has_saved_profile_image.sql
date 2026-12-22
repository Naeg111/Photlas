-- Spec#162: 「公開」が AI の審査の結果か、管理者の判断かを見分ける印。
-- AI の「公開」だけは、投稿から1時間以内に届いた AI の「隔離」で上書きする。
-- 今ある写真は1時間を過ぎているので、上書きしない側（FALSE）にしておく。
ALTER TABLE photos ADD COLUMN published_by_ai BOOLEAN NOT NULL DEFAULT FALSE;

-- Spec#162: 一度でもプロフィール画像を保存したことがあるか。最初の保存は「24時間で1回」に数えない。
-- 以前に設定して削除した人は見分けられないため、「ない」として扱う。
ALTER TABLE users ADD COLUMN has_saved_profile_image BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE users SET has_saved_profile_image = TRUE WHERE profile_image_s3_key IS NOT NULL;
