import CoreLocation
import PhotlasRecordingCore

/// OS から位置を受け取る。画面をロックしている間や、ほかのアプリを使っている間も続ける
@MainActor
final class LocationTracker: NSObject, LocationTracking {
    /// `Info.plist` の `NSLocationTemporaryUsageDescriptionDictionary` の名前
    private static let precisePurposeKey = "RecordShootingLocation"

    var onFix: ((LocationFix) -> Void)?
    var onPermissionChange: (() -> Void)?

    private let manager = CLLocationManager()
    private var backgroundSession: CLBackgroundActivitySession?
    private var permissionWaiters: [CheckedContinuation<Void, Never>] = []

    override init() {
        super.init()
        manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
        // 点を保存するかはアプリが決めるので、届いた位置を全部受け取る
        manager.distanceFilter = kCLDistanceFilterNone
        // 立ち止まっている間に OS が休ませると、裏ではそのまま再開しないことがある
        manager.pausesLocationUpdatesAutomatically = false
        manager.delegate = self
    }

    func begin() {
        // OS に起こし直されたときは、これをすぐに作り直さないと、裏で位置を受け取る許可が切れる
        backgroundSession = CLBackgroundActivitySession()
        manager.allowsBackgroundLocationUpdates = true
        manager.startUpdatingLocation()
    }

    func end() {
        manager.stopUpdatingLocation()
        manager.allowsBackgroundLocationUpdates = false
        backgroundSession?.invalidate()
        backgroundSession = nil
    }

    var permission: LocationPermission {
        switch manager.authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse:
            manager.accuracyAuthorization == .fullAccuracy ? .precise : .approximate
        case .notDetermined: .undetermined
        case .denied, .restricted: .denied
        @unknown default: .denied
        }
    }

    /// 位置情報の許可を求める。「正確な位置情報」がオフなら、今回だけ使う許可も求める
    func requestPermission() async {
        if permission == .undetermined {
            await withCheckedContinuation {
                permissionWaiters.append($0)
                manager.requestWhenInUseAuthorization()
            }
        }
        if permission == .approximate {
            // 断られたかどうかは、このあとの permission で分かる
            try? await manager.requestTemporaryFullAccuracyAuthorization(withPurposeKey: Self.precisePurposeKey)
        }
    }
}

// CLLocationManager は、作ったスレッド（メインスレッド）で呼び返す
extension LocationTracker: CLLocationManagerDelegate {
    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        MainActor.assumeIsolated {
            for location in locations { onFix?(LocationFix(location)) }
        }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        MainActor.assumeIsolated {
            // 作った直後にも、まだ決まっていない状態で呼ばれる
            if permission != .undetermined {
                permissionWaiters.forEach { $0.resume() }
                permissionWaiters = []
            }
            onPermissionChange?()
        }
    }

    /// 許可の変化は上で分かり、一時的に位置が分からないだけなら、次の位置を待てばよい
    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: any Error) {}
}

private extension LocationFix {
    init(_ location: CLLocation) {
        self.init(
            point: TrackPoint(
                time: location.timestamp,
                latitude: location.coordinate.latitude,
                longitude: location.coordinate.longitude,
                accuracy: location.horizontalAccuracy
            ),
            isSimulated: location.sourceInformation?.isSimulatedBySoftware ?? false
        )
    }
}
