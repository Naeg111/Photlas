import PhotlasRecordingCore
import PhotosUI
import UniformTypeIdentifiers

/// OS の写真選択画面。選んだ写真だけが渡されるので、写真ライブラリの許可は求めない
@MainActor
final class PhotoPicker: NSObject {
    struct Picked {
        let files: [PhotoInbox.File]
        /// 選んだのに受け取れなかった枚数（iCloud から取れなかったなど）
        let unreadableCount: Int
    }

    private let inbox: PhotoInbox
    private var continuation: CheckedContinuation<[PHPickerResult], Never>?

    init(inbox: PhotoInbox) {
        self.inbox = inbox
    }

    /// 選ばずに閉じたら、空の結果を返す
    func pick(limit: Int, from viewController: UIViewController) async -> Picked {
        guard continuation == nil else { return Picked(files: [], unreadableCount: 0) }
        let results = await withCheckedContinuation {
            continuation = $0
            viewController.present(makeScreen(limit: limit), animated: true)
        }
        // iCloud から取ってくる写真は時間がかかるので、まとめて始める
        let loads = results.map { result in Task { await load(result.itemProvider) } }
        var files: [PhotoInbox.File] = []
        for load in loads { if let file = await load.value { files.append(file) } }
        return Picked(files: files, unreadableCount: results.count - files.count)
    }

    private func makeScreen(limit: Int) -> PHPickerViewController {
        var configuration = PHPickerConfiguration()
        configuration.filter = .images
        configuration.selectionLimit = max(1, limit)
        // 別の形式に変えさせない。変えると時間がかかり、撮影情報が変わるおそれもある
        configuration.preferredAssetRepresentationMode = .current
        let screen = PHPickerViewController(configuration: configuration)
        screen.delegate = self
        screen.presentationController?.delegate = self
        return screen
    }

    private func load(_ provider: NSItemProvider) async -> PhotoInbox.File? {
        let (inbox, name) = (inbox, provider.suggestedName)
        return await withCheckedContinuation { continuation in
            provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
                continuation.resume(returning: url.flatMap { try? inbox.accept($0, name: name) })
            }
        }
    }

    private func finish(_ results: [PHPickerResult]) {
        continuation?.resume(returning: results)
        continuation = nil
    }
}

extension PhotoPicker: PHPickerViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        finish(results)
    }

    /// 下に払って閉じたとき
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        finish([])
    }
}
