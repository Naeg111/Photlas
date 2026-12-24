import CryptoKit
import Foundation

/// OS のログイン画面でログインする相手。Apple は、画面も受け取るものも違うので入れない
public enum SocialLoginProvider: String, Sendable {
    case google
    case line
}

/// 同じメールアドレスのアカウントがすでにあり、連携してよいかの確認が必要なこと
public struct LinkRequest: Sendable, Equatable {
    public let confirmationToken: String
    public let provider: String
}

public enum SocialLoginOutcome: Sendable, Equatable {
    case loggedIn(accessToken: String)
    case linkRequired(LinkRequest)
    /// 利用者が途中で閉じた
    case cancelled
    /// サーバーが、戻り先の URL にエラーコードを付けて断った（停止中・管理者など）
    case refused(code: String)
    /// 最後まで終えられなかった（時間切れ・自分が始めていないログイン・画面を開けなかったなど）
    case incomplete
    case failed(AuthFailure)
}

/// Google・LINE・Apple でのログインを受け持つ。
///
/// 更新用トークンは AuthSession に渡し、画面側には返さない。
public actor SocialLogin {
    public struct Dependencies: Sendable {
        let pendingStore: any PendingLoginStoring
        let loginPage: any LoginPagePresenting
        let appleID: any AppleIDRequesting
        let now: @Sendable () -> Date

        public init(
            pendingStore: any PendingLoginStoring,
            loginPage: any LoginPagePresenting,
            appleID: any AppleIDRequesting,
            now: @escaping @Sendable () -> Date = { Date() }
        ) {
            self.pendingStore = pendingStore
            self.loginPage = loginPage
            self.appleID = appleID
            self.now = now
        }
    }

    private let session: AuthSession
    private let api: AuthAPI
    private let endpoint: APIEndpoint
    private let dependencies: Dependencies
    /// 保管場所に書けなかったときも、アプリが動いている間は続けられるように持つ
    private var pending: PendingLogin?

    public init(session: AuthSession, api: AuthAPI, endpoint: APIEndpoint, dependencies: Dependencies) {
        self.session = session
        self.api = api
        self.endpoint = endpoint
        self.dependencies = dependencies
    }

    /// Google・LINE でログインする。OS のログイン画面を開き、終わるまで待つ。
    ///
    /// - Parameter language: 画面の表示言語。新しく登録する人の言語の設定に使う
    public func logIn(with provider: SocialLoginProvider, language: String) async -> SocialLoginOutcome {
        let pkce = PKCE()
        start(PendingLogin(codeVerifier: pkce.verifier, startedAt: dependencies.now()))
        let url = endpoint.authorizationURL(for: provider, codeChallenge: pkce.challenge, language: language)

        switch await dependencies.loginPage.present(url, callback: endpoint.loginCallback) {
        case .returned(let returnedURL):
            return await finish(returnedURL: returnedURL)
        case .cancelled:
            takePending()
            return .cancelled
        case .failed:
            takePending()
            return .incomplete
        }
    }

    /// 戻り先の URL を受け取って、ログインを終える。
    ///
    /// このアプリで始めたログインでなければ受け付けない。ほかの人が作ったリンクを開かされて、
    /// その人のアカウントにログインしてしまうのを防ぐため。
    public func finish(returnedURL: URL) async -> SocialLoginOutcome {
        guard let pending = takePending(), !pending.isExpired(at: dependencies.now()) else { return .incomplete }

        switch endpoint.loginCallback.readAnswer(in: returnedURL) {
        case .code(let code):
            return await begin(with: api.exchange(code: code, codeVerifier: pending.codeVerifier))
        case .error(let code):
            return .refused(code: code)
        case nil:
            return .incomplete
        }
    }

    /// Apple でログインする。
    public func logInWithApple(language: String) async -> SocialLoginOutcome {
        let nonce = RandomValue.make()
        let hashedNonce = SHA256.hash(data: Data(nonce.utf8)).map { String(format: "%02x", $0) }.joined()

        switch await dependencies.appleID.requestCredential(hashedNonce: hashedNonce) {
        case .credential(let credential):
            return await begin(with: api.logInWithApple(credential, nonce: nonce, language: language))
        case .cancelled:
            return .cancelled
        case .failed:
            return .incomplete
        }
    }

    /// すでにあるアカウントと連携してログインする。
    public func confirmLink(token: String) async -> SocialLoginOutcome {
        await begin(with: api.confirmLink(token: token))
    }
}

private extension SocialLogin {
    func begin(with result: Result<SocialLoginAnswer, AuthFailure>) async -> SocialLoginOutcome {
        switch result {
        case .success(.loggedIn(let tokens)):
            await session.begin(IssuedLogin(
                accessToken: tokens.token,
                refreshToken: tokens.refreshToken,
                // 画面側が取ってきて、saveUser で入れる。その前にアプリが閉じられたら、次の起動でログインし直しになる
                userJSON: "{}"
            ))
            return .loggedIn(accessToken: tokens.token)
        case .success(.linkRequired(let request)):
            return .linkRequired(request)
        case .failure(let failure):
            return .failed(failure)
        }
    }

    func start(_ newPending: PendingLogin) {
        pending = newPending
        try? dependencies.pendingStore.save(newPending)
    }

    /// 途中のログインを取り出す。1回のログインに1回だけ使えるよう、取り出したら消す。
    @discardableResult
    func takePending() -> PendingLogin? {
        let taken = pending ?? (try? dependencies.pendingStore.load())
        pending = nil
        try? dependencies.pendingStore.clear()
        return taken
    }
}
