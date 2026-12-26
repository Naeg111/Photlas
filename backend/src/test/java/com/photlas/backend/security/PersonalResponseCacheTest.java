package com.photlas.backend.security;

import com.photlas.backend.entity.CodeConstants;
import com.photlas.backend.entity.User;
import com.photlas.backend.repository.UserRepository;
import com.photlas.backend.service.JwtService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.mvc.method.RequestMappingInfo;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import java.security.Principal;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Predicate;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Spec#182: 見る人によって変わる応答を、配信の仕組み（CloudFront）にためさせないことを確かめる。
 *
 * <p>CloudFront は、API が返す {@code Cache-Control} に従って応答をためる。個人の応答に
 * {@code max-age} を付けてしまうと、ほかの人に返るおそれがある。</p>
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.MOCK)
@AutoConfigureMockMvc
@ActiveProfiles("test")
class PersonalResponseCacheTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private JwtService jwtService;

    @Autowired
    @Qualifier("requestMappingHandlerMapping")
    private RequestMappingHandlerMapping handlerMapping;

    @Test
    @DisplayName("Spec#182 - キャッシュの対象になる GET の API は、誰が見ても同じ内容だと確かめたものだけ")
    void onlyKnownPublicEndpointsAreCacheable() {
        // 個人の応答をためさせないための、主な守り。次のテストは、引数でログイン中の人を受け取る API しか見つけられない。
        // ここに足すのは、URL だけで応答が決まる (ログイン中の人・ヘッダー・Cookie で変わらない) と確かめてから。
        // 例: /users/{id}/photos は、見ている人を渡さずに getUserPhotos を呼ぶので、本人が見ても審査中の写真は入らない
        assertThat(getPaths(handler -> true).filter(path -> cacheControlOf(path) != null))
                .as("キャッシュの対象の API。増やすときは、URL だけで応答が決まることを確かめる")
                .containsExactlyInAnyOrder(
                        "/api/v1/spots",
                        "/api/v1/categories",
                        "/api/v1/ogp/photo/1",
                        "/api/v1/sitemap.xml",
                        "/api/v1/sitemap-static.xml",
                        "/api/v1/sitemap-photos-1.xml",
                        "/api/v1/sitemap-tags.xml",
                        "/api/v1/users/1",
                        "/api/v1/users/1/photos",
                        "/tags/1",
                        "/photo-viewer/1");
    }

    @Test
    @DisplayName("Spec#182 - ログイン中の人を受け取る GET の API は、どれもキャッシュの対象にならない")
    void personalGetEndpointsAreNeverCacheable() {
        List<String> personalPaths = getPaths(PersonalResponseCacheTest::receivesLoginUser).toList();

        // 調べ方が壊れて1件も見つからないまま、テストが通るのを防ぐ
        assertThat(personalPaths).contains("/api/v1/users/me", "/api/v1/photos/1");
        assertThat(personalPaths).allSatisfy(path -> assertThat(cacheControlOf(path)).as(path).isNull());
    }

    @Test
    @DisplayName("Spec#182 - 個人の情報を返す API の応答には、ためてはいけない印（no-store）が付く")
    @Transactional
    void personalResponseHasNoStore() throws Exception {
        User user = new User("cacheuser", "cache-user@example.com", "unused-password-hash", CodeConstants.ROLE_USER);
        userRepository.save(user);
        String token = jwtService.generateToken(user.getEmail());

        mockMvc.perform(get("/api/v1/users/me").header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, containsString("no-store")));
    }

    private Stream<String> getPaths(Predicate<HandlerMethod> condition) {
        return handlerMapping.getHandlerMethods().entrySet().stream()
                .filter(entry -> acceptsGet(entry.getKey()) && condition.test(entry.getValue()))
                .flatMap(PersonalResponseCacheTest::samplePaths);
    }

    private static boolean acceptsGet(RequestMappingInfo mapping) {
        Set<RequestMethod> methods = mapping.getMethodsCondition().getMethods();
        return methods.isEmpty() || methods.contains(RequestMethod.GET);
    }

    private static boolean receivesLoginUser(HandlerMethod handler) {
        return Arrays.stream(handler.getMethodParameters())
                .anyMatch(parameter -> Principal.class.isAssignableFrom(parameter.getParameterType())
                        || parameter.hasParameterAnnotation(AuthenticationPrincipal.class));
    }

    /**
     * {@code /photos/{photoId}} のような書き方を、{@code /photos/1} のような実際の URL にする。
     * 1 にするのは、キャッシュの対象を決める {@code \d+} と {@code [^/]+} の、どちらにも当てはまるため。
     */
    private static Stream<String> samplePaths(Map.Entry<RequestMappingInfo, HandlerMethod> entry) {
        return entry.getKey().getPatternValues().stream().map(pattern -> pattern.replaceAll("\\{[^/]+}", "1"));
    }

    private static String cacheControlOf(String path) {
        MockHttpServletResponse response = new MockHttpServletResponse();
        try {
            new ConditionalCacheControlHeaderWriter()
                    .doFilter(new MockHttpServletRequest("GET", path), response, new MockFilterChain());
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
        return response.getHeader(HttpHeaders.CACHE_CONTROL);
    }
}
