import XCTest
@testable import PhotlasRecordingCore

/// Spec#165: 写真に書かれた撮影日時と時差の読み方が、画面側（Spec#161）と同じになること
final class CameraTimeTests: XCTestCase {
    private struct Cases: Decodable {
        struct DateTime: Decodable { let name: String, value: String, expected: String? }
        struct Offset: Decodable { let value: String, expected: Int? }
        struct Ranges: Decodable {
            struct Case: Decodable { let takenAt: String, expected: Bool }
            let now: Date, cases: [Case]
        }
        let dateTimes: [DateTime], offsets: [Offset], ranges: Ranges
    }

    private let cases = Result { try SharedTestData.load(Cases.self, from: "taken-at") }

    func test_init_sharedDateTimes_matchesScreenSide() throws {
        for item in try cases.get().dateTimes {
            XCTAssertEqual(CameraTime(exif: item.value)?.text, item.expected, item.name)
        }
    }

    func test_init_sharedOffsets_matchesScreenSide() throws {
        for item in try cases.get().offsets {
            XCTAssertEqual(UTCOffset(exif: item.value)?.minutes, item.expected, item.value)
        }
    }

    func test_isPlausible_sharedRanges_matchesScreenSide() throws {
        let ranges = try cases.get().ranges
        for item in ranges.cases {
            let time = try XCTUnwrap(CameraTime(exif: item.takenAt))
            XCTAssertEqual(time.isPlausible(now: ranges.now), item.expected, item.takenAt)
        }
    }

    func test_offsetRounding_clockGap_roundsToQuarterHourWithinRange() {
        // Given / When / Then: 世界にある時差は、すべて15分の倍数
        XCTAssertEqual(UTCOffset(rounding: 9 * 3_600 + 135)?.minutes, 540)
        XCTAssertEqual(UTCOffset(rounding: 5 * 3_600 + 45 * 60 - 400)?.minutes, 345)
        XCTAssertEqual(UTCOffset(rounding: -(12 * 3_600 + 449))?.minutes, -720)
        XCTAssertNil(UTCOffset(rounding: -(12 * 3_600 + 451)))
        XCTAssertEqual(UTCOffset(rounding: 14 * 3_600 + 449)?.minutes, 840)
        XCTAssertNil(UTCOffset(rounding: 14 * 3_600 + 451))
    }
}
