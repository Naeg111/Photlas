package com.photlas.backend.service;

import com.photlas.backend.dto.ClientType;
import com.photlas.backend.dto.ExchangeCodeRequest;
import com.photlas.backend.dto.PendingOAuthLink;
import com.photlas.backend.dto.SocialLoginResponse;
import com.photlas.backend.entity.AuthExchangeCode;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.InvalidExchangeCodeException;
import com.photlas.backend.repository.AuthExchangeCodeRepository;
import com.photlas.backend.util.Pkce;
import com.photlas.backend.util.TokenGenerator;
import com.photlas.backend.util.TokenHasher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.Optional;

/**
 * Spec#163: SNS ログインの結果を、使い捨てコードでアプリに渡すサービス。
 *
 * <p>通行証を URL に出さないため、URL にはコードだけを付ける。コードは、ログインを始めたアプリだけが持つ
 * {@code code_verifier} がないと使えないので、URL を見られても通行証は取られない。</p>
 */
@Service
public class AuthExchangeService {

    private static final Duration CODE_TTL = Duration.ofSeconds(60);

    private final AuthExchangeCodeRepository codeRepository;
    private final RowLockService rowLockService;
    private final OAuthLinkConfirmationService linkConfirmationService;
    private final SocialLoginTokenService tokenService;
    private final Clock clock;

    public AuthExchangeService(
            AuthExchangeCodeRepository codeRepository,
            RowLockService rowLockService,
            OAuthLinkConfirmationService linkConfirmationService,
            SocialLoginTokenService tokenService,
            Clock clock) {
        this.codeRepository = codeRepository;
        this.rowLockService = rowLockService;
        this.linkConfirmationService = linkConfirmationService;
        this.tokenService = tokenService;
        this.clock = clock;
    }

    /**
     * ログインできたユーザーのコードを発行する。
     *
     * @param userId        ユーザー ID
     * @param codeChallenge ログインの開始時に受け取った値
     * @return 使い捨てコード（生の値）
     */
    @Transactional
    public String issueForLogin(Long userId, String codeChallenge) {
        String rawCode = TokenGenerator.generateSecureToken();
        codeRepository.save(newCode(rawCode, userId, codeChallenge));
        return rawCode;
    }

    /**
     * 既存アカウントとの連携の確認が必要なときのコードを発行する。
     *
     * @param link          確認を待っている連携
     * @param codeChallenge ログインの開始時に受け取った値
     * @return 使い捨てコード（生の値）
     */
    @Transactional
    public String issueForLink(PendingOAuthLink link, String codeChallenge) {
        String rawCode = TokenGenerator.generateSecureToken();
        AuthExchangeCode code = newCode(rawCode, link.userId(), codeChallenge);
        code.attachPendingLink(link);
        codeRepository.save(code);
        return rawCode;
    }

    /**
     * コードを、通行証か、連携の確認用トークンに取り替える。
     *
     * @param request コードと code_verifier
     * @return ログインの結果
     * @throws InvalidExchangeCodeException コードが無効・期限切れ・使用済み、または code_verifier が違う場合
     */
    @Transactional
    public SocialLoginResponse exchange(ExchangeCodeRequest request) {
        AuthExchangeCode code = codeRepository.findByCodeHash(TokenHasher.sha256Hex(request.code()))
                .filter(found -> Pkce.matches(request.codeVerifier(), found.getCodeChallenge()))
                .orElseThrow(AuthExchangeService::invalidCode);
        // 退会などの処理とお互いを待って止まらないよう、コードの行より先にユーザーの行をロックする
        User user = rowLockService.findAndLockUser(code.getUserId()).orElseThrow(AuthExchangeService::invalidCode);
        LocalDateTime now = LocalDateTime.now(clock);
        if (!code.getExpiresAt().isAfter(now) || codeRepository.markUsed(code.getId(), now) == 0) {
            throw invalidCode();
        }

        Optional<PendingOAuthLink> pendingLink = code.getPendingLink();
        return pendingLink.isPresent()
                ? SocialLoginResponse.linkRequired(
                        linkConfirmationService.issue(pendingLink.get()), pendingLink.get().provider())
                : logIn(user, request.clientType());
    }

    private SocialLoginResponse logIn(User user, ClientType clientType) {
        // コードを出したあとに退会した人は、もう一度 SNS でログインしたときに復旧する
        if (user.getDeletedAt() != null) {
            throw invalidCode();
        }
        return tokenService.issue(user, clientType);
    }

    private AuthExchangeCode newCode(String rawCode, Long userId, String codeChallenge) {
        LocalDateTime now = LocalDateTime.now(clock);
        return new AuthExchangeCode(TokenHasher.sha256Hex(rawCode), userId, codeChallenge, now, now.plus(CODE_TTL));
    }

    private static InvalidExchangeCodeException invalidCode() {
        return new InvalidExchangeCodeException("使い捨てコードが無効です");
    }
}
