import XCTest
@testable import PhotlasRecordingCore

/// Spec#165（3.3.3）: カメラの時計の選択肢に出す、地域の名前のテスト
final class ClockOptionNameTests: XCTestCase {
    private func name(_ timeZone: String?, _ language: String) -> String? {
        ClockOption(
            id: "1", offset: .hours(9), timeZoneName: timeZone, season: nil, photoCount: 0, isSelected: false
        ).placeName(language: language)
    }

    func test_placeName_screenLanguages_usesThatLanguage() {
        XCTAssertEqual(name("Asia/Tokyo", "ja"), "日本時間")
        XCTAssertEqual(name("Europe/Paris", "ja"), "フランス時間")
        XCTAssertEqual(name("Asia/Taipei", "en"), "Taiwan Time")
        XCTAssertEqual(name("Asia/Tokyo", "ko"), "일본 시간")
        XCTAssertEqual(name("Asia/Tokyo", "zh-CN"), "日本时间")
        XCTAssertEqual(name("Asia/Tokyo", "zh-TW"), "日本時間")
    }

    func test_placeName_noRegion_returnsNil() {
        for timeZone in [nil, "GMT", "Etc/GMT-9", "Unknown/Zone"] { XCTAssertNil(name(timeZone, "ja"), timeZone ?? "なし") }
    }
}
