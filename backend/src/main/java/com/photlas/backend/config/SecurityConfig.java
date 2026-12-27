package com.photlas.backend.config;

import com.photlas.backend.filter.RateLimitFilter;
import com.photlas.backend.filter.TraceIdFilter;
import com.photlas.backend.security.ConditionalCacheControlHeaderWriter;
import org.springframework.security.web.header.HeaderWriterFilter;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter;
import org.springframework.security.web.util.matcher.RegexRequestMatcher;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import java.util.Arrays;
import java.util.List;

/**
 * Spring Security設定
 * Spec#22: API Rate Limiting - レート制限フィルター追加
 * Spec#23: Production Security Hardening - CSRF保護、環境変数化
 */
@Configuration
@EnableWebSecurity
@org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity
public class SecurityConfig {

    // CORS許可オリジン（環境変数から取得、カンマ区切り）
    @Value("${cors.allowed-origins:http://localhost:5173,http://localhost:3000}")
    private String allowedOriginsConfig;

    // エンドポイントパス定数
    private static final String AUTH_ENDPOINT_PATTERN = "/api/v1/auth/**";
    private static final String PASSWORD_SETUP_CODE_ENDPOINT = "/api/v1/auth/oauth2/password-code";
    private static final String SET_INITIAL_PASSWORD_ENDPOINT = "/api/v1/auth/oauth2/set-password";
    private static final String HEALTH_ENDPOINT = "/api/v1/health";
    private static final String ERROR_ENDPOINT = "/error";
    private static final String SPOTS_ENDPOINT = "/api/v1/spots";
    private static final String SPOTS_ENDPOINT_PATTERN = "/api/v1/spots/**";
    // Spec#127: 本人の PENDING_REVIEW 投稿だけを返すため認証必須。共有キャッシュ対象外。
    private static final String SPOTS_MINE_PENDING_ENDPOINT = "/api/v1/spots/mine-pending";
    private static final String CATEGORIES_ENDPOINT = "/api/v1/categories";
    /** Spec#135: キーワード一覧（公開・SEO のため認証不要）。 */
    private static final String TAGS_ENDPOINT = "/api/v1/tags";
    private static final String PHOTOS_ENDPOINT_PATTERN = "/api/v1/photos/**";
    // Spec#162: 本人の写真の審査の状態だけを返すため認証必須
    private static final String PHOTO_STATUSES_ENDPOINT = "/api/v1/photos/statuses";
    private static final String USER_PROFILE_PATTERN = "/api/v1/users/\\d+";
    private static final String USER_PHOTOS_PATTERN = "/api/v1/users/\\d+/photos.*";
    private static final String API_PATTERN = "/api/**";
    private static final String GEO_ENDPOINT_PATTERN = "/api/v1/geo/**"; // Spec#106: IP国判定（認証不要）
    // Spec#163: アプリの最低バージョン。ログインの前に確かめるため認証不要
    private static final String APP_VERSION_ENDPOINT = "/api/v1/app/version-requirements";

    private final JwtAuthenticationFilter jwtAuthenticationFilter;
    private final RateLimitFilter rateLimitFilter;
    private final TraceIdFilter traceIdFilter;
    private final ApiAuthenticationEntryPoint authenticationEntryPoint;

