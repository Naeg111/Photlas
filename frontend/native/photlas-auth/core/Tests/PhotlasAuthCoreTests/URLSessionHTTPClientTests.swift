import XCTest
@testable import PhotlasAuthCore

/// Spec#163: 実際に通信する部品のテスト（この Mac の中のサーバーと通信する）
final class URLSessionHTTPClientTests: XCTestCase {
    private var server: LocalHTTPServer?

    override func tearDown() {
        server?.stop()
    }

    private func send(to path: String, answers: [String: String]) async throws -> HTTPResponse {
        let server = try LocalHTTPServer(answers: answers)
        self.server = server
        let baseURL = try await server.start()
        let body = Data(#"{"refreshToken":"secret"}"#.utf8)
        let request = HTTPRequest(url: baseURL.appending(path: path), body: body, timeout: 5)
        return try await URLSessionHTTPClient().send(request)
    }

    func test_send_always_postsJSONAndReturnsAnswer() async throws {
        // When
        let response = try await send(to: "login", answers: [
            "/login": "HTTP/1.1 429 Too Many Requests\r\nRetry-After: 30\r\nContent-Length: 2\r\n\r\n{}"
        ])

        // Then
        let sent = try XCTUnwrap(server?.requests.first)
        XCTAssertTrue(sent.hasPrefix("POST /login "))
        XCTAssertTrue(sent.contains("Content-Type: application/json"))
        XCTAssertTrue(sent.hasSuffix(#"{"refreshToken":"secret"}"#))
        XCTAssertEqual(response, HTTPResponse(status: 429, body: Data("{}".utf8), retryAfter: "30"))
    }

    func test_send_redirected_doesNotSendTokenToNewLocation() async throws {
        // Given: 307 の転送に従うと、同じ本文（更新用トークン）を転送先にも送ってしまう
        let answers = [
            "/refresh": "HTTP/1.1 307 Temporary Redirect\r\nLocation: /stolen\r\nContent-Length: 0\r\n\r\n",
            "/stolen": "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}"
        ]

        // When
        let response = try await send(to: "refresh", answers: answers)

        // Then
        XCTAssertEqual(response.status, 307)
        XCTAssertEqual(server?.requests.count, 1)
    }

    func test_makeConfiguration_always_keepsNothingOnDevice() {
        let configuration = URLSessionHTTPClient.makeConfiguration()

        XCTAssertNil(configuration.urlCache)
        XCTAssertNil(configuration.httpCookieStorage)
        XCTAssertNil(configuration.urlCredentialStorage)
    }
}
