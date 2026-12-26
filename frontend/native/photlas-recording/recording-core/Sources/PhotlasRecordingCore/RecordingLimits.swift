import Foundation

/// 記録を止める・点を保存する・記録を消すときの決まり（Spec#164 の3章）
public struct RecordingLimits: Sendable {
    /// これだけ動いたら、点を保存する（m）。仮の値。実機で電池の減り方を測って見直す
    var saveDistance = 10.0
    /// 動いていなくても、これだけたったら点を保存する（秒）
    var saveInterval: TimeInterval = 60
    /// 偽の位置だけがこれだけ続いたら、記録を止める（秒）
    var simulatedLocationGrace: TimeInterval = 60
    /// OS に起こし直されたとき、最後の点からこの時間までなら、記録を続ける（秒）
    var continuationWindow: TimeInterval = 30 * 60
    /// 記録を終えてからこの時間を過ぎたら消す（秒）
    var retention: TimeInterval = 30 * 24 * 60 * 60

    /// 記録を続けられる長さ（秒）
    public var maxDuration: TimeInterval = 12 * 60 * 60
    /// 電池の残りがこの割合（%）以下なら、記録しない
    public var minBatteryPercent = 20
    /// 偽の位置も保存するか。届く位置がすべて偽物の、シミュレーターで確かめるときだけ true にする
    public var acceptsSimulatedLocations = false

    public static let standard = RecordingLimits()

    /// 記録を始めるのに要る空き容量。最も多い場合（1秒に1点を、最後まで保存し続ける）で見積もる
    var requiredFreeBytes: Int64 {
        let bytesPerPoint = 250.0
        return Int64(maxDuration * bytesPerPoint)
    }
}
