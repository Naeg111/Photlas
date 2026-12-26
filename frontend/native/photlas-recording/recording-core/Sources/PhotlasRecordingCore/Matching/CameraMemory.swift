import Foundation

/// カメラごとに覚えておくこと（Spec#165 の 3.3.1）の読み書き。照合を1回進めるあいだだけ使う
struct CameraMemory {
    private let store: TrackStore
    private let now: Date
    private var records: [StoredCameraRecord]

    init(store: TrackStore, now: Date) throws {
        self.store = store
        self.now = now
        records = try store.cameraRecords()
    }

    // MARK: - 確定の記録

    /// いつものオフセット。スマートフォンの時差が `phoneOffset` のときの、このカメラの時計
    func usualOffset(of camera: CameraID, phoneOffset: UTCOffset) -> UTCOffset? {
        confirmed(of: camera).last { $0.phoneOffset == phoneOffset }?.cameraOffset
    }

    /// 前回のオフセット。このカメラで最後に決まったもの
    func lastOffset(of camera: CameraID) -> UTCOffset? { confirmed(of: camera).last?.cameraOffset }

    mutating func confirm(_ cameraOffset: UTCOffset, of camera: CameraID, phoneOffset: UTCOffset) {
        let confirmed = CameraRecord.Confirmed(camera: camera, phoneOffset: phoneOffset, cameraOffset: cameraOffset, usedAt: now)
        save(.confirmed(confirmed)) {
            guard case .confirmed(let old) = $0 else { return false }
            return old.camera == camera && old.phoneOffset == phoneOffset
        }
    }

    // MARK: - 時刻合わせ QR

    func clockGaps(of camera: CameraID) -> [CameraRecord.ClockGap] {
        records.compactMap {
            guard case .clockGap(let gap) = $0.record, gap.camera == camera else { return nil }
            return gap
        }
    }

    mutating func keep(_ gap: CameraRecord.ClockGap) {
        save(.clockGap(gap.used(at: now))) {
            guard case .clockGap(let old) = $0 else { return false }
            return old.camera == gap.camera && old.qrTime == gap.qrTime
        }
    }

    private func confirmed(of camera: CameraID) -> [CameraRecord.Confirmed] {
        records.compactMap {
            guard case .confirmed(let confirmed) = $0.record, confirmed.camera == camera else { return nil }
            return confirmed
        }
    }

    /// 端末に保存できなくても、この回の照合には使えるように、手元には残す
    private mutating func save(_ record: CameraRecord, replacing isOld: (CameraRecord) -> Bool) {
        let oldIDs = records.filter { isOld($0.record) }.map(\.id)
        records.removeAll { isOld($0.record) }
        let id = (try? store.save(record, replacing: oldIDs)) ?? 0
        records.append(StoredCameraRecord(id: id, record: record))
    }
}
