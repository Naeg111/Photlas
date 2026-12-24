import Foundation

/// API の呼び先。暗号化した通信（https）だけを認める。
public struct APIEndpoint: Sendable {
    private let baseURL: URL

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
    }

    func url(for path: String) -> URL {
        baseURL.appending(path: "api/v1/\(path)")
    }
}
