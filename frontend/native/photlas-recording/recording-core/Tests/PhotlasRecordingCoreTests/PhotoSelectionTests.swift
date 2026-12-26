import CoreImage
import ImageIO
import UniformTypeIdentifiers
import XCTest
@testable import PhotlasRecordingCore

/// Spec#165（3.1・3.2）: 選んだ写真の受け取り・EXIF と QR の読み取り・一時ファイルの後始末のテスト。本物の画像ファイルを作って確かめる
final class PhotoSelectionTests: XCTestCase {
    private let records = TemporaryFolder()
    private let inboxFolder = TemporaryFolder()
    private let source = TemporaryFolder()
    private lazy var store = TrackStore(folder: records.url, parentKey: FakeParentKeyStore())
    private lazy var inbox = PhotoInbox(folder: inboxFolder.url)
    private lazy var selection = PhotoSelection(inbox: inbox, matcher: PhotoMatcher(store: store, now: { .at(100_000) }))

    override func setUpWithError() throws {
        try FileManager.default.createDirectory(at: source.url, withIntermediateDirectories: true)
    }

    override func tearDown() {
        for folder in [records, inboxFolder, source] { folder.remove() }
    }

    // MARK: - 画像を作る

    private struct Exif {
        var takenAt: String? = "2026:12:26 19:00:00"
        var offset: String?
        var serialNumber: String?
        var model: String? = "TestCam"
    }

    /// 灰色の写真を作る。`qrContent` があれば、スマートフォンの画面を撮ったように、少し傾けて写す
    private func makePhoto(_ exif: Exif = Exif(), qrContent: String? = nil, type: UTType = .jpeg) throws -> URL {
        let size = CGSize(width: 6_000, height: 4_000)
        let context = try XCTUnwrap(CGContext(
            data: nil, width: Int(size.width), height: Int(size.height), bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
        ))
        context.setFillColor(gray: 0.4, alpha: 1)
        context.fill(CGRect(origin: .zero, size: size))
        if let qrContent { try drawQR(qrContent, in: context) }
        return try write(XCTUnwrap(context.makeImage()), exif, type)
    }

    private func drawQR(_ content: String, in context: CGContext) throws {
        let filter = try XCTUnwrap(CIFilter(name: "CIQRCodeGenerator"))
        filter.setValue(Data(content.utf8), forKey: "inputMessage")
        let code = try XCTUnwrap(filter.outputImage)
        let image = try XCTUnwrap(CIContext().createCGImage(code, from: code.extent))
        context.translateBy(x: 2_500, y: 1_200)
        context.rotate(by: 0.15)
        context.setFillColor(gray: 1, alpha: 1)
        context.fill(CGRect(x: -80, y: -80, width: 960, height: 960))
        context.interpolationQuality = .none
        context.draw(image, in: CGRect(x: 0, y: 0, width: 800, height: 800))
    }

    private func write(_ image: CGImage, _ exif: Exif, _ type: UTType) throws -> URL {
        let url = source.url.appending(path: "\(UUID().uuidString).\(type.preferredFilenameExtension ?? "")")
        var exifValues: [CFString: Any] = [:]
        exifValues[kCGImagePropertyExifDateTimeOriginal] = exif.takenAt
        exifValues[kCGImagePropertyExifOffsetTimeOriginal] = exif.offset
        exifValues[kCGImagePropertyExifBodySerialNumber] = exif.serialNumber
        var tiffValues: [CFString: Any] = [:]
        tiffValues[kCGImagePropertyTIFFMake] = exif.model.map { _ in "Maker" }
        tiffValues[kCGImagePropertyTIFFModel] = exif.model
        let destination = try XCTUnwrap(CGImageDestinationCreateWithURL(url as CFURL, type.identifier as CFString, 1, nil))
        let properties: [CFString: Any] = [kCGImagePropertyExifDictionary: exifValues, kCGImagePropertyTIFFDictionary: tiffValues]
        CGImageDestinationAddImage(destination, image, properties as CFDictionary)
        XCTAssertTrue(CGImageDestinationFinalize(destination))
        return url
    }

    /// 選んだときと同じように、一時ファイルに入れてから受け取る
    private func receive(_ urls: [URL]) async throws -> PickedPhotos {
        await selection.receive(try urls.map { try inbox.accept($0, name: "IMG_0001") })
    }

    // MARK: - EXIF

    func test_read_photoWithExif_returnsDetails() throws {
        for type in [UTType.jpeg, .heic, .png] {
            // Given
            let url = try makePhoto(Exif(offset: "+09:00", serialNumber: "123"), type: type)

            // When
            let details = PhotoReader.details(of: url)

            // Then
            XCTAssertEqual(details.camera, CameraID(make: "Maker", model: "TestCam", serialNumber: "123"), type.identifier)
            XCTAssertEqual(details.takenAt?.text, "2026-12-26T19:00:00", type.identifier)
            XCTAssertEqual(details.offset, .hours(9), type.identifier)
        }
    }

    func test_read_photoWithoutExifOrBrokenFile_returnsUnknownCamera() throws {
        // Given
        let broken = source.url.appending(path: "broken.jpg")
        try Data("not an image".utf8).write(to: broken)
        let plain = try makePhoto(Exif(takenAt: nil, model: nil))

        // When / Then
        for url in [broken, plain] {
            XCTAssertEqual(PhotoReader.details(of: url), PhotoDetails(camera: .test(""), takenAt: nil, offset: nil))
            XCTAssertNil(PhotoReader.timeQR(in: url))
        }
    }

