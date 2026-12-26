import Foundation

/// カメラの見分け方。写真に書かれていない項目は空にし、どれもない写真は「不明なカメラ」1台にまとまる
public struct CameraID: Codable, Hashable, Sendable {
    let make: String
    let model: String
    let serialNumber: String

    public init(make: String?, model: String?, serialNumber: String?) {
        self.make = Self.trim(make)
        self.model = Self.trim(model)
        self.serialNumber = Self.trim(serialNumber)
    }

    var sortKey: String { [make, model, serialNumber].joined(separator: "\n") }

    /// 決まった長さの欄を空白や NUL で埋めるカメラがある
    private static func trim(_ text: String?) -> String {
        (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines.union(.controlCharacters))
    }
}

/// 照合に使う、写真に書かれた情報
public struct PhotoDetails: Equatable, Sendable {
    let camera: CameraID
    /// 読めなければ nil
    let takenAt: CameraTime?
    /// 時差の記録（OffsetTimeOriginal）。書かないカメラも多い
    let offset: UTCOffset?

    public init(camera: CameraID, takenAt: CameraTime?, offset: UTCOffset?) {
        self.camera = camera
        self.takenAt = takenAt
        self.offset = offset
    }
}

/// 時刻合わせ QR を写した写真から読み取ったこと
public struct TimeQRReading: Equatable, Sendable {
    let camera: CameraID
    let takenAt: CameraTime
    /// QR を出し始めた時刻
    let qrTime: Date
}
