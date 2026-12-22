package com.photlas.backend.security;

import com.photlas.backend.service.AuthExchangeService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.env.MockEnvironment;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** {@link AppLoginCallback} のテスト。 */
class AppLoginCallbackTest {

    private static final String FRONTEND_URL = "https://photlas.jp";

    private final AuthExchangeService authExchangeService = mock(AuthExchangeService.class);

    @Test
    @DisplayName("Spec#163 - 独自スキームを許さない設定では、https の戻り先に返す")
    void testUrl_CustomSchemeDisabled_UsesHttps() {
        AppLoginCallback callback = callbackOf(false, "docker");
        when(authExchangeService.issueForLogin(1L, "challenge")).thenReturn("code-1");

        assertThat(callback.urlForLogin(1L, "challenge"))
                .isEqualTo("https://photlas.jp/app/auth/callback?code=code-1");
        assertThat(callback.urlForError("a b&c=#"))
                .isEqualTo("https://photlas.jp/app/auth/callback?error=a+b%26c%3D%23");
    }

    @Test
    @DisplayName("Spec#163 - 独自スキームを許す設定（ローカルの開発用）では、アプリに直接返す")
    void testUrl_CustomSchemeEnabled_UsesCustomScheme() {
        AppLoginCallback callback = callbackOf(true, "docker");

        assertThat(callback.urlForError("USER_SUSPENDED"))
                .isEqualTo("photlas://app/auth/callback?error=USER_SUSPENDED");
    }

    @ParameterizedTest
    @ValueSource(strings = {"prod", "staging"})
    @DisplayName("Spec#163 - 本番とステージングでは、独自スキームを許す設定にしても https の戻り先に返す")
    void testUrl_PublicProfile_AlwaysUsesHttps(String profile) {
        assertThat(callbackOf(true, profile).urlForError("USER_SUSPENDED"))
                .isEqualTo("https://photlas.jp/app/auth/callback?error=USER_SUSPENDED");
    }

    private AppLoginCallback callbackOf(boolean customSchemeEnabled, String profile) {
        MockEnvironment environment = new MockEnvironment();
        environment.setActiveProfiles(profile);
        return new AppLoginCallback(authExchangeService, FRONTEND_URL, customSchemeEnabled, environment);
    }
}