    // MARK: - QR

    func test_timeQR_photlasCode_returnsTime() throws {
        let url = try makePhoto(qrContent: TimeQRCode(at: .at(3_600)).content)
        XCTAssertEqual(PhotoReader.timeQR(in: url), .at(3_600))
    }

    func test_timeQR_otherCode_returnsNil() throws {
        for content in ["https://example.com", "photlas-time:2:1798279200", "photlas-time:1:+179827920", "photlas-time:1:"] {
            XCTAssertNil(PhotoReader.timeQR(in: try makePhoto(qrContent: content)), content)
        }
    }

    // MARK: - 受け取り

    func test_receive_photosAndTimeQR_returnsOnlyPhotos() async throws {
        // Given: QR の時刻は 2026-12-26 19:00（日本時間）
        let photo = try makePhoto()
        let qr = try makePhoto(Exif(takenAt: "2026:12:26 19:00:20"), qrContent: TimeQRCode(at: .at(3_600)).content)

        // When
        let picked = try await receive([qr, photo])

        // Then
        XCTAssertEqual(picked.photos.count, 1)
        XCTAssertEqual(picked.timeQRCount, 1)
        XCTAssertFalse(picked.hasLargeClockGap)
        let received = try XCTUnwrap(picked.photos.first)
        XCTAssertEqual(received.name, "IMG_0001.jpeg")
        XCTAssertEqual(received.mimeType, "image/jpeg")
        XCTAssertEqual(received.byteCount, try Data(contentsOf: photo).count)
        XCTAssertEqual(inboxFolder.fileNames, [received.url.lastPathComponent], "QR の写真のファイルが残っている")
        XCTAssertFalse(received.url.lastPathComponent.contains("IMG_0001"))
        XCTAssertEqual(try store.cameraRecords().count, 1)
    }

    func test_receive_timeQRWithLargeClockGap_tellsAndRemovesPhoto() async throws {
        // Given: 電池が切れて、2000年に戻ったカメラ
        let qr = try makePhoto(Exif(takenAt: "2000:01:01 00:00:00"), qrContent: TimeQRCode(at: .at(3_600)).content)

        // When
        let picked = try await receive([qr])

        // Then
        XCTAssertEqual(picked.photos.count, 0)
        XCTAssertEqual(picked.timeQRCount, 0)
        XCTAssertTrue(picked.hasLargeClockGap)
        XCTAssertEqual(inboxFolder.fileNames, [])
    }

    func test_receive_timeQRWithoutTakenAt_staysAsOrdinaryPhoto() async throws {
        let qr = try makePhoto(Exif(takenAt: nil), qrContent: TimeQRCode(at: .at(3_600)).content)
        let picked = try await receive([qr])
        XCTAssertEqual(picked.photos.count, 1)
        XCTAssertEqual(picked.timeQRCount, 0)
    }

    // MARK: - 後始末

    func test_remove_photo_deletesItsFileOnly() async throws {
        // Given
        let picked = try await receive([makePhoto(), makePhoto()])

        // When
        await selection.remove([picked.photos[0].id, "/etc/hosts", "../\(picked.photos[1].url.lastPathComponent)"])

        // Then
        XCTAssertEqual(inboxFolder.fileNames, [picked.photos[1].url.lastPathComponent])
        XCTAssertTrue(FileManager.default.fileExists(atPath: "/etc/hosts"))
    }

    func test_close_always_deletesAllFilesAndForgetsPhotos() async throws {
        // Given
        let picked = try await receive([makePhoto()])
        let selection = selection

        // When
        await selection.close()

        // Then
        XCTAssertEqual(inboxFolder.fileNames, [])
        do {
            _ = try await selection.matcher.match(picked.photos.map(\.id))
            XCTFail("忘れていない")
        } catch {
            XCTAssertEqual(error as? PhotoMatcherError, .unknownID)
        }
    }

    /// ログアウトと読み取りが重なっても、前の人の写真や QR のずれが残らないようにする
    func test_receive_closedWhileReading_keepsNothing() async throws {
        // Given
        let qr = try makePhoto(qrContent: TimeQRCode(at: .at(3_600)).content)
        let files = try [makePhoto(), makePhoto(), qr].map { try inbox.accept($0, name: nil) }
        let selection = selection

        // When
        async let picked = selection.receive(files)
        while await !selection.isReceiving { await Task.yield() }
        await selection.close()

        // Then
        let photos = await picked.photos
        XCTAssertEqual(photos.count, 0)
        XCTAssertEqual(inboxFolder.fileNames, [])
        XCTAssertEqual(try store.cameraRecords(), [])
    }

    func test_loginDidEnd_cameraRecordSavedAfterErasing_deletesIt() async throws {
        // Given: 位置の記録を消したあとに、読み取りの続きが QR のずれを保存した
        let selection = selection
        _ = try await receive([makePhoto(qrContent: TimeQRCode(at: .at(3_600)).content)])
        XCTAssertEqual(try store.cameraRecords().count, 1)

        // When
        await selection.loginDidEnd()

        // Then
        XCTAssertEqual(try store.cameraRecords(), [])
    }

    func test_removeAll_leftoversOfLastLaunch_deletesThem() async throws {
        // Given: 投稿の途中でアプリが終了した
        _ = try await receive([makePhoto()])

        // When
        PhotoInbox(folder: inboxFolder.url).removeAll()

        // Then
        XCTAssertEqual(inboxFolder.fileNames, [])
    }
}
