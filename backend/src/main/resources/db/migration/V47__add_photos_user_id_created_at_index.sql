-- Spec#162: 1人あたり直近24時間の投稿の枚数を、投稿のたびに数えるための索引
CREATE INDEX idx_photos_user_id_created_at ON photos (user_id, created_at);
