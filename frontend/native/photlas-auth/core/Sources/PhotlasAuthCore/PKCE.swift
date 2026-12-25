import CryptoKit
import Foundation

/// ログインを始めた本人かを確かめるための値（PKCE。RFC 7636）。
///
/// 始めるときは `challenge`（元に戻せない形）だけをサーバーに渡し、終えるときに `verifier` を見せる。
/// 戻り先の URL をほかの人に見られても、`verifier` がないのでログインはできない。
struct PKCE: Sendable {
    let verifier: String

    init() {
        self.init(verifier: RandomValue.make())
    }

    init(verifier: String) {
        self.verifier = verifier
    }

    var challenge: String {
        Data(SHA256.hash(data: Data(verifier.utf8))).base64URLEncodedString()
    }
}

/// 推測できない使い捨ての値
enum RandomValue {
    /// 32バイトの乱数を、URL に使える文字だけの43文字にする
    static func make() -> String {
        // SymmetricKey は、暗号の鍵に使える強さの乱数で作られる
        SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }.base64URLEncodedString()
    }
}

private extension Data {
    func base64URLEncodedString() -> String {
        base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
