import Capacitor
import Foundation
import PhotlasRecordingCore
import UIKit

/// 画面側（JavaScript）から、位置の記録を呼べるようにする。
///
/// 記録した位置は画面側に渡さない（投稿する写真の撮影場所だけは、推定した位置を渡す）。渡す形は `frontend/src/native/photlasRecording.ts` と合わせる。
@objc(PhotlasRecordingPlugin)
public final class PhotlasRecordingPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PhotlasRecordingPlugin"
    public let jsName = "PhotlasRecording"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "markExplained", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "listTracks", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deleteTrack", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deleteAllTracks", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "takeNotices", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getTimeQrCode", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setScreenBright", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise)
    ] + photoMethods

    private var brightScreen: BrightScreen?

    override public func load() {
        // Capacitor は、画面を作る途中（メインスレッド）でここを呼ぶ
        MainActor.assumeIsolated {
            brightScreen = BrightScreen { [weak self] in self?.bridge?.viewController?.view.window?.windowScene?.screen }
            RecordingService.shared.recorder.onChange = { [weak self] in self?.notifyListeners("changed", data: [:]) }
        }
    }

    @objc func getStatus(_ call: CAPPluginCall) {
        run(call) { service in
            let status = service.recorder.status
            return [
                "isRecording": status.isRecording,
                "elapsedSeconds": status.elapsed,
                "pointCount": status.pointCount,
                "isExplained": service.recorder.isExplained
            ]
        }
    }

    @objc func markExplained(_ call: CAPPluginCall) {
        run(call) { service in
            try service.recorder.markExplained()
            return [:]
        }
    }

    @objc func start(_ call: CAPPluginCall) {
        run(call) { service in
            guard let refusal = await service.start() else { return ["status": "started"] }
            return ["status": "refused", "reason": refusal.rawValue]
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        run(call) { service in
            service.recorder.stop()
            return [:]
        }
    }

    @objc func listTracks(_ call: CAPPluginCall) {
        run(call) { service in ["tracks": try service.recorder.summaries().map(\.asJSObject)] }
    }

    @objc func deleteTrack(_ call: CAPPluginCall) {
        guard let id = call.getInt("id") else { return call.reject("id is required") }
        run(call) { service in ["isDeleted": try service.recorder.delete(Int64(id))] }
    }

    @objc func deleteAllTracks(_ call: CAPPluginCall) {
        run(call) { service in
            try service.recorder.deleteAll()
            return [:]
        }
    }

    @objc func takeNotices(_ call: CAPPluginCall) {
        run(call) { service in ["notices": service.recorder.takeNotices().map(\.rawValue)] }
    }

    @objc func getTimeQrCode(_ call: CAPPluginCall) {
        let code = TimeQRCode(at: Date())
        guard let image = code.imageDataURL else { return call.reject("the QR code could not be made") }
        call.resolve(["image": image, "remainingSeconds": code.remaining])
    }

    @objc func setScreenBright(_ call: CAPPluginCall) {
        let isBright = call.getBool("isBright", false)
        Task { @MainActor in
            brightScreen?.set(isBright)
            call.resolve()
        }
    }

    /// 端末の設定の、Photlas の画面を開く
    @objc func openSettings(_ call: CAPPluginCall) {
        Task { @MainActor in
            if let url = URL(string: UIApplication.openSettingsURLString) { await UIApplication.shared.open(url) }
            call.resolve()
        }
    }

    func run(_ call: CAPPluginCall, _ work: @escaping @MainActor (RecordingService) async throws -> JSObject) {
        Task { @MainActor in
            do {
                call.resolve(try await work(.shared))
            } catch {
                // 理由に保存先などが入ることがあるので、画面側には渡さない
                call.reject("the recording could not be read or changed")
            }
        }
    }
}

private extension TrackSummary {
    var asJSObject: JSObject {
        var object: JSObject = [
            "id": Int(id),
            "startedAt": startedAt.timeIntervalSince1970 * 1_000,
            "timeZone": timeZoneName,
            "durationSeconds": duration,
            "pointCount": pointCount
        ]
        if let endReason { object["endReason"] = endReason.rawValue }
        return object
    }
}
