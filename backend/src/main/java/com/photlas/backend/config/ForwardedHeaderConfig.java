package com.photlas.backend.config;

import com.photlas.backend.filter.PrefixIgnoringForwardedHeaderFilter;
import jakarta.servlet.DispatcherType;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;
import org.springframework.web.filter.ForwardedHeaderFilter;

/**
 * Spec#182: 中継サーバー（ALB）が付けるヘッダーの読み方の設定。
 *
 * <p>Spring Boot は、この型の登録があると、標準のフィルターを登録しない。そのため、
 * 細工された {@code X-Forwarded-Prefix} を無視するフィルターに置き換わる。</p>
 */
@Configuration
@ConditionalOnProperty(name = "server.forward-headers-strategy", havingValue = "framework")
public class ForwardedHeaderConfig {

    /**
     * 標準のフィルターと同じ順番・同じ対象で登録する。
     *
     * @return {@code X-Forwarded-Prefix} を無視するフィルターの登録
     */
    @Bean
    public FilterRegistrationBean<ForwardedHeaderFilter> forwardedHeaderFilter() {
        FilterRegistrationBean<ForwardedHeaderFilter> registration =
                new FilterRegistrationBean<>(new PrefixIgnoringForwardedHeaderFilter());
        registration.setDispatcherTypes(DispatcherType.REQUEST, DispatcherType.ASYNC, DispatcherType.ERROR);
        registration.setOrder(Ordered.HIGHEST_PRECEDENCE);
        return registration;
    }
}
