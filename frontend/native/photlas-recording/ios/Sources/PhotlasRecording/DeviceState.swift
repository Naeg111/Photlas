import Foundation
import PhotlasRecordingCore
import UIKit

/// 端末の時計・電池・空き容量・許可
@MainActor
final class DeviceState: RecordingDevice {
    private let tracker: LocationTracker

    init(tracker: LocationTracker) {
        self.tracker = tracker
        UIDevice.current.isBatteryMonitoringEnabled = true
    }

    var now: Date { Date() }

    /// `ProcessInfo.systemUptime` は端末が眠っている間は止まるので、止まらない時計を使う
    var uptime: TimeInterval { TimeInterval(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1_000_000_000 }

    var battery: BatteryState {
        let device = UIDevice.current
        // 読めないときは、マイナスの値になる
        let percent = device.batteryLevel < 0 ? nil : Int((device.batteryLevel * 100).rounded())
        return BatteryState(percent: percent, isCharging: [.charging, .full].contains(device.batteryState))
    }

    var timeZoneName: String { TimeZone.autoupdatingCurrent.identifier }

    var freeBytes: Int64? {
        let values = try? URL.applicationSupportDirectory.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        return values?.volumeAvailableCapacityForImportantUsage
    }

    var locationPermission: LocationPermission { tracker.permission }
    var isAppInBackground: Bool { UIApplication.shared.applicationState == .background }
}
