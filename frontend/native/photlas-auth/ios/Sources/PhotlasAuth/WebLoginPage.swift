import AuthenticationServices
import PhotlasAuthCore
import UIKit

/// Google・LINE のログイン画面を、OS の仕組みで出す。
///
/// 画面の中身はアプリから見えないので、利用者が入れたパスワードをアプリが読むことはない。
@MainActor
final class WebLoginPage: NSObject, LoginPagePresenting {
    private let findWindow: @MainActor () -> UIWindow?
    private var authenticationSession: ASWebAuthenticationSession?
    private var continuation: CheckedContinuation<LoginPageResult, Never>?

    init(findWindow: @escaping @MainActor () -> UIWindow?) {
        self.findWindow = findWindow
    }

    func present(_ url: URL, callback: LoginCallback) async -> LoginPageResult {
        // 続けて押されても、画面は1つだけにする
        guard continuation == nil else { return .failed }
        // アプリは iOS 17.4 以上だけが対象だが、Capacitor が作るパッケージには「17」としか書けないので、ここで確かめる
        guard #available(iOS 17.4, *) else { return .failed }

        return await withCheckedContinuation { continuation in
            self.continuation = continuation
            let session = ASWebAuthenticationSession(url: url, callback: callback.systemCallback) { url, error in
                Task { @MainActor in self.finish(with: Self.makeResult(url: url, error: error)) }
            }
            session.presentationContextProvider = self
            // Safari のログイン状態を使い、Google にログイン済みの人が、アカウントを選ぶだけで済むようにする
            session.prefersEphemeralWebBrowserSession = false
            authenticationSession = session
            if !session.start() { finish(with: .failed) }
        }
    }

    /// 開けなかったときは、start() と完了の処理の両方から呼ばれることがあるので、答えるのは1回だけにする
    private func finish(with result: LoginPageResult) {
        continuation?.resume(returning: result)
        continuation = nil
        authenticationSession = nil
    }

    private static func makeResult(url: URL?, error: (any Error)?) -> LoginPageResult {
        if let url { return .returned(url) }
        let isCancelled = (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin
        return isCancelled ? .cancelled : .failed
    }
}

extension WebLoginPage: ASWebAuthenticationPresentationContextProviding {
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        findWindow() ?? ASPresentationAnchor()
    }
}

@available(iOS 17.4, *)
private extension LoginCallback {
    var systemCallback: ASWebAuthenticationSession.Callback {
        switch self {
        case .https(let host, let path):
            return .https(host: host, path: path)
        #if DEBUG
        case .customScheme:
            return .customScheme(Self.developmentScheme)
        #endif
        }
    }
}
