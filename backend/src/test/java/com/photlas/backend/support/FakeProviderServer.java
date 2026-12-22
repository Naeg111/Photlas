package com.photlas.backend.support;

import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.interfaces.RSAPublicKey;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Spec#163: テスト用の、Google と Apple の代わりをするサーバー。
 * 本物と同じ形の HTTP で受け答えし、送られてきた内容を記録する。
 */
public final class FakeProviderServer {

    /** 記録した1回の要求。 */
    public record RecordedForm(String path, Map<String, String> form) {}

    public static final String APPLE_KEY_ID = "test-apple-key";
    public static final String GOOGLE_TOKEN_PATH = "/google/token";
    public static final String GOOGLE_USER_INFO_PATH = "/google/userinfo";
    public static final String APPLE_TOKEN_PATH = "/auth/token";
    public static final String APPLE_REVOKE_PATH = "/auth/revoke";
    private static final String APPLE_KEYS_PATH = "/auth/keys";

    private final HttpServer server;
    private final KeyPair appleKeyPair;
    private final List<RecordedForm> recordedForms = new CopyOnWriteArrayList<>();
    private volatile String googleUserInfo = "{}";
    private volatile int appleTokenStatus = 200;
    private volatile String appleTokenBody = "{}";

    public FakeProviderServer(KeyPair appleKeyPair) {
        this.appleKeyPair = appleKeyPair;
        try {
            server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        server.createContext("/", this::handle);
        server.start();
    }

    public String url() {
        return "http://localhost:" + server.getAddress().getPort();
    }

    public void reset() {
        recordedForms.clear();
        googleUserInfo = "{}";
        respondToAppleToken(200, "{}");
    }

    public void setGoogleUser(String subject, String email) {
        googleUserInfo = "{\"sub\":\"" + subject + "\",\"email\":\"" + email + "\"}";
    }

    public void respondToAppleToken(int status, String body) {
        appleTokenStatus = status;
        appleTokenBody = body;
    }

    /** 指定したパスへ送られてきた内容。 */
    public List<Map<String, String>> formsSentTo(String path) {
        return recordedForms.stream().filter(form -> form.path().equals(path)).map(RecordedForm::form).toList();
    }

    private void handle(HttpExchange exchange) throws IOException {
        String path = exchange.getRequestURI().getPath();
        recordedForms.add(new RecordedForm(path, readForm(exchange)));
        switch (path) {
            case GOOGLE_TOKEN_PATH -> respond(exchange, 200,
                    "{\"access_token\":\"google-access\",\"token_type\":\"Bearer\",\"expires_in\":3600}");
            case GOOGLE_USER_INFO_PATH -> respond(exchange, 200, googleUserInfo);
            case APPLE_KEYS_PATH -> respond(exchange, 200, appleKeys());
            case APPLE_TOKEN_PATH -> respond(exchange, appleTokenStatus, appleTokenBody);
            case APPLE_REVOKE_PATH -> respond(exchange, 200, "");
            default -> respond(exchange, 404, "{}");
        }
    }

    private String appleKeys() {
        RSAKey key = new RSAKey.Builder((RSAPublicKey) appleKeyPair.getPublic()).keyID(APPLE_KEY_ID).build();
        return new JWKSet(key).toString();
    }

    private static Map<String, String> readForm(HttpExchange exchange) throws IOException {
        String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        Map<String, String> form = new HashMap<>();
        for (String pair : body.split("&")) {
            String[] parts = pair.split("=", 2);
            if (parts.length == 2) {
                form.put(parts[0], URLDecoder.decode(parts[1], StandardCharsets.UTF_8));
            }
        }
        return form;
    }

    private static void respond(HttpExchange exchange, int status, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, bytes.length == 0 ? -1 : bytes.length);
        try (var out = exchange.getResponseBody()) {
            out.write(bytes);
        }
    }
}
