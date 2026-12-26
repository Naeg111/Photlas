import Foundation
import ImageIO
import Vision

/// 写真のファイルから、照合に使う情報を読む。端末の中だけで行う
enum PhotoReader {
    /// QR を探すときの、写真の長い辺の長さ。もとの大きさのままだと、時間とメモリがかかる
    private static let maxLengthForQR = 3_000

    static func details(of url: URL) -> PhotoDetails {
        let properties = open(url).flatMap { CGImageSourceCopyPropertiesAtIndex($0, 0, nil) as? [CFString: Any] } ?? [:]
        let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any] ?? [:]
        let tiff = properties[kCGImagePropertyTIFFDictionary] as? [CFString: Any] ?? [:]
        return PhotoDetails(
            camera: CameraID(
                make: tiff[kCGImagePropertyTIFFMake] as? String, model: tiff[kCGImagePropertyTIFFModel] as? String,
                serialNumber: exif[kCGImagePropertyExifBodySerialNumber] as? String
            ),
            takenAt: (exif[kCGImagePropertyExifDateTimeOriginal] as? String).flatMap(CameraTime.init(exif:)),
            offset: (exif[kCGImagePropertyExifOffsetTimeOriginal] as? String).flatMap(UTCOffset.init(exif:))
        )
    }

    /// 写っている時刻合わせ QR の時刻。写っていないか、読み取れなければ nil
    static func timeQR(in url: URL) -> Date? {
        // 1枚ごとに大きな画像を開くので、使い終わったらすぐに片付ける
        autoreleasepool {
            guard let image = open(url).flatMap(makeSmallImage) else { return nil }
            let request = VNDetectBarcodesRequest()
            request.symbologies = [.qr]
            #if targetEnvironment(simulator)
            // シミュレーターでは、新しい版の読み取りが動かない（Could not create inference context）
            request.revision = VNDetectBarcodesRequestRevision1
            #endif
            try? VNImageRequestHandler(cgImage: image).perform([request])
            return (request.results ?? []).lazy.compactMap(\.payloadStringValue).compactMap(TimeQRCode.time(from:)).first
        }
    }

    private static func open(_ url: URL) -> CGImageSource? {
        CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary)
    }

    private static func makeSmallImage(_ source: CGImageSource) -> CGImage? {
        CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: maxLengthForQR
        ] as CFDictionary)
    }
}
