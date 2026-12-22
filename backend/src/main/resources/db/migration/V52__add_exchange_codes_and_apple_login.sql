-- Spec#163: SNS ログインの結果をアプリに渡すための使い捨てコード。60秒で期限切れになり、1回しか使えない。
-- provider_code などは、既存アカウントとの連携の確認が必要なときだけ入る。
CREATE TABLE auth_exchange_codes (
    id               BIGSERIAL PRIMARY KEY,
    code_hash        CHAR(64) NOT NULL UNIQUE,
    user_id          BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    code_challenge   VARCHAR(43) NOT NULL,
    provider_code    SMALLINT,
    provider_user_id VARCHAR(255),
    provider_email   VARCHAR(255),
    expires_at       TIMESTAMP NOT NULL,
    used_at          TIMESTAMP,
    created_at       TIMESTAMP NOT NULL,
    CONSTRAINT chk_aec_provider_code CHECK (provider_code IN (1401, 1402))
);
CREATE INDEX idx_auth_exchange_codes_user_id ON auth_exchange_codes (user_id);
CREATE INDEX idx_auth_exchange_codes_expires_at ON auth_exchange_codes (expires_at);

COMMENT ON COLUMN auth_exchange_codes.code_hash IS '使い捨てコードの SHA-256 ハッシュ（hex 64 文字）。生の値は保存しない。';
COMMENT ON COLUMN auth_exchange_codes.code_challenge IS 'アプリが作った code_verifier の SHA-256（BASE64URL）。始めたアプリだけがコードを使えるようにする。';

-- Spec#163: Sign in with Apple（1403）を足す
ALTER TABLE user_oauth_connections DROP CONSTRAINT chk_uoc_provider_code;
ALTER TABLE user_oauth_connections ADD CONSTRAINT chk_uoc_provider_code CHECK (provider_code IN (1401, 1402, 1403));
ALTER TABLE oauth_link_confirmations DROP CONSTRAINT chk_olc_provider_code;
ALTER TABLE oauth_link_confirmations ADD CONSTRAINT chk_olc_provider_code CHECK (provider_code IN (1401, 1402, 1403));

ALTER TABLE user_oauth_connections ADD COLUMN refresh_token_encrypted BYTEA;
ALTER TABLE user_oauth_connections ADD COLUMN refresh_token_iv BYTEA;
ALTER TABLE oauth_link_confirmations ADD COLUMN refresh_token_encrypted BYTEA;
ALTER TABLE oauth_link_confirmations ADD COLUMN refresh_token_iv BYTEA;

COMMENT ON COLUMN user_oauth_connections.provider_code IS
    'プロバイダ識別コード（1401=GOOGLE, 1402=LINE, 1403=APPLE）。OAuthProvider と整合する。';
COMMENT ON COLUMN user_oauth_connections.refresh_token_encrypted IS
    'Apple のリフレッシュトークンを AES-256-GCM で暗号化した値。退会のときの失効の依頼に使う。';
COMMENT ON COLUMN oauth_link_confirmations.refresh_token_encrypted IS
    '連携が確認されたときに user_oauth_connections へ移す、Apple のリフレッシュトークン（暗号化した値）。';
