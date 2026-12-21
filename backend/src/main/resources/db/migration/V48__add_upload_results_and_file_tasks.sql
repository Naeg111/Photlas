-- Spec#162: アップロードしたファイルの処理の結果（審査の結果・プレビュー画像）を、写真やプロフィール画像の
-- 保存より先に届いたときに取っておく。1つのキーに1行。
-- 「隔離」（1003）の行は、同じファイルの投稿・設定を断り続けるため、退会の物理削除まで残す。
CREATE TABLE upload_results (
    s3_object_key       VARCHAR(255) PRIMARY KEY,
    user_id             BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    moderation_status   INTEGER,
    ai_confidence_score DOUBLE PRECISION,
    detected_labels     TEXT,
    lqip_data_url       TEXT,
    created_at          TIMESTAMP NOT NULL
);
CREATE INDEX idx_upload_results_user_id ON upload_results (user_id);

-- Spec#162: アップロードしたファイルを、あとから S3 で動かす予約（隔離の場所への移動・削除）。
-- アップロード URL の期限（10分）が切れてから動かすため、DB に持って定期処理で行う。終わった行は消す。
-- uploaded_at は、ファイルを置いた時刻か、それより後の時刻。
CREATE TABLE upload_file_tasks (
    id                BIGSERIAL PRIMARY KEY,
    s3_object_key     VARCHAR(255) NOT NULL UNIQUE,
    user_id           BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    photo_id          BIGINT REFERENCES photos (photo_id) ON DELETE CASCADE,
    task_type         INTEGER NOT NULL,
    uploaded_at       TIMESTAMP NOT NULL,
    is_original_moved BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX idx_upload_file_tasks_user_id ON upload_file_tasks (user_id);
CREATE INDEX idx_upload_file_tasks_photo_id ON upload_file_tasks (photo_id);
CREATE INDEX idx_upload_file_tasks_uploaded_at ON upload_file_tasks (uploaded_at);
