import PhotlasAuth
import PhotlasAuthCore
import PhotlasRecordingCore
import UIKit

/// アプリの中に1つだけ作る、位置の記録の本体。
///
/// 記録中にアプリが終了すると、OS は画面を出さずに起こし直す。そのときは画面側（プラグイン）が作られないので、
/// プラグインとは分けて、`AppDelegate` から始める。
@MainActor
public final class RecordingService {
    public static let shared = RecordingService()

    let recorder: Recorder
    /// 投稿する写真の受け取りと、撮影場所の照合（Spec#165）
    let photos: PhotoSelection
    let photoPicker: PhotoPicker
    private let photoInbox = PhotoInbox(folder: .temporaryDirectory.appending(path: "PhotlasPhotos", directoryHint: .isDirectory))
    private let tracker = LocationTracker()
    private let notifier = StopNotifier()

    private init() {
        let folder = URL.applicationSupportDirectory.appending(path: "PhotlasRecording", directoryHint: .isDirectory)
        let store = TrackStore(folder: folder, parentKey: KeychainParentKeyStore())
        recorder = Recorder(limits: .forThisBuild, dependencies: .init(
            store: store, notices: NoticeBoard(folder: folder), tracking: tracker,
            device: DeviceState(tracker: tracker), login: AppLogin(), announcer: notifier
        ))
        photos = PhotoSelection(inbox: photoInbox, matcher: PhotoMatcher(store: store))
        photoPicker = PhotoPicker(inbox: photoInbox)
        connect(store: store)
        observeDevice()
    }

    /// アプリの処理が始まったら、すぐに呼ぶ
    public func appDidLaunch() {
        photoInbox.removeAll()
        recorder.appDidLaunch()
    }

    /// 要る許可を求めてから、記録を始める。始められなければ、理由を返す
    func start() async -> RecordingRefusal? {
        var refusal = recorder.findRefusal()
        if refusal == .locationDenied || refusal == .preciseLocationOff {
            await tracker.requestPermission()
            refusal = recorder.findRefusal()
        }
        if let refusal { return refusal }
        await notifier.requestPermission()
        return recorder.start()
    }

    private func connect(store: TrackStore) {
        let (recorder, photos) = (recorder, photos)
        tracker.onFix = { recorder.receive($0) }
        tracker.onPermissionChange = { recorder.permissionDidChange() }
        notifier.onDelivered = { recorder.noticeWasDelivered($0) }
        PhotlasLogin.endHandlers.add { end in
            // ログインの情報より先に消えるよう、この場で消す。記録を止めるのは、メインスレッドで行う
            try? store.eraseEverything()
            Task { @MainActor in recorder.loginDidEnd(isExpired: end == .expired) }
            Task { await photos.loginDidEnd() }
        }
    }

    private func observeDevice() {
        let recorder = recorder
        for name in [UIDevice.batteryLevelDidChangeNotification, UIDevice.batteryStateDidChangeNotification] {
            observe(name) { recorder.batteryDidChange() }
        }
        // 起動したときと、裏から戻ったときの両方で届く
        observe(UIScene.willEnterForegroundNotification) { recorder.appDidOpen() }
    }

    private func observe(_ name: Notification.Name, _ work: @escaping @MainActor () -> Void) {
        NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated(work)
        }
    }
}

private struct AppLogin: LoginChecking {
    func isLoggedIn() throws -> Bool { try PhotlasLogin.isLoggedIn() }
}

private extension RecordingLimits {
    /// 開発用のビルドだけ、起動の引数で決まりを変えられる。
    /// 例: `-PhotlasMaxRecordingSeconds 120 -PhotlasMinBatteryPercent 90`
    static var forThisBuild: RecordingLimits {
        var limits = RecordingLimits.standard
        #if DEBUG
        let arguments = UserDefaults.standard
        if let seconds = arguments.string(forKey: "PhotlasMaxRecordingSeconds").flatMap(TimeInterval.init) {
            limits.maxDuration = seconds
        }
        if let percent = arguments.string(forKey: "PhotlasMinBatteryPercent").flatMap(Int.init) {
            limits.minBatteryPercent = percent
        }
        #if targetEnvironment(simulator)
        limits.acceptsSimulatedLocations = true
        #endif
        #endif
        return limits
    }
}
