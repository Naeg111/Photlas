import UIKit

/// アプリが裏に回っても、終わるまで少しの間（数十秒）動き続けるための許可
@MainActor
public final class BackgroundTask {
    private var identifier = UIBackgroundTaskIdentifier.invalid

    public init() {
        identifier = UIApplication.shared.beginBackgroundTask { [weak self] in
            MainActor.assumeIsolated { self?.end() }
        }
    }

    public func end() {
        guard identifier != .invalid else { return }
        UIApplication.shared.endBackgroundTask(identifier)
        identifier = .invalid
    }
}
