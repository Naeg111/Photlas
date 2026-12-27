package com.photlas.backend.filter;

import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.Collections;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Spec#182: {@link PrefixIgnoringForwardedHeaderFilter} のテスト。
 */
class PrefixIgnoringForwardedHeaderFilterTest {

    private static final String PATH = "/tags/mountain";

    private final PrefixIgnoringForwardedHeaderFilter filter = new PrefixIgnoringForwardedHeaderFilter();

    /** フィルターを通したあとの、後ろの処理から見えるリクエストを返す。 */
    private HttpServletRequest filtered(MockHttpServletRequest request) throws Exception {
        MockFilterChain chain = new MockFilterChain();
        filter.doFilter(request, new MockHttpServletResponse(), chain);
        return (HttpServletRequest) chain.getRequest();
    }

    @ParameterizedTest
    @ValueSource(strings = {"X-Forwarded-Prefix", "x-forwarded-prefix"})
    @DisplayName("Spec#182 - 細工した X-Forwarded-Prefix を付けても、URL の前に何も付かない")
    void ignoresForgedPrefix(String headerName) throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", PATH);
        request.addHeader(headerName, "/forged");

        HttpServletRequest result = filtered(request);

        assertThat(result.getRequestURI()).isEqualTo(PATH);
        assertThat(result.getContextPath()).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"https://evil.example", "//evil.example", "/%zz"})
    @DisplayName("Spec#182 - URL として読めない X-Forwarded-Prefix を付けても、エラーにならない")
    void doesNotFailOnMalformedPrefix(String prefix) throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", PATH);
        request.addHeader("X-Forwarded-Prefix", prefix);

        assertThat(filtered(request).getRequestURI()).isEqualTo(PATH);
    }

    @Test
    @DisplayName("Spec#182 - 後ろの処理からは、X-Forwarded-Prefix が見えない")
    void hidesPrefixHeaderFromLaterProcessing() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", PATH);
        request.addHeader("X-Forwarded-Prefix", "/forged");
        request.addHeader("Accept-Language", "ja");

        HttpServletRequest result = filtered(request);

        assertThat(result.getHeader("X-Forwarded-Prefix")).isNull();
        assertThat(Collections.list(result.getHeaders("X-Forwarded-Prefix"))).isEmpty();
        assertThat(Collections.list(result.getHeaderNames())).containsExactly("Accept-Language");
    }

    @Test
    @DisplayName("Spec#182 - ALB が付ける X-Forwarded-Proto・X-Forwarded-For は、これまでどおり読む")
    void stillReadsHeadersFromLoadBalancer() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", PATH);
        request.addHeader("X-Forwarded-Proto", "https");
        request.addHeader("X-Forwarded-For", "203.0.113.5, 198.51.100.7");
        request.addHeader("X-Forwarded-Prefix", "/forged");

        HttpServletRequest result = filtered(request);

        assertThat(result.isSecure()).isTrue();
        assertThat(result.getRemoteAddr()).isEqualTo("203.0.113.5");
    }
}
