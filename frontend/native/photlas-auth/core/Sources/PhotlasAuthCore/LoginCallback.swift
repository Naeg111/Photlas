import Foundation

/// Google・LINE のログインのあとに、サーバーがアプリへ戻すときの URL
public enum LoginCallback: Sendable, Equatable {
    /// 本物のアプリだけが受け取れる URL
    case https(host: String, path: String)
    #if DEBUG
    /// `photlas://app/auth/callback`。ほかのアプリも名乗れるので、手元のサーバーで試す開発用のビルドにだけ入れる
    case customScheme
    #endif

    /// 戻り先の URL に付いてくるもの
    enum Answer: Equatable {
        /// 通行証に取り替えられる使い捨てコード
        case code(String)
        case error(String)
    }

    /// 戻り先の URL を読む。違う場所の URL や、形の崩れた URL なら nil を返す。
    func readAnswer(in url: URL) -> Answer? {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false), isPlace(of: components),
              let item = components.queryItems?.first, components.queryItems?.count == 1,
              let value = item.value, !value.isEmpty
        else { return nil }

        switch item.name {
        case "code": return .code(value)
        case "error": return .error(value)
        default: return nil
        }
    }

    private func isPlace(of url: URLComponents) -> Bool {
        guard url.port == nil, url.user == nil else { return false }
        switch self {
        case .https(let host, let path):
            return url.scheme == "https" && url.host == host && url.path == path
        #if DEBUG
        case .customScheme:
            return url.scheme == Self.developmentScheme && url.host == "app" && url.path == "/auth/callback"
        #endif
        }
    }

    #if DEBUG
    public static let developmentScheme = "photlas"
    #endif
}
