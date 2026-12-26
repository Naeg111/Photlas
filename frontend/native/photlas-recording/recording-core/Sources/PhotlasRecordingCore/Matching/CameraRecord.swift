import Foundation

/// カメラごとに覚えておくこと（Spec#165 の 3.2・3.3.1）。旅行先が分かるので、位置の記録と同じように暗号化して保存する。
/// 名前は保存した中身に使うので、変えない
enum CameraRecord: Codable, Equatable, Sendable {
    /// 確定の記録:「スマートフォンの時差が P のとき、このカメラの時計は C だった」
    struct Confirmed: Codable, Equatable, Sendable {
        let camera: CameraID
        let phoneOffset: UTCOffset
        let cameraOffset: UTCOffset
        let usedAt: Date
    }

    /// 時刻合わせ QR の写真から分かった、カメラの時計のずれ
    struct ClockGap: Codable, Equatable, Sendable {
        let camera: CameraID
        let takenAt: CameraTime
        let qrTime: Date
        let usedAt: Date
    }

    case confirmed(Confirmed)
    case clockGap(ClockGap)

    var usedAt: Date {
        switch self {
        case .confirmed(let confirmed): confirmed.usedAt
        case .clockGap(let gap): gap.usedAt
        }
    }
}

extension CameraRecord.ClockGap {
    /// 1つの QR を出している長さ（秒）
    static let qrDuration: TimeInterval = 30

    /// カメラの時計が UTC から何秒進んでいるか。
    /// QR は出してから30秒のあいだに撮られるので、間を取る（誤差は最大で±15秒）
    var shift: TimeInterval { TimeInterval(takenAt.seconds) - qrTime.timeIntervalSince1970 - Self.qrDuration / 2 }

    func used(at time: Date) -> Self { .init(camera: camera, takenAt: takenAt, qrTime: qrTime, usedAt: time) }
}

/// 保存されているカメラの記録1件。番号が大きいほど、あとに保存したもの
struct StoredCameraRecord: Equatable, Sendable {
    let id: Int64
    let record: CameraRecord
}
