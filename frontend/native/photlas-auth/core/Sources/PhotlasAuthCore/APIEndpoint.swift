import Foundation

/// API の呼び先。暗号化した通信（https）だけを認める。
public struct APIEndpoint: Sendable {
    private let baseURL: URL
    /// Google・LINE のログインの戻り先。API と同じサーバーが戻すので、ここから決める
    let loginCallback: LoginCallback

    /// - Parameter allowsLocalHTTP: 手元のサーバー（`http://localhost`）を認めるか。開発用のビルドだけで true にする
    public init?(_ string: String, allowsLocalHTTP: Bool) {
        guard let components = URLComponents(string: string),
              let url = components.url,
              let host = components.host, !host.isEmpty,
              components.user == nil, components.password == nil
        else { return nil }

        let isLocalHTTP = allowsLocalHTTP && components.scheme == "http" && host == "localhost"
        guard components.scheme == "https" || isLocalHTTP else { return nil }
        baseURL = url
        loginCallback = Self.makeLoginCallback(host: host, isLocalHTTP: isLocalHTTP)
    }

    func url(for path: String) -> URL {
        baseURL.appending(path: "api/v1/\(path)")
    }

    /// Google・LINE のログインを始めるページ
    func authorizationURL(for provider: SocialLoginProvider, codeChallenge: String, language: String) -> URL {
        url(for: "auth/oauth2/authorization/\(provider.rawValue)").appending(queryItems: [
            // app がないと Web のログインとみなされ、アプリに戻ってこない
            URLQueryItem(name: "app", value: "1"),
            URLQueryItem(name: "code_challenge", value: codeChallenge),
            URLQueryItem(name: "lang", value: language)
        ])
    }

    private static func makeLoginCallback(host: String, isLocalHTTP: Bool) -> LoginCallback {
        #if DEBUG
        if isLocalHTTP { return .customScheme }
        #endif
        return .https(host: host, path: "/app/auth/callback")
    }
}
