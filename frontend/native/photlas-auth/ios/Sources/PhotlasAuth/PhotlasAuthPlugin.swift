import Capacitor
import Foundation
import PhotlasAuthCore
import UIKit

/// 画面側（JavaScript）から、ログインの処理を呼べるようにする。
///
/// 更新用トークンは画面側に渡さない。渡す形は `frontend/src/native/photlasAuth.ts` と合わせる。
@objc(PhotlasAuthPlugin)
public final class PhotlasAuthPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PhotlasAuthPlugin"
    public let jsName = "PhotlasAuth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "login", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "loginWithProvider", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "loginWithApple", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finishLogin", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "confirmLink", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "renew", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restore", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveUser", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "logout", returnType: CAPPluginReturnPromise)
    ]

    /// ログインの処理。どちらも、呼び先の設定が正しいときだけ作る
    private struct Services {
        let session: AuthSession
        let socialLogin: SocialLogin
    }

    private var services: Services?

    override public func load() {
        // 呼び先は、画面側から受け取らず、アプリに入れた設定だけから読む
        guard let apiURL = getConfig().getString("apiUrl"),
              let endpoint = APIEndpoint(apiURL, allowsLocalHTTP: Self.isDebugBuild)
        else {
            // 開発用のビルドでは、設定の間違いにすぐ気づけるように止める。配布するアプリでは止まらない
            return assertionFailure("capacitor.config.ts の PhotlasAuth.apiUrl が、使えない値になっている")
        }

        // Capacitor は、画面を作る途中（メインスレッド）でここを呼ぶ
        services = MainActor.assumeIsolated { makeServices(endpoint: endpoint) }
    }

    @MainActor
    private func makeServices(endpoint: APIEndpoint) -> Services {
        let api = AuthAPI(endpoint: endpoint, http: URLSessionHTTPClient())
        let session = AuthSession(
            api: api,
            store: KeychainSessionStore(),
            installMarker: UserDefaultsInstallMarker(),
            onSaveFailure: { [weak self] in
                Task { @MainActor in self?.notifySaveFailure() }
            }
        )
        let findWindow: @MainActor () -> UIWindow? = { [weak self] in self?.bridge?.viewController?.view.window }
        let socialLogin = SocialLogin(session: session, api: api, endpoint: endpoint, dependencies: .init(
            pendingStore: KeychainPendingLoginStore(),
            loginPage: WebLoginPage(findWindow: findWindow),
            appleID: AppleIDPrompt(findWindow: findWindow)
        ))
        return Services(session: session, socialLogin: socialLogin)
    }

    /// 保存できなかったことを画面側に知らせる。トークンやユーザー情報は渡さない。
    ///
    /// 起動した直後は、画面側の準備が済んでいないことがある。受け取る相手ができるまで取っておく。
    private func notifySaveFailure() {
        notifyListeners("saveFailed", data: [:], retainUntilConsumed: true)
    }

    @objc func login(_ call: CAPPluginCall) {
        guard let email = call.getString("email"), let password = call.getString("password") else {
            return call.reject("email and password are required")
        }
        run(call) { await $0.session.login(email: email, password: password).asJSObject }
    }

    @objc func loginWithProvider(_ call: CAPPluginCall) {
        guard let provider = SocialLoginProvider(rawValue: call.getString("provider") ?? ""),
              let language = call.getString("language")
        else { return call.reject("provider and language are required") }
        run(call) { await $0.socialLogin.logIn(with: provider, language: language).asJSObject }
    }

    @objc func loginWithApple(_ call: CAPPluginCall) {
        guard let language = call.getString("language") else { return call.reject("language is required") }
        run(call) { await $0.socialLogin.logInWithApple(language: language).asJSObject }
    }

    /// ログインの戻り先の URL から、アプリが開かれたとき
    @objc func finishLogin(_ call: CAPPluginCall) {
        guard let url = call.getString("url").flatMap(URL.init(string:)) else { return call.reject("url is required") }
        run(call) { await $0.socialLogin.finish(returnedURL: url).asJSObject }
    }

    @objc func confirmLink(_ call: CAPPluginCall) {
        guard let token = call.getString("token") else { return call.reject("token is required") }
        run(call) { await $0.socialLogin.confirmLink(token: token).asJSObject }
    }

    @objc func renew(_ call: CAPPluginCall) {
        run(call) { await $0.session.renew().asJSObject }
    }

    @objc func restore(_ call: CAPPluginCall) {
        run(call) { services in
            guard let login = await services.session.restore() else { return ["status": "loggedOut"] }
            return login.asJSObject
        }
    }

    @objc func saveUser(_ call: CAPPluginCall) {
        guard let userJSON = call.getString("userJson") else { return call.reject("userJson is required") }
        run(call) { services in
            await services.session.saveUser(json: userJSON)
            return [:]
        }
    }

    @objc func logout(_ call: CAPPluginCall) {
        run(call) { services in
            await services.session.logout()
            return [:]
        }
    }

    private func run(_ call: CAPPluginCall, _ work: @escaping (Services) async -> JSObject) {
        guard let services else { return call.reject("apiUrl is not configured") }
        Task { @MainActor in
            // 答えを待つ間に利用者がアプリを閉じても、受け取って保存するまで動けるようにする。
            // 取り替えた更新用トークンを受け取り損ねると、次に使うときに「盗まれた」とみなされ、ログアウトになるため
            let backgroundTask = BackgroundTask()
            call.resolve(await work(services))
            backgroundTask.end()
        }
    }

    private static var isDebugBuild: Bool {
        #if DEBUG
        true
        #else
        false
        #endif
    }
}

/// アプリが裏に回っても、終わるまで少しの間（数十秒）動き続けるための許可
@MainActor
private final class BackgroundTask {
    private var identifier = UIBackgroundTaskIdentifier.invalid

    init() {
        identifier = UIApplication.shared.beginBackgroundTask { [weak self] in
            MainActor.assumeIsolated { self?.end() }
        }
    }

    func end() {
        guard identifier != .invalid else { return }
        UIApplication.shared.endBackgroundTask(identifier)
        identifier = .invalid
    }
}
