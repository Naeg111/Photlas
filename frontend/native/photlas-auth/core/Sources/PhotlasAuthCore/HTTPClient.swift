import Foundation

/// サーバーに送る内容。ログイン関係の API はすべて POST と JSON なので、それだけを扱う。
public struct HTTPRequest: Sendable, Equatable {
    public let url: URL
    public let body: Data?
    public let timeout: TimeInterval
}

/// サーバーの答え。画面側に渡すものだけを持つ。
public struct HTTPResponse: Sendable, Equatable {
    public let status: Int
    public let body: Data
    /// 混雑（429）のときに、あと何秒待てばよいか（`Retry-After` ヘッダーの値）
    public let retryAfter: String?

    public init(status: Int, body: Data, retryAfter: String?) {
        self.status = status
        self.body = body
        self.retryAfter = retryAfter
    }
}

/// 通信する部品。テストで差し替えられるように分けている。
public protocol HTTPSending: Sendable {
    /// 答えが届かなかったとき（電波なし・時間切れなど）は、例外を投げる。
    func send(_ request: HTTPRequest) async throws -> HTTPResponse
}

/// iOS の標準の仕組み（URLSession）で通信する。
public final class URLSessionHTTPClient: HTTPSending {
    private let session: URLSession
    private let redirectBlocker = RedirectBlocker()

    public init() {
        session = URLSession(configuration: Self.makeConfiguration())
    }

    /// 答えにはトークンが入っているので、キャッシュや Cookie を端末に残さない。
    static func makeConfiguration() -> URLSessionConfiguration {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        return configuration
    }

    public func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        var urlRequest = URLRequest(url: request.url, timeoutInterval: request.timeout)
        urlRequest.httpMethod = "POST"
        urlRequest.httpBody = request.body
        urlRequest.setValue("application/json", forHTTPHeaderField: "Content-Type")

        let (body, response) = try await session.data(for: urlRequest, delegate: redirectBlocker)
        guard let httpResponse = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        return HTTPResponse(
            status: httpResponse.statusCode,
            body: body,
            retryAfter: httpResponse.value(forHTTPHeaderField: "Retry-After")
        )
    }
}

/// 別の場所への転送に従わない。転送先に、パスワードや更新用トークンを送ってしまうのを防ぐため。
private final class RedirectBlocker: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? {
        nil
    }
}
