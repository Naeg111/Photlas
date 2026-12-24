import Foundation

/// サーバーが断ったときの答え。画面側が、Web と同じ文言を出すのに使う。
public struct ServerRejection: Sendable, Equatable {
    public let status: Int
    public let body: String
    public let retryAfter: String?
}

/// ログイン関係の通信がうまくいかなかった理由
public enum AuthFailure: Error, Sendable, Equatable {
    /// サーバーが断った
    case rejected(ServerRejection)
    /// 答えが届かなかった（電波なし・時間切れなど）
    case unreachable
    /// 答えは届いたが、中身が決まった形ではない
    case unexpectedAnswer
}

/// ログインで受け取るもの
struct IssuedLogin: Sendable {
    let accessToken: String
    let refreshToken: String
    let userJSON: String
}

/// 取り直しで受け取るもの
struct RenewedTokens: Decodable, Sendable {
    let token: String
    let refreshToken: String
}

/// ログイン関係の API を呼ぶ。
public struct AuthAPI: Sendable {
    private static let loginTimeout: TimeInterval = 30
    /// 起動のときに待たせるので、短めにする
    private static let refreshTimeout: TimeInterval = 10
    private static let logoutTimeout: TimeInterval = 10

    private let endpoint: APIEndpoint
    private let http: any HTTPSending

    public init(endpoint: APIEndpoint, http: any HTTPSending) {
        self.endpoint = endpoint
        self.http = http
    }

    func login(email: String, password: String) async -> Result<IssuedLogin, AuthFailure> {
        // clientType がないと Web とみなされ、更新用トークンが返ってこない
        let body = ["email": email, "password": password, "clientType": "APP"]
        let result = await post("auth/login", body: body, timeout: Self.loginTimeout)
        return result.flatMap { answer in
            Self.parseLogin(answer).map(Result.success) ?? .failure(.unexpectedAnswer)
        }
    }

    func refresh(_ refreshToken: String) async -> Result<RenewedTokens, AuthFailure> {
        let result = await post(
            "auth/refresh", body: ["refreshToken": refreshToken], timeout: Self.refreshTimeout
        )
        return result.flatMap { answer in
            let tokens = try? JSONDecoder().decode(RenewedTokens.self, from: answer)
            return tokens.map(Result.success) ?? .failure(.unexpectedAnswer)
        }
    }

    func logout(_ refreshToken: String) async {
        _ = await post("auth/logout", body: ["refreshToken": refreshToken], timeout: Self.logoutTimeout)
    }

    private func post(
        _ path: String, body: [String: String], timeout: TimeInterval
    ) async -> Result<Data, AuthFailure> {
        guard let data = try? JSONEncoder().encode(body) else { return .failure(.unexpectedAnswer) }
        let request = HTTPRequest(url: endpoint.url(for: path), body: data, timeout: timeout)
        guard let response = try? await http.send(request) else { return .failure(.unreachable) }

        guard (200..<300).contains(response.status) else {
            return .failure(.rejected(ServerRejection(
                status: response.status,
                body: String(decoding: response.body, as: UTF8.self),
                retryAfter: response.retryAfter
            )))
        }
        return .success(response.body)
    }

    /// ユーザー情報は、項目が増えても画面側にそのまま渡せるよう、JSON のまま取り出す。
    private static func parseLogin(_ data: Data) -> IssuedLogin? {
        guard let answer = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let accessToken = answer["token"] as? String,
              let refreshToken = answer["refreshToken"] as? String,
              let user = answer["user"] as? [String: Any],
              let userData = try? JSONSerialization.data(withJSONObject: user)
        else { return nil }

        return IssuedLogin(
            accessToken: accessToken,
            refreshToken: refreshToken,
            userJSON: String(decoding: userData, as: UTF8.self)
        )
    }
}
