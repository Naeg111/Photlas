import Foundation

/// OS のログイン画面を閉じたときの結果
public enum LoginPageResult: Sendable, Equatable {
    /// ログインを終えて、戻り先の URL で返ってきた
    case returned(URL)
    /// 利用者が途中で閉じた
    case cancelled
    /// 画面を開けなかった
    case failed
}

/// Google・LINE のログインに使う、OS のログイン画面（iOS では ASWebAuthenticationSession）
public protocol LoginPagePresenting: Sendable {
    func present(_ url: URL, callback: LoginCallback) async -> LoginPageResult
}

/// Apple のログインで受け取るもの。どちらもサーバーが Apple に確かめる
public struct AppleCredential: Sendable, Equatable {
    let identityToken: String
    let authorizationCode: String

    public init(identityToken: String, authorizationCode: String) {
        self.identityToken = identityToken
        self.authorizationCode = authorizationCode
    }
}

public enum AppleIDResult: Sendable, Equatable {
    case credential(AppleCredential)
    /// 利用者が途中で閉じた
    case cancelled
    case failed
}

/// iOS の標準機能の、Apple のログイン画面
public protocol AppleIDRequesting: Sendable {
    /// - Parameter hashedNonce: 使い捨ての値の SHA-256。Apple がトークンに入れて返すので、使い回しを見分けられる
    func requestCredential(hashedNonce: String) async -> AppleIDResult
}
