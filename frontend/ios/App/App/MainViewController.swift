import Capacitor
import UIKit

/// アプリの画面全体（Web の画面を出すところ）。
///
/// iPad で画面を分けたりウインドウを小さくしたりすると、左上に iPadOS のウインドウ操作のボタンが出る。
/// その下にある画面のボタンは押せなくなるので、ボタンが出ている間だけ上の余白（CSS の safe-area-inset-top）を広げる。
final class MainViewController: CAPBridgeViewController {
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        avoidWindowControls()
    }

    private func avoidWindowControls() {
        // ウインドウ操作のボタンは iPadOS 26 から
        guard #available(iOS 26.0, *), let window = view.window else { return }
        // この画面の余白には自分で広げたぶんも入っているので、もとの余白はウインドウで測る
        let topAvoidingControls = window.edgeInsets(for: .safeArea(cornerAdaptation: .vertical)).top
        let extraTop = max(0, topAvoidingControls - window.safeAreaInsets.top)
        // 同じ値でも入れ直すと、並べ直しがくり返されるおそれがある
        if additionalSafeAreaInsets.top != extraTop {
            additionalSafeAreaInsets.top = extraTop
        }
    }
}
