import Foundation

/// ログインできたときに、画面側へ渡すもの
public struct LoginResult: Sendable, Equatable {
    public let accessToken: String
    public let userJSON: String
}

/// 取り直しの結果
public enum RenewalOutcome: Sendable, Equatable {
    case renewed(accessToken: String)
    /// ログインが切れた。ログインし直しが必要
    case invalid
    /// 今は取り直せない（電波なし・混雑・故障・メンテナンス）。ログインは保つ
    case unavailable(code: String?)
}

/// 起動したときに、画面側へ渡すもの
public struct RestoredLogin: Sendable, Equatable {
    public let accessToken: String
    public let userJSON: String
    /// 通行証が新しいか。false なら、前回の通行証（切れているかもしれない）
    public let isRenewed: Bool
    /// 取り直せなかった理由のエラーコード（メンテナンス中かを見分けるのに使う）
    public let code: String?
}

/// アプリのログインを受け持つ。更新用トークンは、この中と保管場所だけで扱い、外に出さない。
///
/// 同時に呼ばれても順番が乱れないよう、actor にしている。
public actor AuthSession {
    static let maxUserJSONBytes = 10_000
    private static let refreshTokenInvalidCode = "REFRESH_TOKEN_INVALID"

    private let api: AuthAPI
    private let store: any SessionStoring
    private let installMarker: any InstallMarking
    private let onSaveFailure: @Sendable () -> Void
    private let willEndLogin: LoginEndHandlers.Handler

    /// 保管場所から読んだ、または最後に書いた内容
    private var current: StoredSession?
    /// ログインを消したか。消し損ねた中身が保管場所に残っていても、読み直さないための目印
    private var hasForgottenLogin = false
    private var hasReportedSaveFailure = false
    private var ongoingRenewal: Task<RenewalOutcome, Never>?
    /// ログイン・ログアウトのたびに増やす。待っている間に変わっていたら、届いた答えは前のログインのもの
    private var generation = 0

    /// - Parameters:
    ///   - onSaveFailure: 保管場所に保存できなかったときに呼ぶ。起動してから1回だけ
    ///   - willEndLogin: ログインの情報を消す直前に呼ぶ。位置の記録などを、ログインの情報より先に消すため
    public init(
        api: AuthAPI,
        store: any SessionStoring,
        installMarker: any InstallMarking,
        onSaveFailure: @escaping @Sendable () -> Void,
        willEndLogin: @escaping LoginEndHandlers.Handler
    ) {
        self.api = api
        self.store = store
        self.installMarker = installMarker
        self.onSaveFailure = onSaveFailure
        self.willEndLogin = willEndLogin
    }

    /// メールアドレスとパスワードでログインする。
    public func login(email: String, password: String) async -> Result<LoginResult, AuthFailure> {
        let result = await api.login(email: email, password: password)
        return result.map { issued in
            begin(issued)
            return LoginResult(accessToken: issued.accessToken, userJSON: issued.userJSON)
        }
    }

    /// 受け取ったログインを始める。前のログインが残っていれば消す。
    func begin(_ issued: IssuedLogin) {
        forget()
        let isSaved = keep(StoredSession(
            refreshToken: issued.refreshToken,
            accessToken: issued.accessToken,
            userJSON: issued.userJSON
        ))
        // 保存できていないのに目印を付けると、消し損ねた前の人のログインを、次の起動で読み戻してしまう
        if isSaved { installMarker.mark() }
    }

    /// 通行証を取り直す。同時に何度呼ばれても、通信は1回にまとめる。
    ///
    /// 更新用トークンは使うたびに替わるので、2回送ると、2回目が「盗まれた」とみなされるおそれがある。
    public func renew() async -> RenewalOutcome {
        if let ongoingRenewal { return await ongoingRenewal.value }

        let renewal = Task { await renewOnce() }
        ongoingRenewal = renewal
        let outcome = await renewal.value
        if ongoingRenewal == renewal { ongoingRenewal = nil }
        return outcome
    }

    /// アプリを起動したときに、前のログインの続きから始める。ログインしていなければ nil を返す。
    public func restore() async -> RestoredLogin? {
        guard let saved = loadForThisInstallation() else { return nil }

        switch await renew() {
        case .renewed(let accessToken):
            return RestoredLogin(accessToken: accessToken, userJSON: saved.userJSON, isRenewed: true, code: nil)
        case .unavailable(let code):
            return RestoredLogin(accessToken: saved.accessToken, userJSON: saved.userJSON, isRenewed: false, code: code)
        case .invalid:
            return nil
        }
    }

    /// 次に起動したときに出すユーザー情報を保存する。
    ///
    /// ログインしていなければ何もしない。ログアウトと入れ違いに届いた情報で、消したログインを作り直さないため。
    public func saveUser(json: String) {
        guard json.utf8.count <= Self.maxUserJSONBytes, let session = try? loadCurrent() else { return }
        keep(StoredSession(
            refreshToken: session.refreshToken, accessToken: session.accessToken, userJSON: json
        ))
    }

    /// ログアウトする。電波がなくても、端末の中のログインは必ず消す。
    ///
    /// 取り直しと入れ違いになり、取り替える前の更新用トークンを送っても、サーバーは新しいほうも一緒に無効にする。
    /// 保管場所を読めないときは、サーバーには知らせられず、更新用トークンは期限が来るまで残る。
    /// ログイン中は `current` に入っているので、これが起きるのは、起動したときに読めなかった場合だけ。
    ///
    /// - Parameter end: メールアドレスの変更などで、利用者が選ばずにログアウトになるときは `.expired`
    public func logout(as end: LoginEnd = .byUser) async {
        let refreshToken = (try? loadCurrent())?.refreshToken
        forget(end)
        guard let refreshToken else { return }
        await api.logout(refreshToken)
    }
}

