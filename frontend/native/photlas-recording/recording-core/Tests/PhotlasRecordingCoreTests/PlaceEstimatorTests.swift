import XCTest
@testable import PhotlasRecordingCore

/// Spec#165（3.4・3.5）: 撮影場所の計算と、その確かさ
final class PlaceEstimatorTests: XCTestCase {
    private struct Case: Decodable {
        /// north は、基準の地点から北へ何m進んだか
        struct Point: Decodable { let at: Double, north: Double, accuracy: Double }
        struct Expected: Decodable { let north: Double, confidence: PlaceConfidence }
        let name: String, points: [Point], photoAt: Double, isClockCorrected: Bool, expected: Expected?
    }

    private static let base = (latitude: 35.0, longitude: 139.0)
    private static let metersPerDegree = 6_371_000 * Double.pi / 180

    func test_estimate_sharedCases_matchesExpected() throws {
        for item in try SharedTestData.load([Case].self, from: "place-estimates") {
            // Given
            let points = item.points.map {
                TrackPoint(
                    time: .at($0.at), latitude: Self.base.latitude + $0.north / Self.metersPerDegree,
                    longitude: Self.base.longitude, accuracy: $0.accuracy
                )
            }

            // When
            let place = PlaceEstimator(points: points).estimate(at: .at(item.photoAt), isClockCorrected: item.isClockCorrected)

            // Then
            XCTAssertEqual(place?.confidence, item.expected?.confidence, item.name)
            guard let place, let expected = item.expected else { continue }
            XCTAssertEqual((place.latitude - Self.base.latitude) * Self.metersPerDegree, expected.north, accuracy: 0.01, item.name)
            XCTAssertEqual(place.longitude, Self.base.longitude, accuracy: 0.000001, item.name)
        }
    }

    func test_estimate_acrossDateLine_doesNotGoAroundTheWorld() throws {
        // Given: 経度 180 度をまたいで、東へ進む
        let points = [TrackPoint.at(0, latitude: -17, longitude: 179.9998), .at(20, latitude: -17, longitude: -179.9998)]

        // When
        let place = try XCTUnwrap(PlaceEstimator(points: points).estimate(at: .at(14), isClockCorrected: true))

        // Then
        XCTAssertEqual(place.longitude, -179.99992, accuracy: 0.000001)
    }
}
