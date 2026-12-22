package com.photlas.backend.service;

import com.photlas.backend.dto.LinkedAppSession;
import com.photlas.backend.dto.PendingOAuthLink;
import com.photlas.backend.entity.OAuthLinkConfirmation;
import com.photlas.backend.entity.User;
import com.photlas.backend.entity.UserOAuthConnection;
import com.photlas.backend.exception.ErrorCodes;
import com.photlas.backend.exception.InvalidRequestException;
import com.photlas.backend.repository.OAuthLinkConfirmationRepository;
import com.photlas.backend.repository.UserOAuthConnectionRepository;
import com.photlas.backend.repository.UserRepository;
import com.photlas.backend.util.TokenHasher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.SecureRandom;
import java.time.LocalDateTime;
import java.util.HexFormat;

/**
 * Spec#81 Phase 4g - OAuth アカウントリンク確認サービス（Q1）。
 *
 * <p>既存パスワードアカウントと OAuth 連携を結ぶ前に、ユーザーに明示確認させるための
 * 短命トークン（TTL 5 分）を発行・消費する。
 */
@Service
public class OAuthLinkConfirmationService {

    /** トークン TTL（発行から 5 分）。 */
    static final int TOKEN_TTL_MINUTES = 5;
    /** 生トークンのバイト長（32 バイト → hex 64 文字）。 */
    private static final int TOKEN_BYTES = 32;

    private final OAuthLinkConfirmationRepository repository;
    private final UserRepository userRepository;
    private final UserOAuthConnectionRepository userOAuthConnectionRepository;
    private final AppSessionService appSessionService;
    private final SecureRandom secureRandom = new SecureRandom();

    public OAuthLinkConfirmationService(
            OAuthLinkConfirmationRepository repository,
            UserRepository userRepository,
            UserOAuthConnectionRepository userOAuthConnectionRepository,
            AppSessionService appSessionService) {
        this.repository = repository;
        this.userRepository = userRepository;
        this.userOAuthConnectionRepository = userOAuthConnectionRepository;
        this.appSessionService = appSessionService;
    }

    /**
     * リンク確認トークンを発行する。生トークンのみ呼び出し元に返し、DB には SHA-256 ハッシュを保存する。
     *
     * @param link 確認を待っている連携
     * @return 確認用トークン（生の値）
     */
    @Transactional
    public String issue(PendingOAuthLink link) {
        String rawToken = generateRawToken();
        String hashed = TokenHasher.sha256Hex(rawToken);

        OAuthLinkConfirmation record = new OAuthLinkConfirmation();
        record.setTokenHash(hashed);
        record.setUserId(link.userId());
        record.setProviderCode(link.provider().getCode());
        record.setProviderUserId(link.providerUserId());
        record.setProviderEmail(link.email());
        record.setRefreshToken(link.refreshToken());
        record.setExpiresAt(LocalDateTime.now().plusMinutes(TOKEN_TTL_MINUTES));
        repository.save(record);

        return rawToken;
    }

    /**
     * リンク確認トークンを消費し、UserOAuthConnection を作成する。
     *
     * @throws IllegalArgumentException トークンが無効・期限切れ・消費済み、またはユーザーが
     *         見つからない / ソフトデリートされている場合
     */
    @Transactional
    public User consume(String rawToken) {
        String hashed = TokenHasher.sha256Hex(rawToken);
        OAuthLinkConfirmation record = repository.findByTokenHash(hashed)
                .orElseThrow(() -> new InvalidRequestException(ErrorCodes.INVALID_TOKEN, "リンク確認トークンが無効です"));

        if (record.getConsumedAt() != null) {
            throw new InvalidRequestException(ErrorCodes.TOKEN_ALREADY_USED, "リンク確認トークンは既に使用されています");
        }
        if (record.getExpiresAt() == null || record.getExpiresAt().isBefore(LocalDateTime.now())) {
            throw new InvalidRequestException(ErrorCodes.INVALID_TOKEN, "リンク確認トークンの有効期限が切れています");
        }

        User user = userRepository.findById(record.getUserId())
                .orElseThrow(() -> new InvalidRequestException(ErrorCodes.USER_NOT_FOUND, "対象ユーザーが見つかりません"));
        if (user.getDeletedAt() != null) {
            // [T6] 発行後にソフトデリートされたユーザーは拒否
            throw new InvalidRequestException(ErrorCodes.ACCOUNT_DELETED, "対象ユーザーは退会済みです");
        }

        // UserOAuthConnection を新規作成して保存
        UserOAuthConnection connection = new UserOAuthConnection();
        connection.setUserId(record.getUserId());
        connection.setProviderCode(record.getProviderCode());
        connection.setProviderUserId(record.getProviderUserId());
        connection.setEmail(record.getProviderEmail());
        connection.setEmailVerified(true);
        connection.setRefreshToken(record.getRefreshToken());
        userOAuthConnectionRepository.save(connection);

        // 消費済みにマーク。預かっていたリフレッシュトークンは連携へ移したので消す
        record.setConsumedAt(LocalDateTime.now());
        record.setRefreshToken(null);
        repository.save(record);

        return user;
    }

    /**
     * Spec#163: アプリからの連携の確認。連携を作り、そのままアプリのログインを始める。
     * 管理者や停止中の人を断ったときに連携だけが残らないよう、1つのトランザクションで行う。
     *
     * @param rawToken リンク確認トークン
     * @return 連携したユーザーのメールアドレスと、発行したトークン
     */
    @Transactional
    public LinkedAppSession consumeForApp(String rawToken) {
        User user = consume(rawToken);
        return new LinkedAppSession(user.getEmail(), appSessionService.start(user));
    }

    /**
     * 32 バイトの SecureRandom 値を hex 64 文字で返す。
     */
    private String generateRawToken() {
        byte[] bytes = new byte[TOKEN_BYTES];
        secureRandom.nextBytes(bytes);
        return HexFormat.of().formatHex(bytes);
    }
}
