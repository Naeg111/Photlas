-- Spec#163: Google・LINE・Apple だけで登録した人が、パスワードを設定するときの確認コード。
-- 送り直すと古いコードは使えなくなるので、1人1行だけ持ち、上書きする。
CREATE TABLE password_setup_codes (
    user_id         BIGINT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    code_hash       VARCHAR(60) NOT NULL,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    expires_at      TIMESTAMP NOT NULL
);
CREATE INDEX idx_password_setup_codes_expires_at ON password_setup_codes (expires_at);

COMMENT ON COLUMN password_setup_codes.code_hash IS
    '確認コードの bcrypt ハッシュ。6桁は総当たりされやすいので、計算に時間のかかる方式にする。生の値は保存しない。';
COMMENT ON COLUMN password_setup_codes.failed_attempts IS '確認コードを間違えた回数。上限に達したコードは使えない。';
