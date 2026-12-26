import XCTest
@testable import PhotlasRecordingCore

/// Spec#165: 時刻合わせ QR の中身のテスト
final class TimeQRCodeTests: XCTestCase {
    func test_init_anyTime_usesStartOfThirtySeconds() {
        for (seconds, start, remaining) in [(0.0, 0, 30.0), (29.5, 0, 0.5), (30.0, 30, 30.0), (61.0, 60, 29.0)] {
            let code = TimeQRCode(at: .at(seconds))
            XCTAssertEqual(code.content, "photlas-time:1:\(1_798_275_600 + start)")
            XCTAssertEqual(code.remaining, remaining, accuracy: 0.001)
        }
    }
}
