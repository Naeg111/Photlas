import PhotlasAuth
import PhotlasRecordingCore
import UIKit
import UserNotifications

/// 記録が止まったことを、通知で知らせる。場所や点の数は出さない
@MainActor
final class StopNotifier: StopAnnouncing {
    var onDelivered: ((RecordingNotice) -> Void)?

    private let center = UNUserNotificationCenter.current()

    /// 断られても記録はできる。止まったことは、次にアプリを開いたときに知らせる
    func requestPermission() async {
        _ = try? await center.requestAuthorization(options: [.alert, .sound])
    }

    func announce(_ notice: RecordingNotice) {
        // アプリの画面が出ているときは、画面の中で知らせる
        guard UIApplication.shared.applicationState != .active else { return }
        Task {
            // 記録が止まると、すぐに OS がアプリを休ませるので、通知を出し終わるまで待ってもらう
            let backgroundTask = BackgroundTask()
            await deliver(notice)
            backgroundTask.end()
        }
    }

    private func deliver(_ notice: RecordingNotice) async {
        guard await center.notificationSettings().authorizationStatus == .authorized else { return }
        let content = UNMutableNotificationContent()
        content.title = String(localized: "title", bundle: .module)
        content.body = String(localized: String.LocalizationValue(notice.rawValue), bundle: .module)
        content.sound = .default
        let request = UNNotificationRequest(identifier: "recording.\(notice.rawValue)", content: content, trigger: nil)
        guard (try? await center.add(request)) != nil else { return }
        onDelivered?(notice)
    }
}