private extension AuthSession {
    func renewOnce() async -> RenewalOutcome {
        let startedGeneration = generation
        let session: StoredSession
        do {
            guard let loaded = try loadCurrent() else { return .invalid }
            session = loaded
        } catch {
            return .unavailable(code: nil)
        }

        let result = await api.refresh(session.refreshToken)
        // 待っている間にログアウトしていたら、届いたトークンでログインを復活させない。
        // 別の人がログインしていても、その人の通行証は渡さない（前の人のユーザー情報と組み合わさるのを防ぐ）
        guard generation == startedGeneration else { return .invalid }

        switch result {
        case .success(let tokens): return finishRenewal(with: tokens, userJSON: session.userJSON)
        case .failure(let failure): return handleRenewalFailure(failure)
        }
    }

    func finishRenewal(with tokens: IssuedTokens, userJSON: String) -> RenewalOutcome {
        keep(StoredSession(
            refreshToken: tokens.refreshToken,
            accessToken: tokens.token,
            // 待っている間に saveUser で変わっていれば、新しいほうを残す
            userJSON: current?.userJSON ?? userJSON
        ))
        return .renewed(accessToken: tokens.token)
    }

    func handleRenewalFailure(_ failure: AuthFailure) -> RenewalOutcome {
        guard case .rejected(let rejection) = failure else { return .unavailable(code: nil) }

        let code = Self.errorCode(in: rejection.body)
        // 専用のコードがない 401 は、途中の機器などが返したものかもしれないので、ログインを保つ
        guard rejection.status == 401, code == Self.refreshTokenInvalidCode else {
            return .unavailable(code: code)
        }
        forget(.expired)
        return .invalid
    }

    func loadCurrent() throws -> StoredSession? {
        if current == nil && !hasForgottenLogin { current = try store.load() }
        return current
    }

    /// 保存できたかを返す。保存できなくても、アプリを閉じるまでは使える。次に起動したときは、ログインし直しになる
    @discardableResult
    func keep(_ session: StoredSession) -> Bool {
        current = session
        let isSaved = (try? store.save(session)) != nil
        if !isSaved { reportSaveFailure() }
        return isSaved
    }

    /// 保管場所が壊れていると続けて失敗するので、知らせるのは起動してから1回だけにする
    func reportSaveFailure() {
        guard !hasReportedSaveFailure else { return }
        hasReportedSaveFailure = true
        onSaveFailure()
    }

    /// 保管場所からも消せたかを返す。
    ///
    /// 消せなければ目印を外し、次に起動したときに「入れ直した」とみなして、もう一度消す。
    @discardableResult
    func forget(_ end: LoginEnd = .byUser) -> Bool {
        willEndLogin(end)
        generation += 1
        ongoingRenewal = nil
        current = nil
        hasForgottenLogin = true
        let isCleared = (try? store.clear()) != nil
        if !isCleared { installMarker.unmark() }
        return isCleared
    }

    /// 保存されているログインを読む。アプリを入れ直した最初の起動なら、前のログインを消して nil を返す。
    func loadForThisInstallation() -> StoredSession? {
        // 先に保管場所を読む。読めない状態で目印だけを見ると、読めないだけなのに「入れ直した」とみなして消してしまう
        let saved: StoredSession?
        do { saved = try loadCurrent() } catch { return nil }

        if installMarker.hasMark { return saved }
        if forget() { installMarker.mark() }
        return nil
    }

    static func errorCode(in body: String) -> String? {
        struct ErrorBody: Decodable { let code: String? }
        return try? JSONDecoder().decode(ErrorBody.self, from: Data(body.utf8)).code
    }
}