    public SecurityConfig(JwtAuthenticationFilter jwtAuthenticationFilter,
                          RateLimitFilter rateLimitFilter,
                          TraceIdFilter traceIdFilter,
                          ApiAuthenticationEntryPoint authenticationEntryPoint) {
        this.jwtAuthenticationFilter = jwtAuthenticationFilter;
        this.rateLimitFilter = rateLimitFilter;
        this.traceIdFilter = traceIdFilter;
        this.authenticationEntryPoint = authenticationEntryPoint;
    }

    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }

    /**
     * CORS設定
     * フロントエンドからのクロスオリジンリクエストを許可
     */
    @Bean
    public CorsConfigurationSource corsConfigurationSource() {
        CorsConfiguration configuration = new CorsConfiguration();

        // 許可するオリジンを設定（環境変数から取得）
        List<String> allowedOrigins = Arrays.asList(allowedOriginsConfig.split(","));
        configuration.setAllowedOrigins(allowedOrigins);

        // 許可するHTTPメソッド
        configuration.setAllowedMethods(Arrays.asList("GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"));

        // 許可するヘッダー
        configuration.setAllowedHeaders(Arrays.asList("*"));

        // Spec#163: アプリは API と別のオリジンから通信するため、明示しないと待ち時間を読めない
        configuration.setExposedHeaders(List.of(HttpHeaders.RETRY_AFTER));

        // 認証情報（Cookie、Authorization header等）を許可
        configuration.setAllowCredentials(true);

        // プリフライトリクエストのキャッシュ時間（1時間）
        configuration.setMaxAge(3600L);

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        // Spec#182: ページ（/tags/**・/photo-viewer/**）では Origin を確かめない。CloudFront は、ページの応答を
        // Origin で見分けずにためるので、知らないサイトの Origin で返した 403 が、ほかの人にも返ってしまう。
        // 許可のヘッダーは付かないので、ほかのサイトのスクリプトからページの中身を読めないのは変わらない
        source.registerCorsConfiguration(API_PATTERN, configuration);
        return source;
    }

    @Bean
    public SecurityFilterChain filterChain(HttpSecurity http) throws Exception {
        http
            // CORS設定を有効化
            .cors(cors -> cors.configurationSource(corsConfigurationSource()))
            // Spec#23: CSRF保護の設定
            // JWT認証（stateless）を使用しているためCSRF保護は無効化
            // 理由: JWTはlocalStorageに保存され、リクエストごとに明示的にAuthorizationヘッダーで
            // 送信されるため、ブラウザが自動的にCookieを送信するCSRF攻撃の対象にならない
            .csrf(csrf -> csrf.disable())
            // ステートレスセッション管理（JWT認証使用のため）
            .sessionManagement(session -> session
                .sessionCreationPolicy(SessionCreationPolicy.STATELESS)
            )
            // 認可設定
            .authorizeHttpRequests(authz -> authz
                // Spec#163: ログイン中の本人だけが使う。認証エンドポイントの permitAll より先にマッチさせる
                .requestMatchers(PASSWORD_SETUP_CODE_ENDPOINT, SET_INITIAL_PASSWORD_ENDPOINT).authenticated()
                .requestMatchers(AUTH_ENDPOINT_PATTERN).permitAll()     // 認証エンドポイント
                .requestMatchers(HEALTH_ENDPOINT).permitAll()            // ヘルスチェック
                .requestMatchers(ERROR_ENDPOINT).permitAll()             // エラーページ
                .requestMatchers("/robots.txt").permitAll()               // robots.txt（API ホスト用、検索エンジン向け）
                // Spec#127: 本人の PENDING のみを返す mine-pending は permitAll より先にマッチさせて認証必須にする
                .requestMatchers(SPOTS_MINE_PENDING_ENDPOINT).authenticated()
                .requestMatchers(SPOTS_ENDPOINT, SPOTS_ENDPOINT_PATTERN).permitAll()  // スポット関連（一覧・詳細）
                .requestMatchers(CATEGORIES_ENDPOINT).permitAll()        // カテゴリ一覧
                .requestMatchers(TAGS_ENDPOINT).permitAll()              // Spec#135: キーワード一覧
                .requestMatchers(HttpMethod.GET, "/api/v1/photos/*/tags").permitAll() // Spec#135: 写真ごとのキーワード（公開）
                .requestMatchers(HttpMethod.GET, "/tags/**").permitAll()  // Spec#135: /tags/{slug} SSR ランディング
                .requestMatchers(HttpMethod.HEAD, "/tags/**").permitAll() // Spec#136 §9: HEAD も許可（リンクチェッカー/検証ツール対応）
                .requestMatchers(HttpMethod.GET, "/photo-viewer/**").permitAll() // Spec#58 §6: /photo-viewer/{id} OGP差し込みページ
                .requestMatchers(HttpMethod.HEAD, "/photo-viewer/**").permitAll() // Spec#136 §9: HEAD も許可
                .requestMatchers("/api/v1/ogp/**").permitAll()              // OGPメタタグ
                .requestMatchers("/api/v1/sitemap.xml").permitAll()         // サイトマップインデックス
                .requestMatchers("/api/v1/sitemap-static.xml").permitAll()   // 静的サイトマップ
                .requestMatchers("/api/v1/sitemap-photos-*.xml").permitAll() // 写真サイトマップ
                .requestMatchers("/api/v1/sitemap-tags.xml").permitAll()      // Spec#135: キーワードサイトマップ
                .requestMatchers("/api/v1/internal/**").permitAll()         // Spec#54: 内部API（APIキー認証）
                .requestMatchers(HttpMethod.GET, APP_VERSION_ENDPOINT).permitAll()
                .requestMatchers(GEO_ENDPOINT_PATTERN).permitAll()          // Spec#106: IP国判定エンドポイント
                // Spec#162: 写真閲覧の permitAll より先にマッチさせて認証必須にする
                .requestMatchers(PHOTO_STATUSES_ENDPOINT).authenticated()
                .requestMatchers(HttpMethod.GET, PHOTOS_ENDPOINT_PATTERN).permitAll()  // 写真閲覧
                .requestMatchers(new RegexRequestMatcher(USER_PROFILE_PATTERN, HttpMethod.GET.name())).permitAll()  // ユーザープロフィール閲覧
                .requestMatchers(new RegexRequestMatcher(USER_PHOTOS_PATTERN, HttpMethod.GET.name())).permitAll()   // ユーザー写真一覧閲覧
                .anyRequest().authenticated()  // その他は認証必須
            )
            // 認証エラーハンドリング
            .exceptionHandling(exception -> exception
                .authenticationEntryPoint(authenticationEntryPoint)
            )
            // セキュリティヘッダー
            .headers(headers -> headers
                .frameOptions(frame -> frame.deny())
                .contentTypeOptions(contentType -> {})
                .httpStrictTransportSecurity(hsts -> hsts
                    .includeSubDomains(true)
                    .maxAgeInSeconds(31536000)
                )
                .referrerPolicy(referrer -> referrer
                    .policy(ReferrerPolicyHeaderWriter.ReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN)
                )
            )
            // Spec#127: 対象 8 系統の公開 GET エンドポイントを CDN キャッシュ可能化する。
            // HeaderWriterFilter の直後に挿入することで、HeaderWriterFilter が wrap した
            // response がまだ未 commit のうちに、本 Filter の after-chain ロジックで
            // Cache-Control を上書きできる。これにより HeaderWriterFilter の finally で
            // 走る default CacheControlHeadersWriter は containsHeader をチェックして
            // 上書きをスキップする（既に本 Filter が値をセットしているため）。
            //
            // 通常の servlet filter として登録すると chain.doFilter 戻り時には response が
            // 既に commit されており setHeader が no-op になるため、Spring Security の
            // チェーン内に挿入する必要がある。
            .addFilterAfter(new ConditionalCacheControlHeaderWriter(), HeaderWriterFilter.class)
            // フィルタ順序（Spec#95）:
            //   TraceIdFilter → JwtAuthenticationFilter → RateLimitFilter → UsernamePasswordAuthenticationFilter
            // 理由:
            //   - TraceIdFilter は最前段で MDC に traceId を格納し、以降のログを相関可能にする
            //   - RateLimitFilter は SecurityContext から認証済みユーザーの email を取得して
            //     user:{email} 単位で独立したバケットを持つため、JWT 検証後に動く必要がある
            // 実装: Spring Security は addFilterBefore() で同じ reference を指定すると
            //   登録順に並ぶ（ArrayList.sort の安定性）ため、下記の順で追加すれば
            //   TraceId → Jwt → RateLimit の順に実行される。
            .addFilterBefore(traceIdFilter, UsernamePasswordAuthenticationFilter.class)
            .addFilterBefore(jwtAuthenticationFilter, UsernamePasswordAuthenticationFilter.class)
            .addFilterBefore(rateLimitFilter, UsernamePasswordAuthenticationFilter.class);

        return http.build();
    }
}