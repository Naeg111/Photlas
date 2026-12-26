package com.photlas.backend.security;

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
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.mvc.method.RequestMappingInfo;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import java.security.Principal;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;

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
    @Qualifier("requestMappingHandlerMapping")
    private RequestMappingHandlerMapping handlerMapping;

    @Test
    @DisplayName("Spec#182 - ログイン中の人を受け取る GET の API は、どれもキャッシュの対象にならない")
    void personalGetEndpointsAreNeverCacheable() {
        List<String> personalPaths = personalGetPaths();

        // 調べ方が壊れて1件も見つからないまま、テストが通るのを防ぐ
        assertThat(personalPaths).contains("/api/v1/users/me", "/api/v1/photos/1");
        assertThat(personalPaths).allSatisfy(path -> assertThat(cacheControlOf(path)).as(path).isNull());
    }

    @Test
    @DisplayName("Spec#182 - 個人の情報を返す API の応答には、ためてはいけない印（no-store）が付く")
    void personalResponseHasNoStore() throws Exception {
        mockMvc.perform(get("/api/v1/users/me"))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, containsString("no-store")));
    }

    private List<String> personalGetPaths() {
        return handlerMapping.getHandlerMethods().entrySet().stream()
                .filter(entry -> acceptsGet(entry.getKey()) && receivesLoginUser(entry.getValue()))
                .flatMap(PersonalResponseCacheTest::samplePaths)
                .toList();
    }

    private static boolean acceptsGet(RequestMappingInfo mapping) {
        Set<RequestMethod> methods = mapping.getMethodsCondition().getMethods();
        return methods.isEmpty() || methods.contains(RequestMethod.GET);
    }

    private static boolean receivesLoginUser(HandlerMethod handler) {
        return Arrays.stream(handler.getMethodParameters())
                .anyMatch(parameter -> Principal.class.isAssignableFrom(parameter.getParameterType()));
    }

    /** {@code /photos/{photoId}} のような書き方を、{@code /photos/1} のような実際の URL にする */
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
