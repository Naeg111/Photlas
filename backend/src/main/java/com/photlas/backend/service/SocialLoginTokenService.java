package com.photlas.backend.service;

import com.photlas.backend.dto.ClientType;
import com.photlas.backend.dto.SocialLoginResponse;
import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.User;
import com.photlas.backend.exception.AccountSuspendedException;
import org.springframework.stereotype.Service;

/** Spec#163: SNS ログインで本人確認の済んだユーザーに、アプリと Web で違う通行証を発行するサービス。 */
@Service
public class SocialLoginTokenService {

    private final AppSessionService appSessionService;
    private final JwtService jwtService;

    public SocialLoginTokenService(AppSessionService appSessionService, JwtService jwtService) {
        this.appSessionService = appSessionService;
        this.jwtService = jwtService;
    }

    /**
     * 通行証を発行する。アプリには、更新用トークンも発行する。
     *
     * @param user       本人確認の済んだユーザー
     * @param clientType 呼び出し元の種類（null なら Web）
     * @return ログインの結果
     * @throws AccountSuspendedException 停止中の場合
     */
    public SocialLoginResponse issue(User user, ClientType clientType) {
        if (clientType == ClientType.APP) {
            return SocialLoginResponse.loggedInFromApp(appSessionService.start(user));
        }
        if (Integer.valueOf(CodeConstants.ROLE_SUSPENDED).equals(user.getRole())) {
            throw new AccountSuspendedException("アカウントが停止されています");
        }
        return SocialLoginResponse.loggedInFromWeb(
                jwtService.generateTokenWithRole(user.getEmail(), CodeConstants.roleToJwtString(user.getRole())));
    }
}
