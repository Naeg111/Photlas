-- Spec#163: アプリのログインを保つための更新用トークン。使うたびに取り替え、1つのトークンに1行。
-- family_id は、1回のログイン（端末）ごとの系列。使い回しを見つけたら系列ごと無効にする。
-- 使い終わった行も、使い回しを見分けるために期限まで残す。
CREATE TABLE refresh_tokens (
    id               BIGSERIAL PRIMARY KEY,
    token_hash       CHAR(64) NOT NULL UNIQUE,
    user_id          BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    family_id        UUID NOT NULL,
    expires_at       TIMESTAMP NOT NULL,
    used_at          TIMESTAMP,
    revoked_at       TIMESTAMP,
    grace_ciphertext BYTEA,
    grace_iv         BYTEA,
    created_at       TIMESTAMP NOT NULL
);
CREATE INDEX idx_refresh_tokens_user_id ON refresh_tokens (user_id);
CREATE INDEX idx_refresh_tokens_family_id ON refresh_tokens (family_id);
CREATE INDEX idx_refresh_tokens_expires_at ON refresh_tokens (expires_at);
CREATE INDEX idx_refresh_tokens_grace_used_at ON refresh_tokens (used_at) WHERE grace_ciphertext IS NOT NULL;

COMMENT ON COLUMN refresh_tokens.token_hash IS '更新用トークンの SHA-256 ハッシュ（hex 64 文字）。生の値は保存しない。';
COMMENT ON COLUMN refresh_tokens.grace_ciphertext IS '取り替えで出した次のトークンを暗号化した控え。取り替えから60秒だけ使い、その後は消す。';
