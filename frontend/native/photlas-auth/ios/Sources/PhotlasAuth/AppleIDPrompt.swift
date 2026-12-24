import AuthenticationServices
import PhotlasAuthCore
import UIKit

/// iOS の標準機能の、Apple のログイン画面を出す。
@MainActor
final class AppleIDPrompt: NSObject, AppleIDRequesting {
    private let findWindow: @MainActor () -> UIWindow?
    private var controller: ASAuthorizationController?
    private var continuation: CheckedContinuation<AppleIDResult, Never>?

    init(findWindow: @escaping @MainActor () -> UIWindow?) {
        self.findWindow = findWindow
    }

    func requestCredential(hashedNonce: String) async -> AppleIDResult {
        // 続けて押されても、画面は1つだけにする
        guard continuation == nil else { return .failed }

        let request = ASAuthorizationAppleIDProvider().createRequest()
        // 名前は受け取らない。表示名は、Google・LINE と同じく仮の名前から始める
        request.requestedScopes = [.email]
        request.nonce = hashedNonce

        return await withCheckedContinuation { continuation in
            self.continuation = continuation
            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = self
            controller.presentationContextProvider = self
            self.controller = controller
            controller.performRequests()
        }
    }

    private func finish(with result: AppleIDResult) {
        continuation?.resume(returning: result)
        continuation = nil
        controller = nil
    }
}

extension AppleIDPrompt: ASAuthorizationControllerDelegate {
    func authorizationController(
        controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization
    ) {
        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
              let identityToken = credential.identityToken,
              let authorizationCode = credential.authorizationCode
        else { return finish(with: .failed) }

        finish(with: .credential(AppleCredential(
            identityToken: String(decoding: identityToken, as: UTF8.self),
            authorizationCode: String(decoding: authorizationCode, as: UTF8.self)
        )))
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: any Error) {
        let isCancelled = (error as? ASAuthorizationError)?.code == .canceled
        finish(with: isCancelled ? .cancelled : .failed)
    }
}

extension AppleIDPrompt: ASAuthorizationControllerPresentationContextProviding {
    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        findWindow() ?? ASPresentationAnchor()
    }
}
