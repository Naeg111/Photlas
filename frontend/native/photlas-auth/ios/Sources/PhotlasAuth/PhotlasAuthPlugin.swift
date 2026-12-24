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
        CAPPluginMethod(name: "renew", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restore", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveUser", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "logout", returnType: CAPPluginReturnPromise)
    ]

    private var session: AuthSession?

    override public func load() {
        // 呼び先は、画面側から受け取らず、アプリに入れた設定だけから読む
        guard let apiURL = getConfig().getString("apiUrl"),
              let endpoint = APIEndpoint(apiURL, allowsLocalHTTP: Self.isDebugBuild)
        else {
            // 開発用のビルドでは、設定の間違いにすぐ気づけるように止める。配布するアプリでは止まらない
            return assertionFailure("capacitor.config.ts の PhotlasAuth.apiUrl が、使えない値になっている")
        }

        session = AuthSession(
            api: AuthAPI(endpoint: endpoint, http: URLSessionHTTPClient()),
            store: KeychainSessionStore(),
            installMarker: UserDefaultsInstallMarker(),
            onSaveFailure: { [weak self] in
                Task { @MainActor in self?.notifySaveFailure() }
            }
        )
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
        run(call) { await $0.login(email: email, password: password).asJSObject }
    }

    @objc func renew(_ call: CAPPluginCall) {
        run(call) { await $0.renew().asJSObject }
    }

    @objc func restore(_ call: CAPPluginCall) {
        run(call) { session in
            guard let login = await session.restore() else { return ["status": "loggedOut"] }
            return login.asJSObject
        }
    }

    @objc func saveUser(_ call: CAPPluginCall) {
        guard let userJSON = call.getString("userJson") else { return call.reject("userJson is required") }
        run(call) { session in
            await session.saveUser(json: userJSON)
            return [:]
        }
    }

    @objc func logout(_ call: CAPPluginCall) {
        run(call) { session in
            await session.logout()
            return [:]
        }
    }

    private func run(_ call: CAPPluginCall, _ work: @escaping (AuthSession) async -> JSObject) {
        guard let session else { return call.reject("apiUrl is not configured") }
        Task { @MainActor in
            // 答えを待つ間に利用者がアプリを閉じても、受け取って保存するまで動けるようにする。
            // 取り替えた更新用トークンを受け取り損ねると、次に使うときに「盗まれた」とみなされ、ログアウトになるため
            let backgroundTask = BackgroundTask()
            call.resolve(await work(session))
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

private extension Result where Success == LoginResult, Failure == AuthFailure {
    var asJSObject: JSObject {
        switch self {
        case .success(let login):
            return ["status": "loggedIn", "accessToken": login.accessToken, "userJson": login.userJSON]
        case .failure(.rejected(let rejection)):
            var object: JSObject = [
                "status": "rejected", "httpStatus": rejection.status, "body": rejection.body
            ]
            object["retryAfter"] = rejection.retryAfter
            return object
        case .failure(.unreachable):
            return ["status": "unreachable"]
        case .failure(.unexpectedAnswer):
            return ["status": "unexpectedAnswer"]
        }
    }
}

private extension RenewalOutcome {
    var asJSObject: JSObject {
        switch self {
        case .renewed(let accessToken):
            return ["status": "renewed", "accessToken": accessToken]
        case .invalid:
            return ["status": "invalid"]
        case .unavailable(let code):
            var object: JSObject = ["status": "unavailable"]
            object["code"] = code
            return object
        }
    }
}

private extension RestoredLogin {
    var asJSObject: JSObject {
        var object: JSObject = [
            "status": "loggedIn", "accessToken": accessToken, "userJson": userJSON, "isRenewed": isRenewed
        ]
        object["code"] = code
        return object
    }
}
