import UIKit

/// 時刻合わせ QR を出している間、画面を消さず、明るくする
@MainActor
final class BrightScreen {
    private let findScreen: () -> UIScreen?
    /// 元の明るさ。明るくしている間だけ持つ
    private var originalBrightness: CGFloat?
    private var isWanted = false

    init(findScreen: @escaping () -> UIScreen?) {
        self.findScreen = findScreen
        observe(UIApplication.willResignActiveNotification) { $0.restore() }
        observe(UIApplication.didBecomeActiveNotification) { $0.brightenIfWanted() }
    }

    func set(_ isBright: Bool) {
        isWanted = isBright
        if isBright { brightenIfWanted() } else { restore() }
    }

    private func brightenIfWanted() {
        guard isWanted, originalBrightness == nil, let screen = findScreen() else { return }
        originalBrightness = screen.brightness
        screen.brightness = 1
        UIApplication.shared.isIdleTimerDisabled = true
    }

    /// 明るさの設定は端末全体のものなので、ほかのアプリに移るときも戻す
    private func restore() {
        guard let originalBrightness else { return }
        findScreen()?.brightness = originalBrightness
        self.originalBrightness = nil
        UIApplication.shared.isIdleTimerDisabled = false
    }

    private func observe(_ name: Notification.Name, _ work: @escaping @MainActor (BrightScreen) -> Void) {
        NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                if let self { work(self) }
            }
        }
    }
}
