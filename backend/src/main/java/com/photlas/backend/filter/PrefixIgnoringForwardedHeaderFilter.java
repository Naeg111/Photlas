package com.photlas.backend.filter;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.web.filter.ForwardedHeaderFilter;

import java.io.IOException;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;

/**
 * Spec#182: {@code X-Forwarded-Prefix} だけを無視する {@link ForwardedHeaderFilter}。
 *
 * <p>標準のフィルターは、このヘッダーの値を、アプリの URL の前に付ける。Photlas の CloudFront と ALB は
 * このヘッダーを付けないので、届くのは外から細工されたものだけ。読んでしまうと、リンクの壊れた
 * {@code noindex} のページや、500 の応答が作られ、CloudFront にためられて、ほかの人にも返る。</p>
 *
 * <p>ALB が付ける {@code X-Forwarded-Proto} などは、これまでどおり読む（ログインの戻り先の URL を
 * https で作るために要る）。</p>
 */
public class PrefixIgnoringForwardedHeaderFilter extends ForwardedHeaderFilter {

    private static final String IGNORED_HEADER = "X-Forwarded-Prefix";

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        super.doFilterInternal(new WithoutPrefixRequest(request), response, filterChain);
    }

    /** {@code X-Forwarded-Prefix} が届いていないように見せるリクエスト。 */
    private static class WithoutPrefixRequest extends HttpServletRequestWrapper {

        WithoutPrefixRequest(HttpServletRequest request) {
            super(request);
        }

        @Override
        public String getHeader(String name) {
            return IGNORED_HEADER.equalsIgnoreCase(name) ? null : super.getHeader(name);
        }

        @Override
        public Enumeration<String> getHeaders(String name) {
            return IGNORED_HEADER.equalsIgnoreCase(name) ? Collections.emptyEnumeration() : super.getHeaders(name);
        }

        @Override
        public Enumeration<String> getHeaderNames() {
            List<String> names = Collections.list(super.getHeaderNames());
            names.removeIf(IGNORED_HEADER::equalsIgnoreCase);
            return Collections.enumeration(names);
        }
    }
}
